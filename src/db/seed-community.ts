/**
 * Mirror OpenFilm's community catalog into FilmGo's database.
 *
 * Source (override with OPENFILM_COMMUNITY_MIRROR):
 *   GET {mirror}/v1/community/index
 *   GET {mirror}/v1/community/stats
 *
 * Usage:
 *   DATABASE_URL=postgres://filmgo:filmgo@127.0.0.1:5437/filmgo USE_PGLITE=0 pnpm db:seed-community
 */
import { config } from '../config.ts';
import { closeDb, exec, query } from './pool.ts';
import { now } from '../lib/crypto.ts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIRROR = (process.env.OPENFILM_COMMUNITY_MIRROR || 'https://openfilm.dev').replace(/\/+$/, '');
const INDEX_ID = 'index';
const STATS_ID = 'stats';

async function ensureSchema() {
  const schema = readFileSync(resolve(config.root, 'src/db/schema.sql'), 'utf8');
  await exec(schema);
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

export async function seedCommunity(opts: { force?: boolean } = {}) {
  await ensureSchema();

  if (!opts.force) {
    const existing = await query<{ id: string }>(
      `SELECT id FROM community_catalog WHERE id = $1`,
      [INDEX_ID],
    );
    if (existing.rowCount) {
      console.log('[seed-community] index already present; pass --force to refresh');
      return { skipped: true as const };
    }
  }

  console.log(`[seed-community] fetching catalog from ${MIRROR} …`);
  const index = await fetchJson('/v1/community/index');
  if (!index || typeof index !== 'object' || (index as { version?: unknown }).version !== 1) {
    throw new Error('mirror did not return a version-1 community index');
  }

  let stats: unknown = { stats: {}, updated: new Date().toISOString() };
  try {
    stats = await fetchJson('/v1/community/stats');
  } catch (e) {
    console.warn(`[seed-community] stats unavailable (${(e as Error).message}); storing empty`);
  }

  const at = now();
  await query(
    `INSERT INTO community_catalog (id, payload, source, updated_at)
     VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [INDEX_ID, JSON.stringify(index), MIRROR, at],
  );
  await query(
    `INSERT INTO community_catalog (id, payload, source, updated_at)
     VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [STATS_ID, JSON.stringify(stats), MIRROR, at],
  );

  const skills = Array.isArray((index as { skills?: unknown[] }).skills)
    ? (index as { skills: unknown[] }).skills.length
    : 0;
  const examples = Array.isArray((index as { examples?: unknown[] }).examples)
    ? (index as { examples: unknown[] }).examples.length
    : 0;
  const tutorials = Array.isArray((index as { tutorials?: unknown[] }).tutorials)
    ? (index as { tutorials: unknown[] }).tutorials.length
    : 0;
  console.log(
    `[seed-community] stored index (skills=${skills}, examples=${examples}, tutorials=${tutorials}) from ${MIRROR}`,
  );
  return { skipped: false as const, skills, examples, tutorials, source: MIRROR };
}

if (process.argv[1]?.includes('seed-community')) {
  const force = process.argv.includes('--force');
  seedCommunity({ force })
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
