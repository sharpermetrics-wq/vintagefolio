import type { ListingPlatformKey } from './types';

export type TargetMargin = 2 | 3 | 4;
export type SourcingVerdict = 'BUY' | 'PASS' | 'MAYBE';

export const SOURCING_FLOOR_CAD = 15;

/**
 * Estimated platform fee schedules (CAD).
 * These are estimates the owner can tweak in one place.
 */
export const PLATFORM_FEE_ESTIMATES: Record<
  ListingPlatformKey,
  { rate: number; fixed: number; label: string }
> = {
  marketplace: {
    rate: 0,
    fixed: 0,
    label: 'Marketplace (local, $0 fees)',
  },
  ebay: {
    rate: 0.1325,
    fixed: 0.4,
    label: 'eBay.ca (~13.25% + $0.40)',
  },
  etsy: {
    rate: 0.095, // 6.5% transaction + 3% payment processing
    fixed: 0.45, // $0.20 listing + $0.25 processing
    label: 'Etsy (6.5% + $0.20 + 3% + $0.25)',
  },
};

export function calculatePlatformFee(
  resaleCad: number,
  platform: ListingPlatformKey
): number {
  if (!Number.isFinite(resaleCad) || resaleCad <= 0) return 0;
  const spec = PLATFORM_FEE_ESTIMATES[platform];
  return Math.round((resaleCad * spec.rate + spec.fixed) * 100) / 100;
}

export function selectCheapestPlatformFee(
  resaleCad: number,
  platforms: ListingPlatformKey[] = ['marketplace', 'ebay', 'etsy']
): { platform: ListingPlatformKey; fee: number; label: string } {
  let bestPlatform = platforms[0] ?? 'marketplace';
  let bestFee = Infinity;

  for (const p of platforms) {
    const fee = calculatePlatformFee(resaleCad, p);
    if (fee < bestFee) {
      bestFee = fee;
      bestPlatform = p;
    }
  }

  return {
    platform: bestPlatform,
    fee: Number.isFinite(bestFee) ? bestFee : 0,
    label: PLATFORM_FEE_ESTIMATES[bestPlatform].label,
  };
}

export function computeMaxPay(
  resaleCad: number,
  feesCad: number,
  margin: TargetMargin
): number {
  if (!Number.isFinite(resaleCad) || !Number.isFinite(feesCad)) return 0;
  return Math.max(0, Math.floor((resaleCad - feesCad) / margin));
}

export interface SourcingVerdictEvaluation {
  verdict: SourcingVerdict;
  reason: string;
  maxPay: number;
  profit: number | null;
  underFloor: boolean;
  lowConfidence: boolean;
}

export function evaluateSourcingVerdict(params: {
  likelyResale: number | null;
  feesCad: number;
  tagPrice: number | null;
  margin: TargetMargin;
  confidence: number;
  compsCount: number;
  sellTime?: string;
}): SourcingVerdictEvaluation {
  const { likelyResale, feesCad, tagPrice, margin, confidence, compsCount, sellTime } =
    params;

  if (likelyResale == null || !Number.isFinite(likelyResale) || likelyResale < SOURCING_FLOOR_CAD) {
    return {
      verdict: 'PASS',
      reason: 'Under $15 floor',
      maxPay: 0,
      profit: tagPrice != null && likelyResale != null ? Math.round(likelyResale - feesCad - tagPrice) : null,
      underFloor: true,
      lowConfidence: confidence <= 2 || compsCount < 3,
    };
  }

  const maxPay = computeMaxPay(likelyResale, feesCad, margin);
  const lowConfidence = confidence <= 2 || compsCount < 3;
  const profit =
    tagPrice != null && Number.isFinite(tagPrice)
      ? Math.round(likelyResale - feesCad - tagPrice)
      : null;

  if (lowConfidence) {
    const overText =
      tagPrice != null && Number.isFinite(tagPrice) && tagPrice > maxPay
        ? ` · $${Math.round(tagPrice - maxPay)} over max`
        : '';
    return {
      verdict: 'MAYBE',
      reason: `Low confidence (${compsCount} eBay.ca ${compsCount === 1 ? 'comp' : 'comps'})${overText}`,
      maxPay,
      profit,
      underFloor: false,
      lowConfidence: true,
    };
  }

  if (tagPrice == null || !Number.isFinite(tagPrice)) {
    return {
      verdict: 'BUY',
      reason: `Pay at most $${maxPay} for ${margin}×`,
      maxPay,
      profit: null,
      underFloor: false,
      lowConfidence: false,
    };
  }

  if (tagPrice <= maxPay) {
    const underBy = Math.round(maxPay - tagPrice);
    const sellNote = sellTime ? ` Sells in ${sellTime}.` : '';
    return {
      verdict: 'BUY',
      reason: `Under max by $${underBy}.${sellNote}`,
      maxPay,
      profit,
      underFloor: false,
      lowConfidence: false,
    };
  }

  const overBy = Math.round(tagPrice - maxPay);
  return {
    verdict: 'PASS',
    reason: `$${overBy} over your max for ${margin}×.`,
    maxPay,
    profit,
    underFloor: false,
    lowConfidence: false,
  };
}
