import { Hono } from 'hono';
import { query } from '../../db/pool.ts';
import { readCommunityBlob } from '../../lib/community-blobs.ts';
import { HttpError } from '../../lib/errors.ts';

/**
 * Community materials library (desktop community-library.mjs).
 * Catalog/shards and content-addressed blobs are served from local seed data / MinIO.
 */
export const libraryRoutes = new Hono();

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

/** Content-addressed skill / library media — local MinIO (or disk) only. */
libraryRoutes.get('/library/community/v1/blobs/:sha', async (c) => {
  const sha = c.req.param('sha').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new HttpError(400, 'Invalid blob id');
  try {
    const body = await readCommunityBlob(sha);
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    throw new HttpError(404, 'Blob not found');
  }
});

/** v1 catalog fallback: empty — desktop prefers v2. */
libraryRoutes.get('/library/community/v1/catalog.json', async (c) => {
  return c.json({ version: 1, items: [], packs: [], starter: [] });
});
