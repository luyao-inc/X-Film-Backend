/**
 * Import an upstream community index into xfilm's relational tables.
 *
 * Authors are always real members (community_profiles). This environment uses a
 * single community identity: xfilm, preferably bound to
 * 994052848@qq.com when that account exists.
 *
 * Upstream mirror is an import source only — not the live author store.
 *
 * Usage:
 *   DATABASE_URL=postgres://xfilm:xfilm@127.0.0.1:5437/xfilm USE_PGLITE=0 pnpm db:seed-community -- --force
 */
import { config } from '../config.ts';
import { closeDb, exec, query } from './pool.ts';
import { hashPassword, id, now, randomToken } from '../lib/crypto.ts';
import { hasCommunityBlob, importCommunityBlob } from '../lib/community-blobs.ts';
import { rewriteBrandText, rewriteTutorialDocument } from '../lib/community-brand.ts';
import { posterSha, shaFromMediaRef } from '../lib/community-media.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Upstream is an import source only (catalog + blob bytes into Postgres/MinIO).
 * Runtime Discover never calls this host — it reads local entries and MinIO blobs.
 */
const MIRROR = (process.env.XFILM_COMMUNITY_MIRROR || 'https://openfilm.dev').replace(/\/+$/, '');
const LIBRARY_MIRROR = (process.env.XFILM_LIBRARY_MIRROR || `${MIRROR}/library`).replace(/\/+$/, '');
const META_ID = 'meta';
const STATS_ID = 'stats';
const LIBRARY_ID = 'library-v2';
const XFILM_EMAIL = (process.env.XFILM_COMMUNITY_EMAIL || '994052848@qq.com').trim().toLowerCase();
const XFILM_HANDLE = 'xfilm';
const XFILM_DISPLAY = 'xfilm';
/** Pre-xfilm community handle — reclaim only. */
const LEGACY_HANDLE = Buffer.from('ZmlsbWdv', 'base64').toString('utf8');

type Json = Record<string, unknown>;

async function ensureSchema() {
  const schema = readFileSync(resolve(config.root, 'src/db/schema.sql'), 'utf8');
  await exec(schema);
  /* Older DBs stored shard payload as JSONB; re-serialization broke desktop sha256 checks. */
  await exec(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'community_library_shards'
          AND column_name = 'payload' AND udt_name = 'jsonb'
      ) THEN
        ALTER TABLE community_library_shards
          ALTER COLUMN payload TYPE TEXT USING payload::text;
      END IF;
    END $$;
  `);
}

async function fetchJson(path: string) {
  const url = `${MIRROR}${path}`;
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json() as Promise<unknown>;
}

/** Prefer the signed-in production account; otherwise create a system xfilm member. */
export async function ensureXfilmMember(): Promise<{ memberId: string; handle: string }> {
  const at = now();
  const byEmail = await query<{ id: string }>(`SELECT id FROM members WHERE lower(email) = lower($1)`, [XFILM_EMAIL]);
  let memberId = byEmail.rows[0]?.id;

  // Free the public handle (and legacy FilmGo) if another member already holds it.
  for (const handle of [XFILM_HANDLE, LEGACY_HANDLE]) {
    await query(`UPDATE members SET username = NULL WHERE lower(username) = lower($1) AND id <> COALESCE($2, '')`, [
      handle,
      memberId ?? '',
    ]);
  }

  if (memberId) {
    await query(`UPDATE members SET display_name = $2, username = $3 WHERE id = $1`, [
      memberId,
      XFILM_DISPLAY,
      XFILM_HANDLE,
    ]);
  } else {
    const byHandle = await query<{ id: string }>(
      `SELECT m.id FROM members m
       LEFT JOIN community_profiles p ON p.member_id = m.id
       WHERE lower(m.username) IN (lower($1), lower($2)) OR lower(p.name) IN (lower($1), lower($2))
       LIMIT 1`,
      [XFILM_HANDLE, LEGACY_HANDLE],
    );
    memberId = byHandle.rows[0]?.id;
    if (!memberId) {
      memberId = id('mem');
      await query(
        `INSERT INTO members (id, email, password_hash, display_name, username, credits, created_at, last_login_at)
         VALUES ($1,$2,$3,$4,$5,100,$6,$6)`,
        [memberId, XFILM_EMAIL, hashPassword(randomToken(24)), XFILM_DISPLAY, XFILM_HANDLE, at],
      );
    } else {
      await query(`UPDATE members SET display_name = $2, username = $3, email = COALESCE(email, $4) WHERE id = $1`, [
        memberId,
        XFILM_DISPLAY,
        XFILM_HANDLE,
        XFILM_EMAIL,
      ]);
    }
  }

  // Free the handle if another profile holds it (including legacy FilmGo).
  for (const handle of [XFILM_HANDLE, LEGACY_HANDLE]) {
    await query(`UPDATE community_profiles SET name = $2 WHERE lower(name) = lower($1) AND member_id <> $3`, [
      handle,
      `retired-${handle}-${Date.now().toString(36)}`,
      memberId,
    ]);
  }

  await query(
    `INSERT INTO community_profiles
      (member_id, name, display_name, bio, avatar, pronouns, headline, location, links, banner, created_at, updated_at)
     VALUES ($1,$2,$3,$4,NULL,NULL,$5,NULL,'[]'::jsonb,NULL,$6,$6)
     ON CONFLICT (member_id) DO UPDATE SET
       name = EXCLUDED.name,
       display_name = EXCLUDED.display_name,
       headline = EXCLUDED.headline,
       updated_at = EXCLUDED.updated_at`,
    [memberId, XFILM_HANDLE, XFILM_DISPLAY, 'xfilm cloud community', 'xfilm', at],
  );

  return { memberId, handle: XFILM_HANDLE };
}

function asArray(v: unknown): Json[] {
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Json[]) : [];
}

function rewriteOwnerFields(entry: Json, handle: string, kind?: string): Json {
  // Desktop protocol: hosted skills/films must use via=xfilm + xfilm.dev/@owner
  // (GitHub `repo` alone makes uid/author hypit-ai/… even after owner is rewritten).
  const next: Json = { ...entry, owner: handle };
  if (typeof next.by === 'string') next.by = handle;
  const via = typeof next.via === 'string' ? next.via.trim().toLowerCase() : '';
  const legacyVia = via === 'openfilm' || via === 'filmgo' || via === 'xfilm' || via === '';
  if (kind === 'skill' || kind === 'example' || legacyVia) {
    next.via = 'xfilm';
    next.repo = `https://xfilm.dev/@${handle}`;
  }
  return next;
}

/** Map `owner/name` stats onto `@xfilm/name` (merge counts when several upstream authors share a slug). */
function rewriteStats(raw: unknown, handle: string, knownSlugs: Set<string>): unknown {
  if (!raw || typeof raw !== 'object') return { stats: {}, updated: new Date().toISOString() };
  const root = raw as Json;
  const incoming = root.stats && typeof root.stats === 'object' && !Array.isArray(root.stats) ? (root.stats as Record<string, unknown>) : {};
  const out: Record<string, Record<string, number>> = {};
  for (const [key, value] of Object.entries(incoming)) {
    const slash = key.indexOf('/');
    if (slash <= 0) continue;
    const slug = key.slice(slash + 1);
    if (knownSlugs.size && !knownSlugs.has(slug)) continue;
    const dest = `${handle}/${slug}`;
    const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const prev = out[dest] ?? {};
    for (const [metric, n] of Object.entries(row)) {
      if (typeof n === 'number' && Number.isFinite(n)) prev[metric] = (prev[metric] ?? 0) + n;
    }
    out[dest] = prev;
  }
  return { stats: out, updated: typeof root.updated === 'string' ? root.updated : new Date().toISOString() };
}

function rewriteReplaced(replaced: unknown, handle: string): unknown {
  if (!Array.isArray(replaced)) return replaced ?? {};
  return replaced.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const r = { ...(row as Json) };
    for (const key of ['uid', 'successor'] as const) {
      const v = r[key];
      if (typeof v === 'string' && v.includes('/')) {
        const slug = v.slice(v.indexOf('/') + 1);
        r[key] = `${handle}/${slug}`;
      }
    }
    return r;
  });
}

function rewriteEntryRef(ref: string, handle: string): string {
  // example:owner/name | skill:owner/name | pack:by/id | tutorial:owner/name
  const m = /^(example|skill|pack|tutorial|asset):([^/]+)\/(.+)$/i.exec(ref.trim());
  if (!m) return ref;
  return `${m[1]!.toLowerCase()}:${handle}/${m[3]}`;
}

function rewriteFeatured(featured: unknown, handle: string): unknown {
  if (!featured || typeof featured !== 'object') return featured;
  const f = { ...(featured as Json) };
  if (Array.isArray(f.makers)) f.makers = f.makers.map(() => handle);
  if (Array.isArray(f.pins)) {
    f.pins = f.pins.map((p) => {
      if (typeof p !== 'string') return p;
      if (p.includes('/')) {
        const [, name] = p.split('/');
        return `${handle}/${name}`;
      }
      return rewriteEntryRef(p, handle);
    });
  }
  if (Array.isArray(f.shelves)) {
    f.shelves = f.shelves.map((shelf) => {
      if (!shelf || typeof shelf !== 'object') return shelf;
      const s = { ...(shelf as Json) };
      if (Array.isArray(s.items)) {
        s.items = s.items.map((item) => {
          if (typeof item === 'string') return rewriteEntryRef(item, handle);
          if (item && typeof item === 'object') {
            const it = { ...(item as Json) };
            if (typeof it.id === 'string' && it.id.includes('/')) {
              const parts = it.id.split('/');
              it.id = `${handle}/${parts.slice(1).join('/')}`;
            }
            return it;
          }
          return item;
        });
      }
      return s;
    });
  }
  if (Array.isArray(f.homeItems)) {
    f.homeItems = f.homeItems.map((item) => (typeof item === 'string' ? rewriteEntryRef(item, handle) : item));
  }
  return f;
}

async function upsertEntry(opts: {
  memberId: string;
  handle: string;
  kind: 'skill' | 'example' | 'tutorial' | 'collection';
  entry: Json;
  sortOrder: number;
  at: number;
}) {
  const { memberId, handle, kind, entry, sortOrder, at } = opts;
  const githubOwner = typeof entry.repo === 'string'
    ? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)/i.exec(entry.repo)?.[1] ?? null
    : null;
  // Prefer the GitHub owner when present (hosted index `owner` can be a stale user id).
  const sourceOwner =
    githubOwner ||
    (typeof entry.owner === 'string' && entry.owner) ||
    (typeof entry.by === 'string' ? entry.by : null);
  const sourceSlug =
    typeof entry.name === 'string'
      ? entry.name
      : typeof entry.id === 'string'
        ? entry.id
        : null;
  if (!sourceSlug) return false;

  const rewritten = rewriteOwnerFields(entry, handle, kind);
  if (kind === 'collection' && Array.isArray(rewritten.films)) {
    rewritten.films = rewritten.films.map((ref) => (typeof ref === 'string' ? rewriteEntryRef(ref, handle) : ref));
  }
  /* titles / blurbs for every kind (films used “openflim AI动画…”, tutorials said xfilm, …) */
  for (const key of ['title', 'description', 'summary', 'about'] as const) {
    if (typeof rewritten[key] === 'string') rewritten[key] = rewriteBrandText(String(rewritten[key]));
  }
  if (rewritten.words && typeof rewritten.words === 'object' && !Array.isArray(rewritten.words)) {
    const words = { ...(rewritten.words as Record<string, unknown>) };
    for (const [lang, bag] of Object.entries(words)) {
      if (!bag || typeof bag !== 'object' || Array.isArray(bag)) continue;
      const next = { ...(bag as Record<string, unknown>) };
      for (const field of ['title', 'description', 'summary', 'about'] as const) {
        if (typeof next[field] === 'string') next[field] = rewriteBrandText(String(next[field]));
      }
      words[lang] = next;
    }
    rewritten.words = words;
  }

  const entryId = `cent_${kind}_${sourceSlug}`.replace(/[^a-z0-9_]/gi, '_').slice(0, 80);
  const title = rewriteBrandText(String(rewritten.title || sourceSlug));
  const summary = rewriteBrandText(String(rewritten.description || rewritten.summary || ''));

  await query(
    `INSERT INTO community_entries
      (id, owner_id, kind, slug, title, summary, payload, source_owner, source_slug, sort_order, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$11)
     ON CONFLICT (kind, slug) DO UPDATE SET
       owner_id = EXCLUDED.owner_id,
       title = EXCLUDED.title,
       summary = EXCLUDED.summary,
       payload = EXCLUDED.payload,
       source_owner = EXCLUDED.source_owner,
       source_slug = EXCLUDED.source_slug,
       sort_order = EXCLUDED.sort_order,
       updated_at = EXCLUDED.updated_at`,
    [
      entryId,
      memberId,
      kind,
      sourceSlug,
      title,
      summary,
      JSON.stringify(rewritten),
      sourceOwner,
      sourceSlug,
      sortOrder,
      at,
    ],
  );
  return true;
}

type BlobJob = { sha: string; urls: string[] };

async function importBlobAny(sha: string, urls: string[], force?: boolean): Promise<'stored' | 'exists' | 'failed'> {
  if (!force && (await hasCommunityBlob(sha))) return 'exists';
  for (const url of urls) {
    const result = await importCommunityBlob(sha, url, { force: true });
    if (result !== 'failed') return result;
  }
  return 'failed';
}

function blobUrls(sha: string, extra: string[] = []) {
  return [...new Set([`${LIBRARY_MIRROR}/community/v1/blobs/${sha}`, `${MIRROR}/library/community/v1/blobs/${sha}`, ...extra.filter(Boolean)])];
}

async function collectBlobJobs(opts: { pictures?: boolean; videos?: boolean; library?: boolean; films?: boolean } = { pictures: true }) {
  const jobs = new Map<string, BlobJob>();
  const add = (sha: string | null, extra: string[] = []) => {
    if (!sha) return;
    const prev = jobs.get(sha);
    jobs.set(sha, { sha, urls: blobUrls(sha, [...(prev?.urls ?? []), ...extra]) });
  };

  const skills = await query<{ payload: unknown }>(`SELECT payload FROM community_entries WHERE kind = 'skill'`);
  for (const row of skills.rows) {
    const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Json) : {};
    const files = Array.isArray(payload.files) ? payload.files : [];
    for (const raw of files) {
      if (!raw || typeof raw !== 'object') continue;
      const sha = String((raw as Json).sha256 || '').toLowerCase();
      if (/^[a-f0-9]{64}$/.test(sha)) add(sha);
    }
  }

  if (opts.pictures !== false) {
    const examples = await query<{ payload: unknown; source_owner: string | null; source_slug: string | null; slug: string }>(
      `SELECT payload, source_owner, source_slug, slug FROM community_entries WHERE kind = 'example'`,
    );
    for (const row of examples.rows) {
      const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Json) : {};
      const sha = posterSha(payload);
      const owner = row.source_owner || 'openfilm';
      const slug = row.source_slug || row.slug;
      add(sha, sha ? [
        `https://assets.openfilm.dev/films/${owner}/${slug}/picture-${sha}.jpg`,
        `${MIRROR}/v1/community/films/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}/poster`,
      ] : []);
    }

    const tutorials = await query<{ payload: unknown }>(`SELECT payload FROM community_entries WHERE kind = 'tutorial'`);
    for (const row of tutorials.rows) {
      const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Json) : {};
      const cover = typeof payload.cover === 'string' ? payload.cover : '';
      add(shaFromMediaRef(cover), cover ? [cover] : []);
      const pictures = Array.isArray(payload.pictures) ? payload.pictures : [];
      for (const raw of pictures) {
        if (!raw || typeof raw !== 'object') continue;
        const pic = raw as Json;
        const url = typeof pic.url === 'string' ? pic.url : '';
        const path = typeof pic.path === 'string' ? pic.path : '';
        const video = /\.(mp4|webm|mov)(\?|$)/i.test(url) || /\.(mp4|webm|mov)$/i.test(path);
        if (video && !opts.videos) continue;
        add(shaFromMediaRef(url) || shaFromMediaRef(path), url ? [url] : []);
      }
    }
  }

  if (opts.library) {
    const shards = await query<{ payload: string }>(`SELECT payload FROM community_library_shards`);
    for (const row of shards.rows) {
      try {
        const shard = JSON.parse(row.payload) as Json;
        const items = Array.isArray(shard.items) ? shard.items : [];
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const files = (item as Json).files;
          if (!files || typeof files !== 'object') continue;
          for (const file of Object.values(files as Record<string, Json>)) {
            const sha = String(file?.sha256 || '').toLowerCase();
            if (/^[a-f0-9]{64}$/.test(sha)) add(sha);
          }
        }
      } catch {
        /* skip a broken shard */
      }
    }
  }

  if (opts.films) {
    const examples = await query<{ payload: unknown }>(`SELECT payload FROM community_entries WHERE kind = 'example'`);
    for (const row of examples.rows) {
      const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Json) : {};
      const files = Array.isArray(payload.files) ? payload.files : [];
      for (const raw of files) {
        if (!raw || typeof raw !== 'object') continue;
        const sha = String((raw as Json).sha256 || '').toLowerCase();
        if (/^[a-f0-9]{64}$/.test(sha)) add(sha);
      }
    }
  }

  return [...jobs.values()];
}

/** Pull community bytes into local storage. Runtime never fetches these from upstream. */
export async function seedCommunityBlobs(opts: { force?: boolean; library?: boolean; films?: boolean; videos?: boolean } = {}) {
  const list = await collectBlobJobs({
    pictures: true,
    videos: Boolean(opts.videos || opts.library || opts.films),
    library: Boolean(opts.library),
    films: Boolean(opts.films),
  });
  let stored = 0;
  let exists = 0;
  let failed = 0;
  console.log(`[seed-community] importing ${list.length} community blobs into local storage …`);
  const queue = [...list];
  const worker = async () => {
    for (;;) {
      const job = queue.shift();
      if (!job) return;
      const result = await importBlobAny(job.sha, job.urls, opts.force);
      if (result === 'stored') stored += 1;
      else if (result === 'exists') exists += 1;
      else failed += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, list.length || 1) }, () => worker()));
  console.log(`[seed-community] community blobs stored=${stored} exists=${exists} failed=${failed}`);
  return { total: list.length, stored, exists, failed };
}

/** Copy each film's file list onto its local entry so GET /films can be served without upstream. */
export async function importFilmManifests() {
  const rows = await query<{
    id: string;
    slug: string;
    payload: Json;
    source_owner: string | null;
    source_slug: string | null;
  }>(
    `SELECT id, slug, payload, source_owner, source_slug FROM community_entries WHERE kind = 'example'`,
  );
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of rows.rows) {
    const payload = row.payload && typeof row.payload === 'object' ? { ...row.payload } : {};
    if (Array.isArray(payload.files) && payload.files.length) {
      skipped += 1;
      continue;
    }
    const owner = row.source_owner || 'openfilm';
    const slug = row.source_slug || row.slug;
    try {
      const raw = (await fetchJson(`/v1/community/films/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}`)) as Json;
      const film = raw.film && typeof raw.film === 'object' ? (raw.film as Json) : raw;
      const files = Array.isArray(film.files)
        ? (film.files as Json[]).flatMap((f) => {
            const path = typeof f.path === 'string' ? f.path : '';
            const sha256 = typeof f.sha256 === 'string' ? f.sha256.toLowerCase() : '';
            const bytes = typeof f.bytes === 'number' ? f.bytes : NaN;
            if (!path || !/^[a-f0-9]{64}$/.test(sha256) || !Number.isFinite(bytes)) return [];
            return [{ path, bytes, sha256 }];
          })
        : [];
      if (!files.length) {
        failed += 1;
        continue;
      }
      payload.files = files;
      if (typeof film.render === 'string') payload.render = film.render;
      await query(`UPDATE community_entries SET payload = $2::jsonb, updated_at = $3 WHERE id = $1`, [
        row.id,
        JSON.stringify(payload),
        now(),
      ]);
      ok += 1;
    } catch (e) {
      failed += 1;
      console.warn(`[seed-community] film manifest ${row.slug} failed: ${(e as Error).message}`);
    }
  }
  console.log(`[seed-community] film manifests ok=${ok} skipped=${skipped} failed=${failed}`);
  return { ok, skipped, failed, total: rows.rows.length };
}

/** After the API is up: library media and film files, which are too large to block boot. */
export async function fillCommunityMedia() {
  const marked = await query<{ payload: unknown }>(`SELECT payload FROM community_catalog WHERE id = 'media-fill'`);
  const prev = marked.rows[0]?.payload;
  if (prev && typeof prev === 'object' && (prev as Json).ok === true) {
    console.log('[seed-community] media fill already complete');
    return prev;
  }
  await importFilmManifests();
  const blobs = await seedCommunityBlobs({ library: true, films: true });
  const result = { ok: blobs.failed === 0, ...blobs, at: new Date().toISOString() };
  if (result.ok) {
    await query(
      `INSERT INTO community_catalog (id, payload, source, updated_at)
       VALUES ('media-fill', $1::jsonb, 'local', $2)
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
      [JSON.stringify(result), Date.now()],
    );
  }
  return result;
}

export async function seedCommunity(opts: { force?: boolean } = {}) {
  await ensureSchema();
  const { memberId, handle } = await ensureXfilmMember();

  if (!opts.force) {
    const existing = await query<{ n: string }>(`SELECT count(*)::text AS n FROM community_entries`);
    const library = await seedLibraryCatalog({ handle, force: false });
    if (Number(existing.rows[0]?.n || 0) > 0) {
      console.log('[seed-community] entries already present; pass --force to refresh');
      const blobs = await seedCommunityBlobs({ force: false });
      return { skipped: true as const, memberId, handle, library, blobs };
    }
  }

  console.log(`[seed-community] importing catalog from ${MIRROR} as @${handle} …`);
  const index = (await fetchJson('/v1/community/index')) as Json;
  if (!index || index.version !== 1) {
    throw new Error('mirror did not return a version-1 community index');
  }

  let statsRaw: unknown = { stats: {}, updated: new Date().toISOString() };
  try {
    statsRaw = await fetchJson('/v1/community/stats');
  } catch (e) {
    console.warn(`[seed-community] stats unavailable (${(e as Error).message}); storing empty`);
  }

  const at = now();
  if (opts.force) {
    await query(`DELETE FROM community_entries`);
  }

  // Upstream sometimes lists tutorials inside `skills`; keep only installable skill/workbench rows
  // that ship a file manifest (built-in workbenches like browser/canvas/cut have none and 404 on download).
  const skills = asArray(index.skills).filter((e) => {
    const k = String(e.kind || 'skill');
    if (k !== 'skill' && k !== 'workbench') return false;
    return Array.isArray(e.files) && e.files.length > 0;
  });
  const examples = asArray(index.examples);
  const tutorials = asArray(index.tutorials);
  const collections = asArray(index.collections);

  let n = 0;
  for (const [i, e] of skills.entries()) n += (await upsertEntry({ memberId, handle, kind: 'skill', entry: e, sortOrder: i, at })) ? 1 : 0;
  for (const [i, e] of examples.entries()) n += (await upsertEntry({ memberId, handle, kind: 'example', entry: e, sortOrder: i, at })) ? 1 : 0;
  for (const [i, e] of tutorials.entries()) n += (await upsertEntry({ memberId, handle, kind: 'tutorial', entry: e, sortOrder: i, at })) ? 1 : 0;
  for (const [i, e] of collections.entries()) n += (await upsertEntry({ memberId, handle, kind: 'collection', entry: e, sortOrder: i, at })) ? 1 : 0;

  // Remap upstream stats keys (owner/name) onto xfilm uids so Discover counts follow the migrated rows.
  const knownSlugs = new Set(
    [...skills, ...examples, ...tutorials].map((e) => String(e.name || '')).filter(Boolean),
  );
  const stats = rewriteStats(statsRaw, handle, knownSlugs);

  const meta = {
    version: 1,
    featured: rewriteFeatured(index.featured, handle),
    news: index.news ?? [],
    trusted: Array.isArray(index.trusted) ? [handle] : index.trusted,
    trustedSigned: index.trustedSigned ?? null,
    revoked: index.revoked ?? [],
    replaced: rewriteReplaced(index.replaced, handle),
    source: MIRROR,
  };

  await query(
    `INSERT INTO community_catalog (id, payload, source, updated_at)
     VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [META_ID, JSON.stringify(meta), MIRROR, at],
  );
  await query(
    `INSERT INTO community_catalog (id, payload, source, updated_at)
     VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [STATS_ID, JSON.stringify(stats), MIRROR, at],
  );
  // Drop legacy blob index if present — live index is assembled from community_entries.
  await query(`DELETE FROM community_catalog WHERE id = 'index'`);

  const library = await seedLibraryCatalog({ handle, force: true, at });
  const docs = await importTutorialDocuments();
  const blobs = await seedCommunityBlobs({ force: Boolean(opts.force) });

  console.log(
    `[seed-community] stored ${n} entries (skills=${skills.length}, examples=${examples.length}, tutorials=${tutorials.length}, collections=${collections.length}) owned by @${handle}`,
  );
  return {
    skipped: false as const,
    memberId,
    handle,
    skills: skills.length,
    examples: examples.length,
    tutorials: tutorials.length,
    collections: collections.length,
    library,
    docs,
    blobs,
    source: MIRROR,
  };
}

/**
 * Copy each tutorial's full document (body/doc/pictures) into community_entries.payload
 * so the API serves local Postgres instead of proxying xfilm.dev. Rewrites xfilm → xfilm
 * and strips GitHub jump links while importing.
 */
export async function importTutorialDocuments() {
  const rows = await query<{
    id: string;
    slug: string;
    title: string;
    summary: string;
    payload: Record<string, unknown>;
    source_owner: string | null;
    source_slug: string | null;
    owner_name: string;
  }>(
    `SELECT e.id, e.slug, e.title, e.summary, e.payload, e.source_owner, e.source_slug, p.name AS owner_name
     FROM community_entries e
     JOIN community_profiles p ON p.member_id = e.owner_id
     WHERE e.kind = 'tutorial'
     ORDER BY e.sort_order, e.slug`,
  );

  let ok = 0;
  let failed = 0;
  const at = now();

  for (const row of rows.rows) {
    const sourceOwner = row.source_owner || row.owner_name;
    const sourceSlug = row.source_slug || row.slug;
    if (!sourceOwner || !sourceSlug) {
      failed += 1;
      continue;
    }
    try {
      const raw = (await fetchJson(`/v1/community/tutorials/${encodeURIComponent(sourceOwner)}/${encodeURIComponent(sourceSlug)}`)) as Json;
      const tutorial = raw.tutorial && typeof raw.tutorial === 'object' ? (raw.tutorial as Json) : raw;
      if (!tutorial || typeof tutorial.body !== 'string') {
        console.warn(`[seed-community] tutorial ${row.slug}: no body from ${sourceOwner}/${sourceSlug}`);
        failed += 1;
        continue;
      }

      const rewritten = rewriteTutorialDocument(tutorial);
      const title = rewriteBrandText(String(rewritten.title || row.title || row.slug));
      const about = rewriteBrandText(String(rewritten.about || rewritten.description || row.summary || ''));
      const base = row.payload && typeof row.payload === 'object' ? { ...row.payload } : {};
      const payload: Json = {
        ...base,
        owner: row.owner_name,
        name: row.slug,
        title,
        description: about,
        about,
        version: rewritten.version ?? base.version ?? 1,
        language: rewritten.language ?? base.language,
        languages: rewritten.languages ?? base.languages,
        tags: rewritten.tags ?? base.tags,
        license: rewritten.license ?? base.license,
        type: rewritten.type ?? base.type,
        body: rewritten.body,
        doc: rewritten.doc ?? null,
        cover: rewritten.cover ?? base.cover ?? null,
        pictures: Array.isArray(rewritten.pictures) ? rewritten.pictures : base.pictures ?? [],
        film: rewritten.film ?? base.film ?? null,
        at: rewritten.at ?? base.at ?? new Date(at).toISOString(),
        document_imported_at: at,
      };

      await query(
        `UPDATE community_entries
         SET title = $2, summary = $3, payload = $4::jsonb, updated_at = $5
         WHERE id = $1`,
        [row.id, title, about, JSON.stringify(payload), at],
      );
      ok += 1;
      console.log(`[seed-community] tutorial doc ${row.slug} ← ${sourceOwner}/${sourceSlug}`);
    } catch (e) {
      failed += 1;
      console.warn(`[seed-community] tutorial ${row.slug} failed: ${(e as Error).message}`);
    }
  }

  console.log(`[seed-community] tutorial documents imported ok=${ok} failed=${failed}`);
  return { ok, failed, total: rows.rows.length };
}

function packSlugFor(handle: string, originalBy: string, slug: string, used: Set<string>) {
  const preferred = originalBy.toLowerCase() === 'xfilm' ? `${handle}/${slug}` : `${handle}/${originalBy}-${slug}`;
  if (!used.has(preferred)) return preferred;
  let i = 2;
  while (used.has(`${preferred}-${i}`)) i += 1;
  return `${preferred}-${i}`;
}

/** Import materials packs; rewrite every pack/item publisher to xfilm (data migration, not UI hardcoding). */
export async function seedLibraryCatalog(opts: { handle: string; force?: boolean; at?: number }) {
  const handle = opts.handle;
  const at = opts.at ?? now();

  if (!opts.force) {
    const existing = await query<{ id: string }>(`SELECT id FROM community_catalog WHERE id = $1`, [LIBRARY_ID]);
    if (existing.rowCount) {
      console.log('[seed-community] library catalog already present; pass --force to refresh');
      return { skipped: true as const };
    }
  }

  console.log(`[seed-community] importing library catalog from ${LIBRARY_MIRROR} as @${handle} …`);
  const catalogUrl = `${LIBRARY_MIRROR}/community/v2/catalog.json`;
  const res = await fetch(catalogUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${catalogUrl} → ${res.status}`);
  const raw = (await res.json()) as { version?: number; packs?: Json[]; starter?: string[] };
  if (raw.version !== 2 || !Array.isArray(raw.packs)) throw new Error('library mirror did not return a version-2 catalog');

  if (opts.force) await query(`DELETE FROM community_library_shards`);

  const used = new Set<string>();
  const idMap = new Map<string, string>();
  const packs: Json[] = [];

  for (const entry of raw.packs) {
    const oldId = String(entry.id || '');
    const originalBy = String(entry.by || oldId.split('/')[0] || 'xfilm');
    const slug = oldId.includes('/') ? oldId.split('/').slice(1).join('/') : oldId;
    if (!slug) continue;
    const newId = packSlugFor(handle, originalBy, slug, used);
    used.add(newId);
    idMap.set(oldId, newId);

    const shardMeta = entry.shard as { sha256?: string; bytes?: number } | undefined;
    if (!shardMeta?.sha256) continue;

    const shardUrl = `${LIBRARY_MIRROR}/community/v2/shards/${shardMeta.sha256}.json`;
    const shardRes = await fetch(shardUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
    if (!shardRes.ok) {
      console.warn(`[seed-community] skip pack ${oldId}: shard ${shardMeta.sha256} → ${shardRes.status}`);
      continue;
    }
    const shardBody = (await shardRes.json()) as Json;
    const items = Array.isArray(shardBody.items)
      ? (shardBody.items as Json[]).map((it) => ({ ...it, by: handle }))
      : [];
    const rewrittenShard = { ...shardBody, pack: newId, items };
    const shardJson = JSON.stringify(rewrittenShard);
    const sha256 = createHash('sha256').update(shardJson).digest('hex');
    const bytes = Buffer.byteLength(shardJson);

    await query(
      `INSERT INTO community_library_shards (sha256, bytes, payload, source_sha256, updated_at)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (sha256) DO UPDATE SET payload = EXCLUDED.payload, bytes = EXCLUDED.bytes, source_sha256 = EXCLUDED.source_sha256, updated_at = EXCLUDED.updated_at`,
      [sha256, bytes, shardJson, shardMeta.sha256, at],
    );

    packs.push({
      ...entry,
      id: newId,
      by: handle,
      shard: { sha256, bytes },
    });
  }

  const starter = Array.isArray(raw.starter)
    ? raw.starter.map((s) => idMap.get(s) || (typeof s === 'string' && s.startsWith('xfilm/') ? `${handle}/${s.slice('xfilm/'.length)}` : s)).filter((s) => packs.some((p) => p.id === s))
    : [];

  const rewritten = { version: 2, packs, starter };
  await query(
    `INSERT INTO community_catalog (id, payload, source, updated_at)
     VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [LIBRARY_ID, JSON.stringify(rewritten), LIBRARY_MIRROR, at],
  );

  console.log(`[seed-community] library packs=${packs.length} shards owned by @${handle}`);
  return { skipped: false as const, packs: packs.length };
}

if (process.argv[1]?.includes('seed-community')) {
  const force = process.argv.includes('--force');
  const docsOnly = process.argv.includes('--docs-only');
  const blobsOnly = process.argv.includes('--blobs-only');
  const fill = process.argv.includes('--fill-media');
  const run = docsOnly
    ? async () => {
        await ensureSchema();
        return importTutorialDocuments();
      }
    : fill
      ? async () => {
          await ensureSchema();
          return fillCommunityMedia();
        }
      : blobsOnly
      ? async () => {
          await ensureSchema();
          return seedCommunityBlobs({ force, library: true, films: true });
        }
      : async () => seedCommunity({ force });
  run()
    .then(async (r) => {
      console.log('[seed-community] done', r);
      await closeDb();
    })
    .catch(async (e) => {
      console.error(e);
      await closeDb();
      process.exit(1);
    });
}
