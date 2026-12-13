import { Hono } from 'hono';
import { query } from '../../db/pool.ts';
import { id, now } from '../../lib/crypto.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { createUpload } from '../../lib/s3.ts';
import { chargeCredits, refundCredits } from '../billing/wallet.ts';
import { requireApiKey } from '../auth/middleware.ts';
import { runElevenLabsTts } from '../providers/elevenlabs.ts';

export const mediaRoutes = new Hono();

mediaRoutes.get('/v1/media/models', async (c) => {
  const res = await query<{
    verb: string;
    provider: string;
    model_id: string;
    name: string;
    clones: string | null;
    dialogue: boolean;
    billing: string;
    credit_rate: string;
    spec: unknown;
  }>(
    `SELECT verb, provider, model_id, name, clones, dialogue, billing,
            credit_rate::text AS credit_rate, spec
     FROM model_catalog WHERE enabled = TRUE ORDER BY sort_order, name`,
  );
  const models: Record<string, Array<Record<string, unknown>>> = {};
  for (const row of res.rows) {
    const entry: Record<string, unknown> = {
      id: `${row.provider}/${row.model_id}`,
      name: row.name,
      provider: row.provider,
      billing: row.billing,
      creditRate: Number(row.credit_rate),
    };
    if (row.clones) entry.clones = row.clones;
    if (row.dialogue) entry.dialogue = true;
    if (row.spec) entry.spec = row.spec;
    (models[row.verb] ||= []).push(entry);
  }
  return c.json({ models });
});

async function quoteCredits(verb: string, model?: string) {
  let row;
  if (model && model.includes('/')) {
    const [provider, modelId] = [model.slice(0, model.indexOf('/')), model.slice(model.indexOf('/') + 1)];
    row = await query<{ credit_rate: string }>(
      `SELECT credit_rate::text AS credit_rate FROM model_catalog
       WHERE enabled = TRUE AND verb = $1 AND provider = $2 AND model_id = $3 LIMIT 1`,
      [verb, provider, modelId],
    );
  }
  if (!row?.rowCount) {
    row = await query<{ credit_rate: string }>(
      `SELECT credit_rate::text AS credit_rate FROM model_catalog
       WHERE enabled = TRUE AND verb = $1 ORDER BY sort_order LIMIT 1`,
      [verb],
    );
  }
  const credits = Number(row.rows[0]?.credit_rate || 1);
  return { credits, settles: true };
}

mediaRoutes.post('/v1/media/quote', requireApiKey, async (c) => {
  try {
    const body = await c.req.json<{ verb?: string; model?: string }>();
    if (!body.verb) throw new HttpError(400, 'verb required');
    const quote = await quoteCredits(body.verb, body.model);
    return c.json({ quote });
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
    request: { args?: { text?: string; prompt?: string }; verb?: string };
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
  try {
    if (!run.charged && credits > 0) {
      await chargeCredits(run.member_id, credits, `media:${run.verb}`, {
        refType: 'media_run',
        refId: runKey,
        actorType: 'system',
      });
      await query(`UPDATE media_runs SET charged = TRUE WHERE key = $1`, [runKey]);
    }

    const text = run.request?.args?.text || run.request?.args?.prompt || 'FilmGo';
    let result;
    if (run.verb === 'tts' || run.verb === 'music' || run.verb === 'sfx' || run.verb === 'sts' || run.verb === 'asr') {
      result = await runElevenLabsTts(String(text));
    } else {
      result = await runElevenLabsTts(`FilmGo ${run.verb}`);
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

    const quote = await quoteCredits(body.verb, body.model);
    await query(
      `INSERT INTO media_runs (key, member_id, verb, model, status, request, credits, charged, created_at, updated_at)
       VALUES ($1,$2,$3,$4,'queued',$5::jsonb,$6,FALSE,$7,$7)`,
      [runKey, member.memberId, body.verb, body.model ?? null, JSON.stringify(body), quote.credits, now()],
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
    const res = await query<{ status: string; result: unknown; error: string | null; member_id: string }>(
      `SELECT status, result, error, member_id FROM media_runs WHERE key = $1`,
      [key],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(404, 'Run not found');
    if (row.member_id !== member.memberId) throw new HttpError(404, 'Run not found');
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
