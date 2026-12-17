import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { query } from '../../db/pool.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { requireApiKey, requireMember } from '../auth/middleware.ts';
import { agentModelCatalog, proxyAgentChatCompletions } from './agent-llm.ts';

export const accountRoutes = new Hono();

accountRoutes.get('/api/desktop/profile', requireApiKey, async (c) => {
  try {
    const member = c.get('member')!;
    const row = await query<{ display_name: string; avatar_url: string | null; email: string; username: string | null }>(
      `SELECT display_name, avatar_url, email, username FROM members WHERE id = $1`,
      [member.memberId],
    );
    const m = row.rows[0];
    if (!m) throw new HttpError(401, 'Invalid key');
    return c.json({
      user: {
        name: m.display_name,
        fullName: m.display_name,
        username: m.username,
        avatarUrl: m.avatar_url && /^https:\/\//i.test(m.avatar_url) ? m.avatar_url : null,
        primaryEmailAddress: { emailAddress: m.email },
      },
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

accountRoutes.get('/api/account/balance', requireMember, async (c) => {
  const member = c.get('member')!;
  const res = await query<{ credits: string }>(
    'SELECT credits::text AS credits FROM members WHERE id = $1',
    [member.memberId],
  );
  return c.json({ credits: Number(res.rows[0]?.credits || 0) });
});

accountRoutes.get('/api/account/ledger', requireMember, async (c) => {
  const member = c.get('member')!;
  const res = await query(
    `SELECT id, delta::float8 AS delta, balance_after::float8 AS "balanceAfter", reason, ref_type AS "refType",
            ref_id AS "refId", created_at AS "createdAt"
     FROM credit_ledger WHERE member_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [member.memberId],
  );
  return c.json({ entries: res.rows });
});

accountRoutes.get('/api/account/devices', requireMember, async (c) => {
  try {
    const member = c.get('member')!;
    const res = await query<{
      id: string;
      token_prefix: string;
      device: string | null;
      created_at: string;
    }>(
      `SELECT id, token_prefix, device, created_at::text
       FROM api_keys
       WHERE member_id = $1 AND revoked_at IS NULL
       ORDER BY created_at DESC`,
      [member.memberId],
    );
    return c.json({
      devices: res.rows.map((row) => ({
        id: row.id,
        prefix: row.token_prefix,
        device: row.device || 'xfilm Desktop',
        createdAt: Number(row.created_at),
      })),
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

accountRoutes.post('/api/account/devices/:id/disconnect', requireMember, async (c) => {
  try {
    const member = c.get('member')!;
    const id = c.req.param('id');
    const res = await query(
      `UPDATE api_keys SET revoked_at = $3
       WHERE id = $1 AND member_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [id, member.memberId, Date.now()],
    );
    if (!res.rowCount) throw new HttpError(404, 'Device not found');
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

accountRoutes.post('/api/account/delete', requireMember, async (c) => {
  try {
    const member = c.get('member')!;
    const now = Date.now();
    await query(`UPDATE api_keys SET revoked_at = $2 WHERE member_id = $1 AND revoked_at IS NULL`, [
      member.memberId,
      now,
    ]);
    await query(`DELETE FROM member_sessions WHERE member_id = $1`, [member.memberId]);
    await query(`DELETE FROM members WHERE id = $1`, [member.memberId]);
    deleteCookie(c, 'xfilm_session', { path: '/' });
    return c.json({ ok: true });
  } catch (e) {
    return jsonError(c, e);
  }
});

accountRoutes.get('/api/account/usage', requireMember, async (c) => {
  try {
    const member = c.get('member')!;
    const days = Math.min(90, Math.max(1, Number(c.req.query('days') || 30)));
    const since = Date.now() - days * 24 * 60 * 60 * 1000;

    const [balanceRes, ledgerRes, runsRes] = await Promise.all([
      query<{ credits: string }>(
        'SELECT credits::text AS credits FROM members WHERE id = $1',
        [member.memberId],
      ),
      query<{
        id: number;
        delta: number;
        reason: string;
        ref_type: string | null;
        ref_id: string | null;
        created_at: string;
      }>(
        `SELECT id, delta::float8 AS delta, reason, ref_type, ref_id, created_at::text
         FROM credit_ledger
         WHERE member_id = $1 AND created_at >= $2
         ORDER BY created_at DESC
         LIMIT 500`,
        [member.memberId, since],
      ),
      query<{
        key: string;
        verb: string;
        model: string | null;
        status: string;
        credits: number;
        request: unknown;
        created_at: string;
      }>(
        `SELECT key, verb, model, status, credits::float8 AS credits, request, created_at::text
         FROM media_runs
         WHERE member_id = $1 AND created_at >= $2
         ORDER BY created_at DESC
         LIMIT 200`,
        [member.memberId, since],
      ),
    ]);

    const balance = Number(balanceRes.rows[0]?.credits || 0);
    let spent = 0;
    let refunded = 0;
    let periodDelta = 0;
    const dayMap = new Map<string, { spent: number; generations: number; byVerb: Record<string, number> }>();

    const dayKey = (ts: number) => {
      const d = new Date(ts);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    for (const row of ledgerRes.rows) {
      const delta = Number(row.delta);
      periodDelta += delta;
      if (delta < 0) spent += -delta;
      if (delta > 0 && String(row.reason || '').startsWith('refund:')) refunded += delta;
    }

    let generations = 0;
    let failures = 0;
    for (const run of runsRes.rows) {
      generations += 1;
      if (run.status === 'failed') failures += 1;
      const ts = Number(run.created_at);
      const key = dayKey(ts);
      const bucket = dayMap.get(key) || { spent: 0, generations: 0, byVerb: {} };
      bucket.generations += 1;
      bucket.byVerb[run.verb] = (bucket.byVerb[run.verb] || 0) + Number(run.credits || 0);
      bucket.spent += Number(run.credits || 0);
      dayMap.set(key, bucket);
    }

    // Fill spend from ledger per day when runs lack charged credits
    for (const row of ledgerRes.rows) {
      const delta = Number(row.delta);
      if (delta >= 0) continue;
      const key = dayKey(Number(row.created_at));
      const bucket = dayMap.get(key) || { spent: 0, generations: 0, byVerb: {} };
      if (bucket.spent === 0) bucket.spent += -delta;
      dayMap.set(key, bucket);
    }

    const series: Array<{ day: string; spent: number; generations: number; byVerb: Record<string, number> }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const ts = Date.now() - i * 24 * 60 * 60 * 1000;
      const key = dayKey(ts);
      const bucket = dayMap.get(key) || { spent: 0, generations: 0, byVerb: {} };
      series.push({ day: key, spent: bucket.spent, generations: bucket.generations, byVerb: bucket.byVerb });
    }

    const verbLabel: Record<string, string> = {
      tts: '配音',
      sts: '换音色',
      music: '配乐',
      sfx: '音效',
      asr: '转写',
      image: '图片',
      video: '视频',
      text: '文本',
    };

    const recent = runsRes.rows.slice(0, 40).map((run) => {
      const req = (run.request && typeof run.request === 'object' ? run.request : {}) as {
        path?: string;
        args?: { text?: string; prompt?: string };
      };
      return {
        id: run.key,
        at: Number(run.created_at),
        verb: run.verb,
        verbLabel: verbLabel[run.verb] || run.verb,
        model: run.model,
        path: req.path || null,
        status: run.status,
        delta: run.status === 'failed' ? 0 : -Number(run.credits || 0),
        credits: Number(run.credits || 0),
      };
    });

    // Fallback recent from ledger if no media runs
    if (!recent.length) {
      for (const row of ledgerRes.rows.slice(0, 40)) {
        recent.push({
          id: String(row.id),
          at: Number(row.created_at),
          verb: row.ref_type || 'ledger',
          verbLabel: row.reason,
          model: null,
          path: row.ref_id,
          status: Number(row.delta) < 0 ? 'done' : 'done',
          delta: Number(row.delta),
          credits: Math.abs(Number(row.delta)),
        });
      }
    }

    return c.json({
      balance,
      days,
      summary: {
        spent,
        generations,
        modelCalls: 0,
        refunded,
        failures,
        periodDelta,
      },
      series,
      recent,
    });
  } catch (e) {
    return jsonError(c, e);
  }
});

/* Desktop openfilm-agent reads `body.data` (OpenAI-style), not `body.models`. */
accountRoutes.get('/v1/agent/models', requireApiKey, async (c) => c.json(await agentModelCatalog()));

/* Pi / quickAsk: `{baseUrl}/chat/completions` — must exist or Studio shows raw "404 404 Not Found". */
accountRoutes.post('/v1/agent/chat/completions', requireApiKey, (c) => proxyAgentChatCompletions(c));

