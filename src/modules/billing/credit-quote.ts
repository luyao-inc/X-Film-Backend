/**
 * Member charge amount: vendor cost × credit policy when estimable,
 * otherwise model-catalog default rates.
 */
import {
  estimateVendorCostCny,
  type ModelVendorPricing,
  type VendorPricingSeed,
} from './vendor-model-pricing.ts';
import { readCreditPolicy } from './system-settings.ts';

export type ChargeUsage = {
  inputTokens?: number;
  outputTokens?: number;
  seconds?: number;
  chars?: number;
};

export type ModelPricingEntry = {
  id: string;
  billing: string;
  creditRate: number;
  vendorPricing?: ModelVendorPricing | null;
};

/** Keep 2 decimal places; round up only (never truncate down). */
export function ceil2(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(n * 100 - 1e-9) / 100;
}

export function seedFromVendorPricing(
  vendorPricing: ModelPricingEntry['vendorPricing'],
): VendorPricingSeed | undefined {
  if (!vendorPricing) return undefined;
  return {
    vendor: vendorPricing.vendor,
    unit: vendorPricing.unit,
    priceOfficial: vendorPricing.priceOfficial,
    cnyApprox: vendorPricing.cnyApprox,
    scenario: vendorPricing.scenario,
    source: vendorPricing.source,
    ...(vendorPricing.note ? { note: vendorPricing.note } : {}),
    fxUsdCny: vendorPricing.fxUsdCny ?? null,
  };
}

export function quoteCredits(entry: ModelPricingEntry, usage?: ChargeUsage): number {
  const rate = Number(entry.creditRate) || 1;
  const billing = entry.billing || 'per_call';
  if (billing === 'per_1k_chars') {
    const chars = Math.max(1, usage?.chars ?? 1000);
    return Math.max(0.01, ceil2((chars / 1000) * rate));
  }
  if (billing === 'per_second') {
    const seconds = Math.max(1, usage?.seconds ?? 1);
    return Math.max(0.01, ceil2(seconds * rate));
  }
  if (billing === 'per_1k_tokens') {
    const tokens =
      Math.max(0, usage?.inputTokens ?? 0) + Math.max(0, usage?.outputTokens ?? 0) || 1000;
    return Math.max(0.01, ceil2((tokens / 1000) * rate));
  }
  return Math.max(0.01, ceil2(rate));
}

/**
 * credits = ceil2(vendorCostCny * markup / creditCny) when cost known;
 * else catalog quoteCredits.
 */
export async function quoteChargeCredits(
  entry: ModelPricingEntry,
  usage?: ChargeUsage,
): Promise<{ credits: number; vendorCostCny: number | null }> {
  const cost = estimateVendorCostCny(
    entry.id,
    {
      billing: entry.billing,
      inputTokens: usage?.inputTokens,
      outputTokens: usage?.outputTokens,
      seconds: usage?.seconds,
      chars: usage?.chars,
    },
    seedFromVendorPricing(entry.vendorPricing),
  );
  if (cost != null && cost > 0) {
    const { creditCny, markup } = await readCreditPolicy();
    const credits = ceil2((cost * markup) / creditCny);
    if (credits > 0) return { credits, vendorCostCny: cost };
  }
  return { credits: quoteCredits(entry, usage), vendorCostCny: cost };
}
