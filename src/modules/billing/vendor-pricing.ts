import { query } from '../../db/pool.ts';
import { now } from '../../lib/crypto.ts';
import {
  lookupVendorPricing,
  vendorPricingFingerprint,
  VENDOR_MODEL_PRICING,
  VENDOR_PRICING_SEED_TAG,
  type ModelVendorPricing,
  type VendorPricingSeed,
} from './vendor-model-pricing.ts';

function toModelVendorPricing(seed: VendorPricingSeed): ModelVendorPricing {
  return {
    ...seed,
    updatedAt: now(),
    seedTag: VENDOR_PRICING_SEED_TAG,
  };
}

async function insertSnapshotIfChanged(modelId: string, seed: VendorPricingSeed) {
  const fingerprint = vendorPricingFingerprint(seed);
  const last = await query<{ fingerprint: string }>(
    `SELECT fingerprint FROM vendor_model_price_snapshots
     WHERE model_id = $1 ORDER BY fetched_at DESC LIMIT 1`,
    [modelId],
  );
  if (last.rows[0]?.fingerprint === fingerprint) return { inserted: false };
  await query(
    `INSERT INTO vendor_model_price_snapshots
      (model_id, vendor, unit, price_official, cny_approx, scenario, source, note, fx_usd_cny,
       fingerprint, payload, fetched_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)`,
    [
      modelId,
      seed.vendor,
      seed.unit,
      seed.priceOfficial,
      seed.cnyApprox,
      seed.scenario,
      seed.source,
      seed.note ?? null,
      seed.fxUsdCny ?? null,
      fingerprint,
      JSON.stringify(toModelVendorPricing(seed)),
      now(),
    ],
  );
  return { inserted: true };
}

export async function applyVendorPricingToModel(modelKey: string) {
  const seed = lookupVendorPricing(modelKey);
  if (!seed) return { ok: false as const, reason: 'no_seed' as const };

  const pricing = toModelVendorPricing(seed);
  const slash = modelKey.indexOf('/');
  const provider = slash > 0 ? modelKey.slice(0, slash) : null;
  const modelId = slash > 0 ? modelKey.slice(slash + 1) : modelKey;

  if (provider) {
    await query(
      `UPDATE model_catalog SET vendor_pricing = $3::jsonb
       WHERE provider = $1 AND model_id = $2`,
      [provider, modelId, JSON.stringify(pricing)],
    );
  } else {
    await query(
      `UPDATE model_catalog SET vendor_pricing = $2::jsonb WHERE model_id = $1`,
      [modelId, JSON.stringify(pricing)],
    );
  }

  const snap = await insertSnapshotIfChanged(modelKey, seed);
  return { ok: true as const, pricing, historyInserted: snap.inserted };
}

export async function refreshVendorPricing(modelId: string) {
  return applyVendorPricingToModel(modelId);
}

export async function refreshAllVendorPricing() {
  const ids = Object.keys(VENDOR_MODEL_PRICING);
  let refreshed = 0;
  let history = 0;
  for (const id of ids) {
    const r = await applyVendorPricingToModel(id);
    if (r.ok) {
      refreshed += 1;
      if (r.historyInserted) history += 1;
    }
  }
  return { refreshed, history, total: ids.length };
}

export async function seedVendorPricingIfEmpty() {
  const count = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM vendor_model_price_snapshots`,
  );
  if (Number(count.rows[0]?.n || 0) > 0) {
    // Still fill missing vendor_pricing on catalog rows.
    for (const id of Object.keys(VENDOR_MODEL_PRICING)) {
      const slash = id.indexOf('/');
      if (slash < 0) continue;
      const provider = id.slice(0, slash);
      const modelId = id.slice(slash + 1);
      await query(
        `UPDATE model_catalog SET vendor_pricing = $3::jsonb
         WHERE provider = $1 AND model_id = $2 AND vendor_pricing IS NULL`,
        [provider, modelId, JSON.stringify(toModelVendorPricing(VENDOR_MODEL_PRICING[id]!))],
      );
    }
    return { seeded: false };
  }
  await refreshAllVendorPricing();
  return { seeded: true };
}

export async function listVendorPricing() {
  const res = await query<{
    id: string;
    provider: string;
    modelId: string;
    name: string;
    vendorPricing: ModelVendorPricing | null;
  }>(
    `SELECT id, provider, model_id AS "modelId", name, vendor_pricing AS "vendorPricing"
     FROM model_catalog
     WHERE vendor_pricing IS NOT NULL
     ORDER BY provider, model_id`,
  );
  return res.rows.map((r) => ({
    modelKey: `${r.provider}/${r.modelId}`,
    catalogId: r.id,
    name: r.name,
    vendorPricing: r.vendorPricing,
  }));
}

export async function vendorPricingHistory(modelId: string) {
  const res = await query(
    `SELECT id, model_id AS "modelId", vendor, unit, price_official AS "priceOfficial",
            cny_approx AS "cnyApprox", scenario, source, note, fx_usd_cny AS "fxUsdCny",
            fingerprint, payload, fetched_at AS "fetchedAt"
     FROM vendor_model_price_snapshots
     WHERE model_id = $1
     ORDER BY fetched_at DESC
     LIMIT 50`,
    [modelId],
  );
  return res.rows;
}
