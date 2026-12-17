import { query } from '../../db/pool.ts';
import { now } from '../../lib/crypto.ts';

export type CreditPolicySettings = {
  /** CNY value of 1 credit (e.g. 0.1 → 1积分=¥0.1). */
  creditCny: number;
  /** Member price markup over vendor cost (e.g. 1.2 = +20%). */
  markup: number;
};

export type SystemSettingsAdminView = {
  credits: CreditPolicySettings;
  creditsPerCny: number;
  source: 'db' | 'env';
  envDefaults: CreditPolicySettings;
};

const DEFAULT_CREDIT_CNY = 0.1;
const DEFAULT_MARKUP = 1.2;

function parsePositive(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw.trim());
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallback;
}

function parseMarkup(raw: unknown, fallback: number): number {
  const n = parsePositive(raw, fallback);
  return n >= 1 ? n : fallback;
}

export function envCreditDefaults(): CreditPolicySettings {
  return {
    creditCny: parsePositive(process.env.XFILM_CREDIT_CNY, DEFAULT_CREDIT_CNY),
    markup: parseMarkup(process.env.XFILM_CREDIT_MARKUP, DEFAULT_MARKUP),
  };
}

function normalizeCredits(raw: unknown, fallback: CreditPolicySettings): CreditPolicySettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...fallback };
  const row = raw as Partial<CreditPolicySettings>;
  return {
    creditCny: parsePositive(row.creditCny, fallback.creditCny),
    markup: parseMarkup(row.markup, fallback.markup),
  };
}

export async function ensureSystemSettingsRow() {
  const env = envCreditDefaults();
  await query(
    `INSERT INTO system_settings (id, payload, updated_at)
     VALUES ('default', $1::jsonb, $2)
     ON CONFLICT (id) DO NOTHING`,
    [JSON.stringify({ version: 1, credits: env }), now()],
  );
}

export async function readCreditPolicy(): Promise<CreditPolicySettings> {
  const env = envCreditDefaults();
  const res = await query<{ payload: { credits?: CreditPolicySettings } }>(
    `SELECT payload FROM system_settings WHERE id = 'default'`,
  );
  if (!res.rowCount) return env;
  return normalizeCredits(res.rows[0].payload?.credits, env);
}

export async function readSystemSettingsAdmin(): Promise<SystemSettingsAdminView> {
  const env = envCreditDefaults();
  const res = await query<{ payload: { credits?: CreditPolicySettings } }>(
    `SELECT payload FROM system_settings WHERE id = 'default'`,
  );
  const credits = res.rowCount
    ? normalizeCredits(res.rows[0].payload?.credits, env)
    : env;
  return {
    credits,
    creditsPerCny: credits.markup / credits.creditCny,
    source: res.rowCount ? 'db' : 'env',
    envDefaults: env,
  };
}

export async function writeCreditPolicy(patch: Partial<CreditPolicySettings>) {
  const current = await readSystemSettingsAdmin();
  const next: CreditPolicySettings = {
    creditCny:
      patch.creditCny !== undefined
        ? parsePositive(patch.creditCny, current.credits.creditCny)
        : current.credits.creditCny,
    markup:
      patch.markup !== undefined
        ? parseMarkup(patch.markup, current.credits.markup)
        : current.credits.markup,
  };
  if (!(next.creditCny > 0)) throw new Error('creditCny 必须为正数');
  if (!(next.markup >= 1)) throw new Error('markup 必须 ≥ 1');
  await query(
    `INSERT INTO system_settings (id, payload, updated_at)
     VALUES ('default', $1::jsonb, $2)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
    [JSON.stringify({ version: 1, credits: next }), now()],
  );
  return readSystemSettingsAdmin();
}
