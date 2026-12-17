import { query } from '../../db/pool.ts';
import type { ModelPricingEntry } from './credit-quote.ts';
import type { ModelVendorPricing } from './vendor-model-pricing.ts';
import { quoteChargeCredits, type ChargeUsage } from './credit-quote.ts';

export type CatalogRow = {
  id: string;
  verb: string;
  provider: string;
  modelId: string;
  name: string;
  billing: string;
  creditRate: number;
  vendorPricing: ModelVendorPricing | null;
  enabled: boolean;
};

export async function findCatalogModel(
  verb: string,
  model?: string | null,
): Promise<CatalogRow | null> {
  if (model && model.includes('/')) {
    const provider = model.slice(0, model.indexOf('/'));
    const modelId = model.slice(model.indexOf('/') + 1);
    const res = await query<{
      id: string;
      verb: string;
      provider: string;
      modelId: string;
      name: string;
      billing: string;
      creditRate: string;
      vendorPricing: ModelVendorPricing | null;
      enabled: boolean;
    }>(
      `SELECT id, verb, provider, model_id AS "modelId", name, billing,
              credit_rate::text AS "creditRate", vendor_pricing AS "vendorPricing", enabled
       FROM model_catalog
       WHERE verb = $1 AND provider = $2 AND model_id = $3
       LIMIT 1`,
      [verb, provider, modelId],
    );
    if (res.rowCount) {
      const r = res.rows[0];
      return { ...r, creditRate: Number(r.creditRate) };
    }
  }

  const def = await query<{ provider: string; model_id: string }>(
    `SELECT provider, model_id FROM platform_defaults WHERE verb = $1`,
    [verb],
  );
  if (def.rowCount) {
    const { provider, model_id } = def.rows[0];
    const res = await query<{
      id: string;
      verb: string;
      provider: string;
      modelId: string;
      name: string;
      billing: string;
      creditRate: string;
      vendorPricing: ModelVendorPricing | null;
      enabled: boolean;
    }>(
      `SELECT id, verb, provider, model_id AS "modelId", name, billing,
              credit_rate::text AS "creditRate", vendor_pricing AS "vendorPricing", enabled
       FROM model_catalog
       WHERE enabled = TRUE AND verb = $1 AND provider = $2 AND model_id = $3
       LIMIT 1`,
      [verb, provider, model_id],
    );
    if (res.rowCount) {
      const r = res.rows[0];
      return { ...r, creditRate: Number(r.creditRate) };
    }
  }

  const res = await query<{
    id: string;
    verb: string;
    provider: string;
    modelId: string;
    name: string;
    billing: string;
    creditRate: string;
    vendorPricing: ModelVendorPricing | null;
    enabled: boolean;
  }>(
    `SELECT id, verb, provider, model_id AS "modelId", name, billing,
            credit_rate::text AS "creditRate", vendor_pricing AS "vendorPricing", enabled
     FROM model_catalog
     WHERE enabled = TRUE AND verb = $1
     ORDER BY sort_order LIMIT 1`,
    [verb],
  );
  if (!res.rowCount) return null;
  const r = res.rows[0];
  return { ...r, creditRate: Number(r.creditRate) };
}

export function toPricingEntry(row: CatalogRow): ModelPricingEntry {
  return {
    id: `${row.provider}/${row.modelId}`,
    billing: row.billing,
    creditRate: row.creditRate,
    vendorPricing: row.vendorPricing,
  };
}

export async function quoteMediaCredits(
  verb: string,
  model?: string | null,
  usage?: ChargeUsage,
) {
  const row = await findCatalogModel(verb, model);
  if (!row) {
    return { credits: 1, settles: true as const, vendorCostCny: null as number | null, model: null };
  }
  const quoted = await quoteChargeCredits(toPricingEntry(row), usage);
  return {
    credits: quoted.credits,
    settles: true as const,
    vendorCostCny: quoted.vendorCostCny,
    model: `${row.provider}/${row.modelId}`,
    billing: row.billing,
    catalogCreditRate: row.creditRate,
  };
}
