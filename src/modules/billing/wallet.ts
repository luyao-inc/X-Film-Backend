import { query, withTransaction, type DbClient } from '../../db/pool.ts';
import { HttpError } from '../../lib/errors.ts';
import { now } from '../../lib/crypto.ts';

export async function getBalance(memberId: string) {
  const res = await query<{ credits: string }>(
    'SELECT credits::text AS credits FROM members WHERE id = $1',
    [memberId],
  );
  if (!res.rowCount) throw new HttpError(404, 'Member not found');
  return Number(res.rows[0].credits);
}

async function applyDelta(
  client: DbClient,
  memberId: string,
  delta: number,
  reason: string,
  meta: {
    refType?: string;
    refId?: string;
    actorType?: string;
    actorId?: string;
    vendorCostCny?: number | null;
  } = {},
) {
  const locked = await client.query<{ credits: string }>(
    'SELECT credits::text AS credits FROM members WHERE id = $1 FOR UPDATE',
    [memberId],
  );
  if (!locked.rowCount) throw new HttpError(404, 'Member not found');
  const current = Number(locked.rows[0].credits);
  const next = Math.round((current + delta) * 10000) / 10000;
  if (next < -0.0001) {
    throw new HttpError(402, 'Insufficient xfilm balance', { code: 'balance' });
  }
  await client.query('UPDATE members SET credits = $2 WHERE id = $1', [memberId, next]);
  await client.query(
    `INSERT INTO credit_ledger
      (member_id, delta, balance_after, reason, ref_type, ref_id, actor_type, actor_id, vendor_cost_cny, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      memberId,
      delta,
      next,
      reason,
      meta.refType ?? null,
      meta.refId ?? null,
      meta.actorType ?? null,
      meta.actorId ?? null,
      meta.vendorCostCny ?? null,
      now(),
    ],
  );
  return next;
}

export async function chargeCredits(
  memberId: string,
  credits: number,
  reason: string,
  meta: {
    refType?: string;
    refId?: string;
    actorType?: string;
    actorId?: string;
    vendorCostCny?: number | null;
  } = {},
) {
  if (credits <= 0) return getBalance(memberId);
  return withTransaction((client) => applyDelta(client, memberId, -credits, reason, meta));
}

export async function refundCredits(
  memberId: string,
  credits: number,
  reason: string,
  meta: {
    refType?: string;
    refId?: string;
    actorType?: string;
    actorId?: string;
    vendorCostCny?: number | null;
  } = {},
) {
  if (credits <= 0) return getBalance(memberId);
  return withTransaction((client) => applyDelta(client, memberId, credits, reason, meta));
}

export async function adjustCredits(
  memberId: string,
  delta: number,
  reason: string,
  actor: { actorType: string; actorId: string },
) {
  return withTransaction((client) => applyDelta(client, memberId, delta, reason, actor));
}
