import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { query } from '../../db/pool.ts';
import { config } from '../../config.ts';
import { id, now, randomToken, sha256, verifyPassword } from '../../lib/crypto.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { adjustCredits } from '../billing/wallet.ts';
import { requireAdmin } from '../auth/middleware.ts';

export const adminRoutes = new Hono();

adminRoutes.post('/api/admin/login', async (c) => {
  try {
    const body = await c.req.json<{ username?: string; password?: string }>();
    const res = await query<{ id: string; password_hash: string; username: string }>(
      `SELECT id, password_hash, username FROM admin_users WHERE username = $1`,
      [body.username],
    );
    const row = res.rows[0];
    if (!row || !verifyPassword(body.password || '', row.password_hash)) {
      throw new HttpError(401, 'Invalid credentials');
    }
    const token = randomToken(32);
    await query(
      `INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at) VALUES ($1,$2,$3,$4)`,
      [sha256(token), row.id, now(), now() + config.sessionTtlDays * 24 * 60 * 60 * 1000],
    );
    const crossSite = /^https:\/\//i.test(config.frontUrl) && !/localhost|127\.0\.0\.1/i.test(config.frontUrl);
    setCookie(c, 'xfilm_admin', token, {
      httpOnly: true,
      sameSite: crossSite ? 'None' : 'Lax',
      secure: crossSite || config.publicUrl.startsWith('https:'),
      path: '/',
      maxAge: config.sessionTtlDays * 24 * 60 * 60,
    });
    return c.json({ admin: { id: row.id, username: row.username }, token });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.post('/api/admin/logout', async (c) => {
  deleteCookie(c, 'xfilm_admin', { path: '/' });
  return c.json({ ok: true });
});

adminRoutes.get('/api/admin/me', requireAdmin, async (c) => {
  return c.json({ admin: c.get('admin') });
});

adminRoutes.get('/api/admin/overview', requireAdmin, async (c) => {
  const [members, runs, works, credits] = await Promise.all([
    query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM members`),
    query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM media_runs`),
    query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM community_works`),
    query<{ n: string }>(`SELECT COALESCE(SUM(credits),0)::text AS n FROM members`),
  ]);
  return c.json({
    members: Number(members.rows[0].n),
    mediaRuns: Number(runs.rows[0].n),
    works: Number(works.rows[0].n),
    totalCredits: Number(credits.rows[0].n),
  });
});

adminRoutes.get('/api/admin/members', requireAdmin, async (c) => {
  const res = await query(
    `SELECT id, email, display_name AS "displayName", username, credits::float8 AS credits,
            created_at AS "createdAt", last_login_at AS "lastLoginAt"
     FROM members ORDER BY created_at DESC LIMIT 200`,
  );
  return c.json({ members: res.rows });
});

adminRoutes.post('/api/admin/members/:id/credits', requireAdmin, async (c) => {
  try {
    const admin = c.get('admin')!;
    const body = await c.req.json<{ delta?: number; reason?: string }>();
    const delta = Number(body.delta);
    if (!Number.isFinite(delta) || delta === 0) throw new HttpError(400, 'delta required');
    const balance = await adjustCredits(c.req.param('id'), delta, body.reason || 'admin adjust', {
      actorType: 'admin',
      actorId: admin.adminId,
    });
    return c.json({ credits: balance });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.get('/api/admin/models', requireAdmin, async (c) => {
  const res = await query(
    `SELECT id, verb, provider, model_id AS "modelId", name, enabled, billing,
            credit_rate::float8 AS "creditRate", clones, dialogue, sort_order AS "sortOrder"
     FROM model_catalog ORDER BY verb, sort_order, name`,
  );
  return c.json({ models: res.rows });
});

adminRoutes.put('/api/admin/models/:id', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{
      enabled?: boolean;
      creditRate?: number;
      name?: string;
      sortOrder?: number;
    }>();
    await query(
      `UPDATE model_catalog SET
         enabled = COALESCE($2, enabled),
         credit_rate = COALESCE($3, credit_rate),
         name = COALESCE($4, name),
         sort_order = COALESCE($5, sort_order)
       WHERE id = $1`,
      [
        c.req.param('id'),
        body.enabled ?? null,
        body.creditRate ?? null,
        body.name ?? null,
        body.sortOrder ?? null,
      ],
    );
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.post('/api/admin/models', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{
      verb?: string;
      provider?: string;
      modelId?: string;
      name?: string;
      creditRate?: number;
      clones?: string;
    }>();
    if (!body.verb || !body.provider || !body.modelId || !body.name) {
      throw new HttpError(400, 'verb, provider, modelId, name required');
    }
    const catalogId = id('mdl');
    await query(
      `INSERT INTO model_catalog
        (id, verb, provider, model_id, name, enabled, billing, credit_rate, clones, dialogue, sort_order, created_at)
       VALUES ($1,$2,$3,$4,$5,TRUE,'per_call',$6,$7,FALSE,100,$8)`,
      [
        catalogId,
        body.verb,
        body.provider,
        body.modelId,
        body.name,
        body.creditRate ?? 1,
        body.clones || null,
        now(),
      ],
    );
    return c.json({ id: catalogId });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.get('/api/admin/keys', requireAdmin, async (c) => {
  const res = await query(
    `SELECT id, provider, left(api_key, 6) || '…' AS hint, updated_at AS "updatedAt"
     FROM platform_keys ORDER BY provider`,
  );
  return c.json({ keys: res.rows });
});

adminRoutes.put('/api/admin/keys/:provider', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{ apiKey?: string }>();
    if (!body.apiKey) throw new HttpError(400, 'apiKey required');
    await query(
      `INSERT INTO platform_keys (id, provider, api_key, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (provider) DO UPDATE SET api_key = EXCLUDED.api_key, updated_at = EXCLUDED.updated_at`,
      [id('pkey'), c.req.param('provider'), body.apiKey, now()],
    );
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.get('/api/admin/ledger', requireAdmin, async (c) => {
  const res = await query(
    `SELECT l.id, l.member_id AS "memberId", m.email, l.delta::float8 AS delta,
            l.balance_after::float8 AS "balanceAfter", l.reason, l.created_at AS "createdAt"
     FROM credit_ledger l JOIN members m ON m.id = l.member_id
     ORDER BY l.created_at DESC LIMIT 200`,
  );
  return c.json({ entries: res.rows });
});

adminRoutes.get('/api/admin/reports', requireAdmin, async (c) => {
  const res = await query(
    `SELECT id, reporter_id AS "reporterId", target_id AS "targetId", comment_id AS "commentId",
            reason, note, status, created_at AS "createdAt"
     FROM community_reports ORDER BY created_at DESC LIMIT 100`,
  );
  return c.json({ reports: res.rows });
});

adminRoutes.post('/api/admin/reports/:id/resolve', requireAdmin, async (c) => {
  await query(`UPDATE community_reports SET status = 'resolved' WHERE id = $1`, [c.req.param('id')]);
  return c.json({ ok: true });
});
