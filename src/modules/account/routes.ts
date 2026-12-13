import { Hono } from 'hono';
import { query } from '../../db/pool.ts';
import { HttpError, jsonError } from '../../lib/errors.ts';
import { requireApiKey, requireMember } from '../auth/middleware.ts';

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

accountRoutes.get('/v1/agent/models', requireApiKey, async (c) => {
  return c.json({ models: [{ id: 'filmgo/default', name: 'FilmGo Default' }] });
});
