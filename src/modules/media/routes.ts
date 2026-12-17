import { Hono } from 'hono';
import { query } from '../../db/pool.ts';
import { id, now } from '../../lib/crypto.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { createUpload, publicUrlFor, readObjectBytes } from '../../lib/s3.ts';
import { chargeCredits, refundCredits } from '../billing/wallet.ts';
import { quoteMediaCredits, toPricingEntry } from '../billing/model-lookup.ts';
import { quoteChargeCredits } from '../billing/credit-quote.ts';
import type { ModelVendorPricing } from '../billing/vendor-model-pricing.ts';
import { requireApiKey } from '../auth/middleware.ts';
import { CLOUD_PROVIDERS } from '../providers/catalog.ts';
import { runProviderMedia } from '../providers/router.ts';

type RunInput = { path?: string; upload?: string; url?: string; base64?: string };

/** Resolve desktop upload ids to public URLs (+ bytes for vendors that cannot fetch localhost MinIO). */
async function resolveRunInputs(inputs: unknown[] | undefined): Promise<RunInput[]> {
  if (!Array.isArray(inputs) || !inputs.length) return [];
  const out: RunInput[] = [];
  for (const raw of inputs) {
    const row = (raw && typeof raw === 'object' ? raw : {}) as RunInput;
    const path = typeof row.path === 'string' ? row.path : '';
    if (typeof row.base64 === 'string' && row.base64) {
      out.push({ path, base64: row.base64, url: row.url });
      continue;
    }
    if (typeof row.url === 'string' && row.url) {
      out.push({ path, url: row.url, upload: row.upload });
      continue;
    }
    if (typeof row.upload === 'string' && row.upload) {
      const found = await query<{ object_key: string }>(
        `SELECT object_key FROM media_uploads WHERE id = $1`,
        [row.upload],
      );
      const objectKey = found.rows[0]?.object_key;
      if (!objectKey) {
        out.push({ path, upload: row.upload });
        continue;
      }
      const url = publicUrlFor(objectKey);
      let base64: string | undefined;
      try {
        base64 = (await readObjectBytes(objectKey)).toString('base64');
      } catch {
        /* adapters may still use the public URL when reachable */
      }
      out.push({ path, upload: row.upload, url, ...(base64 ? { base64 } : {}) });
      continue;
    }
    out.push({ path, upload: row.upload, url: row.url });
  }
  return out;
}

export const mediaRoutes = new Hono();

mediaRoutes.get('/v1/media/models', async (c) => {
  const [modelsRes, defaultsRes, keysRes] = await Promise.all([
    query<{
      verb: string;
      provider: string;
      model_id: string;
      name: string;
      clones: string | null;
      dialogue: boolean;
      billing: string;
      credit_rate: string;
      spec: unknown;
      vendor_pricing: ModelVendorPricing | null;
    }>(
      `SELECT verb, provider, model_id, name, clones, dialogue, billing,
              credit_rate::text AS credit_rate, spec, vendor_pricing
       FROM model_catalog WHERE enabled = TRUE ORDER BY sort_order, name`,
    ),
    query<{ verb: string; provider: string; model_id: string }>(
      `SELECT verb, provider, model_id FROM platform_defaults`,
    ),
    query<{ provider: string }>(`SELECT provider FROM platform_keys`),
  ]);

  // Desktop xfilm cloud list: only models the platform can actually run (vendor key on file, or keyless).
  const keyed = new Set(keysRes.rows.map((r) => r.provider));
  const keyless = new Set(CLOUD_PROVIDERS.filter((p) => p.keyless).map((p) => p.id));
  const runnable = (provider: string) => keyed.has(provider) || keyless.has(provider);

  const recommended = new Map(
    defaultsRes.rows.map((d) => [d.verb, `${d.provider}/${d.model_id}`]),
  );

  const models: Record<string, Array<Record<string, unknown>>> = {};
  for (const row of modelsRes.rows) {
    if (!runnable(row.provider)) continue;
    const modelKey = `${row.provider}/${row.model_id}`;
    const catalogRate = Number(row.credit_rate);
    const quoted = await quoteChargeCredits(
      toPricingEntry({
        id: '',
        verb: row.verb,
        provider: row.provider,
        modelId: row.model_id,
        name: row.name,
        billing: row.billing,
        creditRate: catalogRate,
        vendorPricing: row.vendor_pricing,
        enabled: true,
      }),
    );
    const entry: Record<string, unknown> = {
      id: modelKey,
      name: row.name,
      provider: row.provider,
      billing: row.billing,
      // Prefer markup-based estimate so Front display matches charge path.
      creditRate: quoted.credits > 0 ? quoted.credits : catalogRate,
      catalogCreditRate: catalogRate,
    };
    if (quoted.vendorCostCny != null) entry.vendorCostCny = quoted.vendorCostCny;
    if (row.clones) entry.clones = row.clones;
    if (row.dialogue) entry.dialogue = true;
    if (row.spec) entry.spec = row.spec;
    if (recommended.get(row.verb) === modelKey) entry.recommended = true;
    (models[row.verb] ||= []).push(entry);
  }
  const offered = new Set(
    Object.values(models)
      .flat()
      .map((m) => String(m.id)),
  );
  return c.json({
    models,
    defaults: Object.fromEntries(
      defaultsRes.rows
        .map((d) => [d.verb, `${d.provider}/${d.model_id}`] as const)
        .filter(([, key]) => offered.has(key)),
    ),
  });
});

mediaRoutes.post('/v1/media/quote', requireApiKey, async (c) => {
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
    const quote = await quoteMediaCredits(body.verb, body.model, {
      chars: body.chars,
      seconds: body.seconds,
      inputTokens: body.inputTokens,
      outputTokens: body.outputTokens,
    });
    return c.json({ quote });
  } catch (e) {
    return jsonError(c, e);
  }
});

mediaRoutes.post('/v1/media/estimate-credits', requireApiKey, async (c) => {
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
    const quote = await quoteMediaCredits(body.verb, body.model, {
      chars: body.chars,
      seconds: body.seconds,
      inputTokens: body.inputTokens,
      outputTokens: body.outputTokens,
    });
    return c.json(quote);
  } catch (e) {
    return jsonError(c, e);
  }
});

mediaRoutes.post('/v1/media/uploads', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const body = await c.req.json<{ files?: Array<{ path?: string; contentType?: string; bytes?: number }> }>();
    const files = Array.isArray(body.files) ? body.files : [];
    const uploads = [];
    for (const file of files) {
      const path = typeof file.path === 'string' ? file.path : 'file.bin';
      const made = await createUpload(path, file.contentType || 'application/octet-stream');
      await query(
        `INSERT INTO media_uploads (id, member_id, path, object_key, bytes, content_type, created_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [made.id, member.memberId, path, made.objectKey, file.bytes ?? null, file.contentType ?? null, now(), now() + 15 * 60_000],
      );
      uploads.push({
        path,
        id: made.id,
        url: made.url,
        headers: made.headers,
      });
    }
    return c.json({ uploads });
  } catch (e) {
    return jsonError(c, e);
  }
});

async function executeRun(runKey: string) {
  const res = await query<{
    member_id: string;
    verb: string;
    model: string | null;
    request: { args?: Record<string, unknown>; verb?: string; inputs?: unknown[] };
    credits: string;
    charged: boolean;
  }>(
    `SELECT member_id, verb, model, request, credits::text AS credits, charged
     FROM media_runs WHERE key = $1`,
    [runKey],
  );
  const run = res.rows[0];
  if (!run) return;

  await query(`UPDATE media_runs SET status = 'running', updated_at = $2 WHERE key = $1`, [runKey, now()]);
  const credits = Number(run.credits);

  let vendorCostCny: number | null = null;
  try {
    const quote = await quoteMediaCredits(run.verb, run.model, {
      chars: typeof run.request?.args?.text === 'string' ? run.request.args.text.length : undefined,
      seconds: typeof run.request?.args?.seconds === 'number' ? run.request.args.seconds : undefined,
    });
    vendorCostCny = quote.vendorCostCny;

    if (!run.charged && credits > 0) {
      await chargeCredits(run.member_id, credits, `media:${run.verb}`, {
        refType: 'media_run',
        refId: runKey,
        actorType: 'system',
        vendorCostCny,
      });
      await query(`UPDATE media_runs SET charged = TRUE WHERE key = $1`, [runKey]);
    }

    const def = await query<{ provider: string; model_id: string }>(
      `SELECT provider, model_id FROM platform_defaults WHERE verb = $1`,
      [run.verb],
    );
    const inputs = await resolveRunInputs(run.request?.inputs);
    const result = await runProviderMedia({
      verb: run.verb,
      model: run.model,
      args: (run.request?.args || {}) as Record<string, unknown>,
      inputs,
      fallbackProvider: def.rows[0]?.provider,
      fallbackModelId: def.rows[0]?.model_id,
    });

    // Ensure desktop Flow can resolve the landed asset path from the receipt.
    const firstPath =
      Array.isArray(result.files) && result.files[0] && typeof result.files[0].path === 'string'
        ? result.files[0].path
        : null;
    if (firstPath) {
      const receipt =
        result.receipt && typeof result.receipt === 'object' && !Array.isArray(result.receipt)
          ? { ...(result.receipt as Record<string, unknown>) }
          : {};
      if (typeof receipt.src !== 'string' || !receipt.src) receipt.src = firstPath;
      result.receipt = receipt;
    }

    await query(
      `UPDATE media_runs SET status = 'done', result = $2::jsonb, updated_at = $3 WHERE key = $1`,
      [runKey, JSON.stringify(result), now()],
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : 'run failed';
    if (run.charged && credits > 0) {
      await refundCredits(run.member_id, credits, `refund:media:${run.verb}`, {
        refType: 'media_run',
        refId: runKey,
        actorType: 'system',
        vendorCostCny,
      }).catch(() => {});
    }
    await query(
      `UPDATE media_runs SET status = 'failed', error = $2, updated_at = $3 WHERE key = $1`,
      [runKey, message, now()],
    );
  }
}

mediaRoutes.post('/v1/media/run', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const body = await c.req.json<{
      verb?: string;
      model?: string;
      args?: Record<string, unknown>;
      inputs?: unknown[];
      results?: string;
    }>();
    if (!body.verb) throw new HttpError(400, 'verb required');
    const runKey = c.req.header('idempotency-key') || id('run');
    const preferAsync = (c.req.header('prefer') || '').includes('respond-async');

    const existing = await query(`SELECT key, status, result, error FROM media_runs WHERE key = $1`, [runKey]);
    if (existing.rowCount) {
      const row = existing.rows[0] as { status: string; result: unknown; error: string | null };
      if (row.status === 'done') return c.json(row.result || {});
      if (row.status === 'failed') throw new HttpError(500, row.error || 'run failed');
      if (row.status === 'running' || row.status === 'queued') {
        if (preferAsync) return c.json({ key: runKey, status: row.status }, 202);
        throw new HttpError(409, 'Run already in progress');
      }
    }

    const quote = await quoteMediaCredits(body.verb, body.model, {
      chars: typeof body.args?.text === 'string' ? body.args.text.length : undefined,
      seconds: typeof body.args?.seconds === 'number' ? Number(body.args.seconds) : undefined,
    });
    await query(
      `INSERT INTO media_runs (key, member_id, verb, model, status, request, credits, charged, created_at, updated_at)
       VALUES ($1,$2,$3,$4,'queued',$5::jsonb,$6,FALSE,$7,$7)`,
      [
        runKey,
        member.memberId,
        body.verb,
        body.model ?? quote.model ?? null,
        JSON.stringify(body),
        quote.credits,
        now(),
      ],
    );

    if (preferAsync) {
      void executeRun(runKey);
      return c.json({ key: runKey, status: 'queued' }, 202);
    }

    await executeRun(runKey);
    const done = await query<{ status: string; result: unknown; error: string | null }>(
      `SELECT status, result, error FROM media_runs WHERE key = $1`,
      [runKey],
    );
    const row = done.rows[0];
    if (!row || row.status === 'failed') {
      const err = row?.error || 'run failed';
      if (err.toLowerCase().includes('balance') || err.toLowerCase().includes('insufficient')) {
        throw new HttpError(402, err, { code: 'balance' });
      }
      throw new HttpError(500, err);
    }
    return c.json(row.result || {});
  } catch (e) {
    return jsonError(c, e);
  }
});

mediaRoutes.get('/v1/media/run', requireApiKey, async (c) => {
  try {
    const key = c.req.query('key');
    if (!key) throw new HttpError(400, 'key required');
    const member = c.get('member')!;
    const res = await query<{
      status: string;
      result: unknown;
      error: string | null;
      member_id: string;
    }>(`SELECT status, result, error, member_id FROM media_runs WHERE key = $1`, [key]);
    const row = res.rows[0];
    if (!row || row.member_id !== member.memberId) throw new HttpError(404, 'Run not found');
    if (row.status === 'queued' || row.status === 'running') return c.json({ key, status: row.status }, 202);
    if (row.status === 'failed') throw new HttpError(500, row.error || 'run failed');
    return c.json(row.result || {});
  } catch (e) {
    return jsonError(c, e);
  }
});

mediaRoutes.post('/v1/media/ack', requireApiKey, async (c) => {
  try {
    const body = await c.req.json<{ key?: string }>();
    if (!body.key) throw new HttpError(400, 'key required');
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

mediaRoutes.post('/v1/media/voices/forget', requireApiKey, async (c) => {
  try {
    const body = await c.req.json<{ samples?: string[] }>();
    const samples = Array.isArray(body.samples) ? body.samples : [];
    return c.json({ deleted: samples.length });
  } catch (e) {
    return jsonError(c, e);
  }
});
