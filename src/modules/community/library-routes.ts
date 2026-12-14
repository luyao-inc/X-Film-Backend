import { Hono } from 'hono';
import { query } from '../../db/pool.ts';
import { HttpError } from '../../lib/errors.ts';

/**
 * Community materials library (desktop community-library.mjs).
 * Catalog/shards are xfilm-owned data; binary blobs proxy upstream by content hash.
 */
export const libraryRoutes = new Hono();

const UPSTREAM = (process.env.OPENFILM_LIBRARY_MIRROR || 'https://openfilm.dev/library').replace(/\/+$/, '');

libraryRoutes.get('/library/community/v2/catalog.json', async (c) => {
  const res = await query<{ payload: unknown }>(
    `SELECT payload FROM community_catalog WHERE id = 'library-v2'`,
  );
  if (!res.rowCount) throw new HttpError(503, 'Library catalog is not seeded yet');
  return c.json(res.rows[0]!.payload);
});

/* Hono treats `:sha.json` as a param named `sha.json`, not `sha` — use `:file` and strip the suffix.
   Serve the exact seeded JSON text: desktop verifies sha256 of the response body. */
libraryRoutes.get('/library/community/v2/shards/:file', async (c) => {
  const sha = String(c.req.param('file') || '').replace(/\.json$/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new HttpError(400, 'Invalid shard id');
  const res = await query<{ payload: string }>(
    `SELECT payload FROM community_library_shards WHERE sha256 = $1`,
    [sha],
  );
  if (!res.rowCount) throw new HttpError(404, 'Shard not found');
  const body = typeof res.rows[0]!.payload === 'string'
    ? res.rows[0]!.payload
    : JSON.stringify(res.rows[0]!.payload);
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
});

/** Content-addressed media files — still fetched from upstream by hash. */
libraryRoutes.get('/library/community/v1/blobs/:sha', async (c) => {
  const sha = c.req.param('sha').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new HttpError(400, 'Invalid blob id');
  const url = `${UPSTREAM}/community/v1/blobs/${sha}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new HttpError(res.status, `Upstream blob ${res.status}`);
  const body = await res.arrayBuffer();
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': res.headers.get('content-type') || 'application/octet-stream',
      'cache-control': res.headers.get('cache-control') || 'public, max-age=31536000, immutable',
    },
  });
});

/** v1 catalog fallback: empty — desktop prefers v2. */
libraryRoutes.get('/library/community/v1/catalog.json', async (c) => {
  return c.json({ version: 1, items: [], packs: [], starter: [] });
});
