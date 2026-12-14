import { Hono } from 'hono';
import { query } from '../../db/pool.ts';
import { id, now } from '../../lib/crypto.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { optionalMember, requireApiKey } from '../auth/middleware.ts';

export const communityRoutes = new Hono();

const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/i;
const MIRROR = (process.env.OPENFILM_COMMUNITY_MIRROR || 'https://openfilm.dev').replace(/\/+$/, '');

async function catalogPayload(id: string) {
  const res = await query<{ payload: unknown }>(
    `SELECT payload FROM community_catalog WHERE id = $1`,
    [id],
  );
  return res.rows[0]?.payload ?? null;
}

type EntryRow = {
  kind: string;
  slug: string;
  payload: unknown;
  owner_name: string;
  source_owner: string | null;
  source_slug: string | null;
};

async function loadEntries() {
  return query<EntryRow>(
    `SELECT e.kind, e.slug, e.payload, p.name AS owner_name, e.source_owner, e.source_slug
     FROM community_entries e
     JOIN community_profiles p ON p.member_id = e.owner_id
     ORDER BY e.kind, e.sort_order, e.slug`,
  );
}

function entryPayload(row: EntryRow) {
  const base = row.payload && typeof row.payload === 'object' ? { ...(row.payload as Record<string, unknown>) } : {};
  base.owner = row.owner_name;
  if (typeof base.by === 'string') base.by = row.owner_name;
  return base;
}

/** Assemble Discover index from community_entries + profile owners (not a mirrored JSON author list). */
communityRoutes.get('/v1/community/index', async (c) => {
  const entries = await loadEntries();
  if (!entries.rowCount) {
    // Legacy fallback while operators re-seed.
    const legacy = await catalogPayload('index');
    if (legacy && typeof legacy === 'object') return c.json(legacy);
    throw new HttpError(503, 'Community index is not seeded yet');
  }

  const meta = (await catalogPayload('meta')) as Record<string, unknown> | null;
  const skills: unknown[] = [];
  const examples: unknown[] = [];
  const tutorials: unknown[] = [];
  const collections: unknown[] = [];
  for (const row of entries.rows) {
    const item = entryPayload(row);
    const payloadKind = item && typeof item === 'object' ? String((item as Record<string, unknown>).kind || '') : '';
    if (row.kind === 'skill') {
      // Drop tutorial rows that were wrongly stored under skills during an earlier import.
      if (payloadKind === 'tutorial') continue;
      skills.push(item);
    } else if (row.kind === 'example') examples.push(item);
    else if (row.kind === 'tutorial') tutorials.push(item);
    else if (row.kind === 'collection') collections.push(item);
  }

  return c.json({
    version: 1,
    skills,
    examples,
    tutorials,
    collections,
    featured: meta?.featured ?? { shelves: [], makers: [], pins: [] },
    news: meta?.news ?? [],
    trusted: meta?.trusted ?? [],
    trustedSigned: meta?.trustedSigned ?? null,
    revoked: meta?.revoked ?? [],
    replaced: meta?.replaced ?? {},
  });
});

communityRoutes.get('/v1/community/stats', async (c) => {
  const payload = await catalogPayload('stats');
  if (!payload || typeof payload !== 'object') {
    return c.json({ stats: {}, updated: new Date().toISOString() });
  }
  return c.json(payload);
});

async function resolveSource(kind: 'skill' | 'example' | 'tutorial', owner: string, slug: string) {
  const res = await query<{ source_owner: string | null; source_slug: string | null; owner_name: string; payload: unknown }>(
    `SELECT e.source_owner, e.source_slug, p.name AS owner_name, e.payload
     FROM community_entries e
     JOIN community_profiles p ON p.member_id = e.owner_id
     WHERE e.kind = $1 AND lower(e.slug) = lower($2)
     LIMIT 1`,
    [kind, slug],
  );
  const row = res.rows[0];
  if (row) {
    const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {};
    const github = typeof payload.repo === 'string'
      ? /^https:\/\/github\.com\/([\w.-]+)\//i.exec(payload.repo)?.[1]
      : null;
    return {
      owner: row.source_owner || github || row.owner_name || owner,
      slug: row.source_slug || slug,
      github: github || null,
    };
  }
  return { owner, slug, github: null as string | null };
}

async function mirrorSkill(owner: string, slug: string, qs: string) {
  const url = `${MIRROR}/v1/community/skills/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}${qs}`;
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(60_000),
  });
  return res;
}

/**
 * Skill/plugin file manifests still live on the upstream blob host.
 * Proxy using the entry's source_owner/source_slug while FilmGo owns the listing.
 */
communityRoutes.get('/v1/community/skills/:owner/:name', async (c) => {
  const owner = c.req.param('owner');
  const name = c.req.param('name');
  const src = await resolveSource('skill', owner, name);
  const version = c.req.query('version');
  const qs = version ? `?version=${encodeURIComponent(version)}` : '';
  const candidates = [...new Set([src.owner, src.github, owner, 'openfilm'].filter(Boolean))] as string[];
  let res: Response | null = null;
  for (const who of candidates) {
    res = await mirrorSkill(who, src.slug, qs);
    if (res.ok) break;
  }
  const body = await (res ?? new Response('{"error":"not_found"}', { status: 404 })).text();
  return new Response(body, {
    status: res?.status ?? 404,
    headers: { 'content-type': 'application/json' },
  });
});

communityRoutes.get('/v1/community/versions', async (c) => {
  let entry = c.req.query('entry');
  if (!entry) throw new HttpError(400, 'entry required');
  const m = /^(skill|example|tutorial|pack):([^/]+)\/(.+)$/i.exec(entry);
  if (m) {
    const kind = m[1]!.toLowerCase() === 'pack' ? 'skill' : (m[1]!.toLowerCase() as 'skill' | 'example' | 'tutorial');
    if (kind === 'skill' || kind === 'example' || kind === 'tutorial') {
      const src = await resolveSource(kind, m[2]!, m[3]!);
      entry = `${m[1]!.toLowerCase()}:${src.owner}/${src.slug}`;
    }
  }
  const url = `${MIRROR}/v1/community/versions?entry=${encodeURIComponent(entry)}`;
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json' },
  });
});

/**
 * Film posters / tutorial covers: upstream answers with a short-lived 302 to the CDN.
 * Desktop builds these URLs against the local API (`hostedAddress`), so we mirror the hop.
 */
async function mirrorRedirect(path: string) {
  const res = await fetch(`${MIRROR}${path}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  const location = res.headers.get('location');
  if (res.status >= 300 && res.status < 400 && location) {
    return new Response(null, { status: res.status, headers: { location } });
  }
  const body = await res.arrayBuffer();
  return new Response(body, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') || 'application/octet-stream',
      ...(res.headers.get('cache-control') ? { 'cache-control': res.headers.get('cache-control')! } : {}),
    },
  });
}

async function mirrorJson(path: string, timeoutMs = 60_000) {
  const res = await fetch(`${MIRROR}${path}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json' },
  });
}

communityRoutes.get('/v1/community/films/:owner/:name/poster', async (c) => {
  const { owner, name } = c.req.param();
  const src = await resolveSource('example', owner, name);
  return mirrorRedirect(`/v1/community/films/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.slug)}/poster`);
});

communityRoutes.get('/v1/community/films/:owner/:name', async (c) => {
  const { owner, name } = c.req.param();
  const src = await resolveSource('example', owner, name);
  return mirrorJson(`/v1/community/films/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.slug)}`);
});

communityRoutes.get('/v1/community/tutorials/:owner/:name/cover', async (c) => {
  const { owner, name } = c.req.param();
  const src = await resolveSource('tutorial', owner, name);
  return mirrorRedirect(`/v1/community/tutorials/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.slug)}/cover`);
});

communityRoutes.get('/v1/community/tutorials/:owner/:name', async (c) => {
  const { owner, name } = c.req.param();
  const src = await resolveSource('tutorial', owner, name);
  const qs = new URL(c.req.url).search;
  return mirrorJson(`/v1/community/tutorials/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.slug)}${qs}`);
});

function normalizeName(raw: string) {
  return String(raw || '').trim().toLowerCase();
}

function profileRow(row: {
  name: string;
  display_name: string;
  bio: string;
  avatar: string | null;
  pronouns: string | null;
  headline: string | null;
  location: string | null;
  links: unknown;
  banner: string | null;
  followers?: string | number;
  following?: string | number;
}) {
  return {
    name: row.name,
    displayName: row.display_name,
    bio: row.bio || '',
    avatar: row.avatar,
    pronouns: row.pronouns,
    headline: row.headline,
    location: row.location,
    links: Array.isArray(row.links) ? row.links : [],
    banner: row.banner,
    followers: Number(row.followers || 0),
    following: Number(row.following || 0),
  };
}

async function filmGoProfileJson() {
  const res = await query(
    `SELECT p.*, 
      (SELECT COUNT(*) FROM community_follows f WHERE f.following_id = p.member_id) AS followers,
      (SELECT COUNT(*) FROM community_follows f WHERE f.follower_id = p.member_id) AS following
     FROM community_profiles p WHERE lower(p.name) = 'filmgo' LIMIT 1`,
  );
  if (res.rowCount) return profileRow(res.rows[0] as never);
  return { name: 'filmgo', displayName: 'FilmGo', bio: 'FilmGo cloud community', avatar: null, followers: 0, following: 0 };
}

communityRoutes.get('/v1/community/profiles/openfilm', async (c) => {
  // Capability probe used by desktop community-share.mjs — FilmGo is the sole community identity.
  return c.json({ profile: await filmGoProfileJson() });
});

communityRoutes.get('/v1/community/profiles/filmgo', async (c) => {
  return c.json({ profile: await filmGoProfileJson() });
});

communityRoutes.get('/v1/community/profile', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const res = await query(
      `SELECT p.*, 
        (SELECT COUNT(*) FROM community_follows f WHERE f.following_id = p.member_id) AS followers,
        (SELECT COUNT(*) FROM community_follows f WHERE f.follower_id = p.member_id) AS following
       FROM community_profiles p WHERE p.member_id = $1`,
      [member.memberId],
    );
    if (!res.rowCount) {
      const suggested = member.email.split('@')[0]?.replace(/[^a-z0-9-]/gi, '').slice(0, 24) || 'creator';
      return c.json({ profile: null, suggested });
    }
    return c.json({ profile: profileRow(res.rows[0] as never) });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.put('/v1/community/profile', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const body = await c.req.json<Record<string, unknown>>();
    const existing = await query<{ name: string }>(
      `SELECT name FROM community_profiles WHERE member_id = $1`,
      [member.memberId],
    );
    let name = existing.rows[0]?.name;
    if (!name) {
      name = normalizeName(String(body.name || ''));
      if (!NAME_RE.test(name)) throw new HttpError(400, 'Invalid profile name');
      const taken = await query(`SELECT 1 FROM community_profiles WHERE lower(name) = lower($1)`, [name]);
      if (taken.rowCount) throw new HttpError(409, 'Name already taken');
    }
    const displayName = String(body.displayName || member.displayName || name).slice(0, 80);
    const bio = String(body.bio || '').slice(0, 2000);
    const avatar = typeof body.avatar === 'string' ? body.avatar : null;
    const pronouns = typeof body.pronouns === 'string' ? body.pronouns : null;
    const headline = typeof body.headline === 'string' ? body.headline : null;
    const location = typeof body.location === 'string' ? body.location : null;
    const banner = typeof body.banner === 'string' ? body.banner : null;
    const links = Array.isArray(body.links) ? body.links : [];
    const t = now();

    await query(
      `INSERT INTO community_profiles
        (member_id, name, display_name, bio, avatar, pronouns, headline, location, links, banner, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$11)
       ON CONFLICT (member_id) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         bio = EXCLUDED.bio,
         avatar = EXCLUDED.avatar,
         pronouns = EXCLUDED.pronouns,
         headline = EXCLUDED.headline,
         location = EXCLUDED.location,
         links = EXCLUDED.links,
         banner = EXCLUDED.banner,
         updated_at = EXCLUDED.updated_at`,
      [member.memberId, name, displayName, bio, avatar, pronouns, headline, location, JSON.stringify(links), banner, t],
    );
    await query(`UPDATE members SET username = $2, display_name = $3, avatar_url = COALESCE($4, avatar_url) WHERE id = $1`, [
      member.memberId,
      name,
      displayName,
      avatar,
    ]);

    const res = await query(
      `SELECT p.*, 
        (SELECT COUNT(*) FROM community_follows f WHERE f.following_id = p.member_id) AS followers,
        (SELECT COUNT(*) FROM community_follows f WHERE f.follower_id = p.member_id) AS following
       FROM community_profiles p WHERE p.member_id = $1`,
      [member.memberId],
    );
    return c.json({ profile: profileRow(res.rows[0] as never) });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.get('/v1/community/profiles/:name', optionalMember, async (c) => {
  try {
    const name = normalizeName(c.req.param('name'));
    if (name === 'openfilm' || name === 'filmgo') {
      return c.json({ profile: await filmGoProfileJson() });
    }
    const res = await query(
      `SELECT p.*, 
        (SELECT COUNT(*) FROM community_follows f WHERE f.following_id = p.member_id) AS followers,
        (SELECT COUNT(*) FROM community_follows f WHERE f.follower_id = p.member_id) AS following
       FROM community_profiles p WHERE lower(p.name) = lower($1)`,
      [name],
    );
    if (!res.rowCount) throw new HttpError(404, 'Profile not found');
    return c.json({ profile: profileRow(res.rows[0] as never) });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.get('/v1/community/profiles/:name/followers', async (c) => {
  return peopleList(c, 'followers');
});

communityRoutes.get('/v1/community/profiles/:name/following', async (c) => {
  return peopleList(c, 'following');
});

async function peopleList(c: any, which: 'followers' | 'following') {
  try {
    const name = normalizeName(c.req.param('name'));
    const owner = await query<{ member_id: string }>(
      `SELECT member_id FROM community_profiles WHERE lower(name) = lower($1)`,
      [name],
    );
    if (!owner.rowCount) throw new HttpError(404, 'Profile not found');
    const sql =
      which === 'followers'
        ? `SELECT p.name, p.display_name, p.avatar, p.headline
           FROM community_follows f
           JOIN community_profiles p ON p.member_id = f.follower_id
           WHERE f.following_id = $1 ORDER BY f.created_at DESC LIMIT 50`
        : `SELECT p.name, p.display_name, p.avatar, p.headline
           FROM community_follows f
           JOIN community_profiles p ON p.member_id = f.following_id
           WHERE f.follower_id = $1 ORDER BY f.created_at DESC LIMIT 50`;
    const res = await query(sql, [owner.rows[0].member_id]);
    return c.json({
      people: res.rows.map((r: any) => ({
        name: r.name,
        displayName: r.display_name,
        avatar: r.avatar,
        headline: r.headline,
      })),
      next: null,
    });
  } catch (e) {
    return jsonError(c, e);
  }
}

communityRoutes.on(['GET', 'PUT', 'DELETE'], '/v1/community/follows/:name', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const name = normalizeName(c.req.param('name'));
    const target = await query<{ member_id: string }>(
      `SELECT member_id FROM community_profiles WHERE lower(name) = lower($1)`,
      [name],
    );
    if (!target.rowCount) throw new HttpError(404, 'Profile not found');
    const targetId = target.rows[0].member_id;
    if (targetId === member.memberId) throw new HttpError(400, 'Cannot follow yourself');

    if (c.req.method === 'PUT') {
      await query(
        `INSERT INTO community_follows (follower_id, following_id, created_at)
         VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [member.memberId, targetId, now()],
      );
      await notify(targetId, 'follow', { from: member.memberId });
    } else if (c.req.method === 'DELETE') {
      await query(`DELETE FROM community_follows WHERE follower_id = $1 AND following_id = $2`, [
        member.memberId,
        targetId,
      ]);
    }

    const counts = await query<{ following: string; followers: string }>(
      `SELECT
        (SELECT COUNT(*) FROM community_follows WHERE follower_id = $1)::text AS following,
        (SELECT COUNT(*) FROM community_follows WHERE following_id = $2)::text AS followers`,
      [member.memberId, targetId],
    );
    return c.json({
      following: Number(counts.rows[0].following),
      followers: Number(counts.rows[0].followers),
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.get('/v1/community/follows', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const names = (c.req.query('names') || '').split(',').map(normalizeName).filter(Boolean);
  if (!names.length) return c.json({ following: [] });
  const res = await query<{ name: string }>(
    `SELECT p.name FROM community_follows f
     JOIN community_profiles p ON p.member_id = f.following_id
     WHERE f.follower_id = $1 AND lower(p.name) = ANY($2::text[])`,
    [member.memberId, names],
  );
  return c.json({ following: res.rows.map((r) => r.name) });
});

communityRoutes.post('/v1/community/submissions', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const body = await c.req.json<Record<string, unknown>>();
    const submissionId = id('sub');
    await query(
      `INSERT INTO community_submissions (id, member_id, status, payload, created_at, updated_at)
       VALUES ($1,$2,'draft',$3::jsonb,$4,$4)`,
      [submissionId, member.memberId, JSON.stringify(body || {}), now()],
    );
    return c.json({ submission: { id: submissionId, status: 'draft' } });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.post('/v1/community/submissions/:id/commit', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const submissionId = c.req.param('id');
    const sub = await query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM community_submissions WHERE id = $1 AND member_id = $2`,
      [submissionId, member.memberId],
    );
    if (!sub.rowCount) throw new HttpError(404, 'Submission not found');
    const payload = sub.rows[0].payload || {};
    const workId = id('work');
    const title = String(payload.title || payload.name || 'Untitled work').slice(0, 120);
    const summary = String(payload.summary || payload.description || '').slice(0, 2000);
    const cover = typeof payload.cover === 'string' ? payload.cover : null;
    await query(
      `INSERT INTO community_works (id, owner_id, kind, title, summary, cover_url, meta, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$8)`,
      [workId, member.memberId, String(payload.kind || 'media'), title, summary, cover, JSON.stringify(payload), now()],
    );
    await query(
      `UPDATE community_submissions SET status = 'committed', work_id = $2, updated_at = $3 WHERE id = $1`,
      [submissionId, workId, now()],
    );
    return c.json({ submission: { id: submissionId, status: 'committed', workId } });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.get('/v1/community/submissions', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const res = await query(
    `SELECT id, status, work_id AS "workId", created_at AS "createdAt"
     FROM community_submissions WHERE member_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [member.memberId],
  );
  return c.json({ submissions: res.rows });
});

communityRoutes.post('/v1/community/submissions/:id/withdraw', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const submissionId = c.req.param('id');
  await query(
    `UPDATE community_submissions SET status = 'withdrawn', updated_at = $3 WHERE id = $1 AND member_id = $2`,
    [submissionId, member.memberId, now()],
  );
  return c.json({ submission: { id: submissionId, status: 'withdrawn' } });
});

communityRoutes.delete('/v1/community/submissions/:id', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const submissionId = c.req.param('id');
  await query(`DELETE FROM community_submissions WHERE id = $1 AND member_id = $2`, [
    submissionId,
    member.memberId,
  ]);
  return c.json({ deleted: true });
});

communityRoutes.get('/v1/community/works', optionalMember, async (c) => {
  const owner = c.req.query('owner');
  const params: unknown[] = [];
  let sql = `SELECT w.id, w.title, w.summary, w.cover_url AS cover, w.likes, w.saves, w.comments,
                    w.created_at AS "createdAt", p.name AS owner
             FROM community_works w
             JOIN community_profiles p ON p.member_id = w.owner_id
             WHERE w.withdrawn_at IS NULL`;
  if (owner) {
    params.push(normalizeName(owner));
    sql += ` AND lower(p.name) = lower($${params.length})`;
  }
  sql += ' ORDER BY w.created_at DESC LIMIT 50';
  const res = await query(sql, params);
  return c.json({ works: res.rows });
});

communityRoutes.get('/v1/community/social', async (c) => {
  return c.json({ items: [] });
});

communityRoutes.get('/v1/community/social/mine', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const liked = await query(`SELECT work_id FROM community_likes WHERE member_id = $1`, [member.memberId]);
  const saved = await query(`SELECT work_id FROM community_saves WHERE member_id = $1`, [member.memberId]);
  return c.json({
    liked: liked.rows.map((r) => r.work_id),
    saved: saved.rows.map((r) => r.work_id),
  });
});

communityRoutes.on(['PUT', 'DELETE'], '/v1/community/likes', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const workId = c.req.query('id');
    if (!workId) throw new HttpError(400, 'id required');
    if (c.req.method === 'PUT') {
      const inserted = await query(
        `INSERT INTO community_likes (member_id, work_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`,
        [member.memberId, workId, now()],
      );
      if (inserted.rowCount) {
        await query(`UPDATE community_works SET likes = likes + 1 WHERE id = $1`, [workId]);
        const owner = await query<{ owner_id: string }>(`SELECT owner_id FROM community_works WHERE id = $1`, [workId]);
        if (owner.rows[0]) await notify(owner.rows[0].owner_id, 'like', { workId, from: member.memberId });
      }
    } else {
      const deleted = await query(
        `DELETE FROM community_likes WHERE member_id = $1 AND work_id = $2 RETURNING 1`,
        [member.memberId, workId],
      );
      if (deleted.rowCount) await query(`UPDATE community_works SET likes = GREATEST(likes - 1, 0) WHERE id = $1`, [workId]);
    }
    const count = await query<{ likes: number }>(`SELECT likes FROM community_works WHERE id = $1`, [workId]);
    return c.json({ liked: c.req.method === 'PUT', likes: count.rows[0]?.likes || 0 });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.on(['PUT', 'DELETE'], '/v1/community/saves', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const workId = c.req.query('id');
    if (!workId) throw new HttpError(400, 'id required');
    if (c.req.method === 'PUT') {
      const inserted = await query(
        `INSERT INTO community_saves (member_id, work_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`,
        [member.memberId, workId, now()],
      );
      if (inserted.rowCount) await query(`UPDATE community_works SET saves = saves + 1 WHERE id = $1`, [workId]);
    } else {
      const deleted = await query(
        `DELETE FROM community_saves WHERE member_id = $1 AND work_id = $2 RETURNING 1`,
        [member.memberId, workId],
      );
      if (deleted.rowCount) await query(`UPDATE community_works SET saves = GREATEST(saves - 1, 0) WHERE id = $1`, [workId]);
    }
    return c.json({ saved: c.req.method === 'PUT' });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.get('/v1/community/comments', async (c) => {
  const workId = c.req.query('id');
  if (!workId) return c.json({ comments: [], count: 0 });
  const res = await query(
    `SELECT c.id, c.body, c.likes, c.parent_id AS parent, c.created_at AS "createdAt",
            p.name AS author, p.display_name AS "authorDisplayName", p.avatar AS "authorAvatar"
     FROM community_comments c
     JOIN community_profiles p ON p.member_id = c.member_id
     WHERE c.work_id = $1 ORDER BY c.created_at ASC LIMIT 200`,
    [workId],
  );
  return c.json({ comments: res.rows, count: res.rowCount });
});

communityRoutes.post('/v1/community/comments', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const body = await c.req.json<{ id?: string; body?: string; parent?: string }>();
    if (!body.id) throw new HttpError(400, 'id required');
    const commentId = id('cmt');
    await query(
      `INSERT INTO community_comments (id, work_id, member_id, parent_id, body, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [commentId, body.id, member.memberId, body.parent || null, String(body.body || '').slice(0, 4000), now()],
    );
    await query(`UPDATE community_works SET comments = comments + 1 WHERE id = $1`, [body.id]);
    const owner = await query<{ owner_id: string }>(`SELECT owner_id FROM community_works WHERE id = $1`, [body.id]);
    if (owner.rows[0]) await notify(owner.rows[0].owner_id, 'comment', { workId: body.id, from: member.memberId, commentId });
    return c.json({
      comment: {
        id: commentId,
        body: body.body || '',
        parent: body.parent || null,
        likes: 0,
        author: member.username,
      },
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.delete('/v1/community/comments/:comment', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const commentId = c.req.param('comment');
  const row = await query<{ work_id: string }>(
    `DELETE FROM community_comments WHERE id = $1 AND member_id = $2 RETURNING work_id`,
    [commentId, member.memberId],
  );
  if (row.rowCount) {
    await query(`UPDATE community_works SET comments = GREATEST(comments - 1, 0) WHERE id = $1`, [row.rows[0].work_id]);
  }
  return c.json({ deleted: true });
});

communityRoutes.on(['PUT', 'DELETE'], '/v1/community/comment-likes', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const commentId = c.req.query('comment');
  if (!commentId) throw new HttpError(400, 'comment required');
  if (c.req.method === 'PUT') {
    const inserted = await query(
      `INSERT INTO community_comment_likes (member_id, comment_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`,
      [member.memberId, commentId, now()],
    );
    if (inserted.rowCount) await query(`UPDATE community_comments SET likes = likes + 1 WHERE id = $1`, [commentId]);
  } else {
    const deleted = await query(
      `DELETE FROM community_comment_likes WHERE member_id = $1 AND comment_id = $2 RETURNING 1`,
      [member.memberId, commentId],
    );
    if (deleted.rowCount) await query(`UPDATE community_comments SET likes = GREATEST(likes - 1, 0) WHERE id = $1`, [commentId]);
  }
  const count = await query<{ likes: number }>(`SELECT likes FROM community_comments WHERE id = $1`, [commentId]);
  return c.json({ liked: c.req.method === 'PUT', likes: count.rows[0]?.likes || 0 });
});

communityRoutes.get('/v1/community/comments/liked', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const workId = c.req.query('id');
  const res = await query(
    `SELECT cl.comment_id FROM community_comment_likes cl
     JOIN community_comments c ON c.id = cl.comment_id
     WHERE cl.member_id = $1 AND c.work_id = $2`,
    [member.memberId, workId],
  );
  return c.json({ liked: res.rows.map((r) => r.comment_id) });
});

communityRoutes.get('/v1/community/notifications', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const res = await query(
    `SELECT id, kind, body, read_at AS "readAt", created_at AS "createdAt"
     FROM community_notifications WHERE member_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [member.memberId],
  );
  const unread = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM community_notifications WHERE member_id = $1 AND read_at IS NULL`,
    [member.memberId],
  );
  return c.json({ notifications: res.rows, unread: Number(unread.rows[0]?.n || 0) });
});

communityRoutes.get('/v1/community/notifications/unread', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const unread = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM community_notifications WHERE member_id = $1 AND read_at IS NULL`,
    [member.memberId],
  );
  return c.json({ unread: Number(unread.rows[0]?.n || 0) });
});

communityRoutes.post('/v1/community/notifications/read', requireApiKey, async (c) => {
  const member = c.get('member')!;
  const body = await c.req.json<{ ids?: string[] }>().catch(() => ({ ids: undefined }));
  if (body.ids?.length) {
    await query(
      `UPDATE community_notifications SET read_at = $3 WHERE member_id = $1 AND id = ANY($2::text[])`,
      [member.memberId, body.ids, now()],
    );
  } else {
    await query(
      `UPDATE community_notifications SET read_at = $2 WHERE member_id = $1 AND read_at IS NULL`,
      [member.memberId, now()],
    );
  }
  return c.json({ unread: 0 });
});

communityRoutes.post('/v1/community/reports', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const body = await c.req.json<{ id?: string; comment?: string; reason?: string; note?: string }>();
    if (!body.id || !body.reason) throw new HttpError(400, 'id and reason required');
    await query(
      `INSERT INTO community_reports (reporter_id, target_id, comment_id, reason, note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [member.memberId, body.id, body.comment || null, body.reason, body.note || null, now()],
    );
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

communityRoutes.get('/v1/community/search', async (c) => {
  const q = (c.req.query('q') || '').trim();
  if (!q) return c.json({ results: [] });
  const profiles = await query(
    `SELECT name, display_name AS "displayName", avatar, headline
     FROM community_profiles
     WHERE name ILIKE $1 OR display_name ILIKE $1
     ORDER BY updated_at DESC LIMIT 20`,
    [`%${q}%`],
  );
  const works = await query(
    `SELECT w.id, w.title, w.summary, p.name AS owner
     FROM community_works w JOIN community_profiles p ON p.member_id = w.owner_id
     WHERE w.withdrawn_at IS NULL AND (w.title ILIKE $1 OR w.summary ILIKE $1)
     ORDER BY w.created_at DESC LIMIT 20`,
    [`%${q}%`],
  );
  return c.json({
    results: [
      ...profiles.rows.map((p) => ({ type: 'profile', ...p })),
      ...works.rows.map((w) => ({ type: 'work', ...w })),
    ],
  });
});

async function notify(memberId: string, kind: string, body: Record<string, unknown>) {
  if (!memberId) return;
  await query(
    `INSERT INTO community_notifications (id, member_id, kind, body, created_at)
     VALUES ($1,$2,$3,$4::jsonb,$5)`,
    [id('ntf'), memberId, kind, JSON.stringify(body), now()],
  );
}
