import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { query } from '../../db/pool.ts';
import { config } from '../../config.ts';
import { id, now, randomToken, sha256, verifyPassword } from '../../lib/crypto.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { adjustCredits } from '../billing/wallet.ts';
import { requireAdmin } from '../auth/middleware.ts';
import { CLOUD_PROVIDERS, SERVICE_VERBS } from '../providers/catalog.ts';
import { probePlatformKey } from '../providers/key-probe.ts';
import { listedAdapters } from '../providers/router.ts';
import {
  readSystemSettingsAdmin,
  writeCreditPolicy,
} from '../billing/system-settings.ts';
import {
  listVendorPricing,
  refreshAllVendorPricing,
  refreshVendorPricing,
  vendorPricingHistory,
} from '../billing/vendor-pricing.ts';
import { findCatalogModel, toPricingEntry } from '../billing/model-lookup.ts';
import { quoteChargeCredits } from '../billing/credit-quote.ts';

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
            credit_rate::float8 AS "creditRate", clones, dialogue, sort_order AS "sortOrder",
            vendor_pricing AS "vendorPricing"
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
      billing?: string;
    }>();
    await query(
      `UPDATE model_catalog SET
         enabled = COALESCE($2, enabled),
         credit_rate = COALESCE($3, credit_rate),
         name = COALESCE($4, name),
         sort_order = COALESCE($5, sort_order),
         billing = COALESCE($6, billing)
       WHERE id = $1`,
      [
        c.req.param('id'),
        body.enabled ?? null,
        body.creditRate ?? null,
        body.name ?? null,
        body.sortOrder ?? null,
        body.billing ?? null,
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
    const provider = c.req.param('provider');
    // Format + live auth probe; refuse before writing platform_keys.
    const apiKey = await probePlatformKey(provider, body.apiKey);
    await query(
      `INSERT INTO platform_keys (id, provider, api_key, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (provider) DO UPDATE SET api_key = EXCLUDED.api_key, updated_at = EXCLUDED.updated_at`,
      [id('pkey'), provider, apiKey, now()],
    );
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.delete('/api/admin/keys/:provider', requireAdmin, async (c) => {
  await query(`DELETE FROM platform_keys WHERE provider = $1`, [c.req.param('provider')]);
  return c.json({ ok: true });
});

adminRoutes.get('/api/admin/providers', requireAdmin, async (c) => {
  const keys = await query<{ provider: string; hint: string; updatedAt: number }>(
    `SELECT provider, left(api_key, 6) || '…' AS hint, updated_at AS "updatedAt"
     FROM platform_keys`,
  );
  const keyMap = new Map(keys.rows.map((k) => [k.provider, k]));
  const adapters = new Set(listedAdapters().map((a) => a.id));
  // Cloud Admin only lists upstream/key providers — local/keyless desktop services stay out.
  // Group members (e.g. volcengine + doubao) each keep their own key status.
  const providers = CLOUD_PROVIDERS.map((p) => {
    const key = keyMap.get(p.id);
    return {
      ...p,
      connected: Boolean(key),
      keyHint: key?.hint ?? null,
      keyUpdatedAt: key?.updatedAt ?? null,
      hasAdapter: adapters.has(p.id),
    };
  });
  return c.json({ providers, verbs: SERVICE_VERBS });
});

adminRoutes.get('/api/admin/defaults', requireAdmin, async (c) => {
  const res = await query(
    `SELECT verb, provider, model_id AS "modelId", updated_at AS "updatedAt"
     FROM platform_defaults ORDER BY verb`,
  );
  return c.json({ defaults: res.rows });
});

adminRoutes.put('/api/admin/defaults', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{
      verb?: string;
      provider?: string;
      modelId?: string;
    }>();
    if (!body.verb || !body.provider || !body.modelId) {
      throw new HttpError(400, 'verb, provider, modelId required');
    }
    const exists = await query(
      `SELECT 1 FROM model_catalog WHERE verb = $1 AND provider = $2 AND model_id = $3`,
      [body.verb, body.provider, body.modelId],
    );
    if (!exists.rowCount) throw new HttpError(404, 'model not in catalog');
    await query(
      `INSERT INTO platform_defaults (verb, provider, model_id, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (verb) DO UPDATE SET
         provider = EXCLUDED.provider,
         model_id = EXCLUDED.model_id,
         updated_at = EXCLUDED.updated_at`,
      [body.verb, body.provider, body.modelId, now()],
    );
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.get('/api/admin/system-settings', requireAdmin, async (c) => {
  return c.json(await readSystemSettingsAdmin());
});

adminRoutes.put('/api/admin/system-settings', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{ creditCny?: number; markup?: number }>();
    const view = await writeCreditPolicy({
      creditCny: body.creditCny,
      markup: body.markup,
    });
    return c.json(view);
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.get('/api/admin/vendor-pricing', requireAdmin, async (c) => {
  return c.json({ entries: await listVendorPricing() });
});

adminRoutes.post('/api/admin/vendor-pricing/refresh', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{ modelId?: string }>();
    if (!body.modelId) throw new HttpError(400, 'modelId required');
    const result = await refreshVendorPricing(body.modelId);
    return c.json(result);
  } catch (e) {
    return jsonError(c, e);
  }
});

adminRoutes.post('/api/admin/vendor-pricing/refresh-all', requireAdmin, async (c) => {
  return c.json(await refreshAllVendorPricing());
});

adminRoutes.get('/api/admin/vendor-pricing/history', requireAdmin, async (c) => {
  const modelId = c.req.query('modelId');
  if (!modelId) return c.json({ history: [] });
  return c.json({ history: await vendorPricingHistory(modelId) });
});

adminRoutes.post('/api/admin/estimate-credits', requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{
      verb?: string;
      model?: string;
      chars?: number;
      seconds?: number;
      inputTokens?: number;
      outputTokens?: number;
    }>();
    if (!body.verb) throw new HttpError(400, 'verb required');
    const row = await findCatalogModel(body.verb, body.model);
    if (!row) throw new HttpError(404, 'model not found');
    const quoted = await quoteChargeCredits(toPricingEntry(row), {
      chars: body.chars,
      seconds: body.seconds,
      inputTokens: body.inputTokens,
      outputTokens: body.outputTokens,
    });
    return c.json({
      credits: quoted.credits,
      vendorCostCny: quoted.vendorCostCny,
      model: `${row.provider}/${row.modelId}`,
    });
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
