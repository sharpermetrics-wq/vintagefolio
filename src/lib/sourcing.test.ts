import { describe, expect, it } from 'vitest';
import {
  calculatePlatformFee,
  computeMaxPay,
  evaluateSourcingVerdict,
  selectCheapestPlatformFee,
} from './sourcing';

describe('platform fee table', () => {
  it('computes Marketplace ($0), eBay.ca (13.25% + $0.40), and Etsy (9.5% + $0.45)', () => {
    expect(calculatePlatformFee(100, 'marketplace')).toBe(0);
    expect(calculatePlatformFee(100, 'ebay')).toBe(13.65);
    expect(calculatePlatformFee(100, 'etsy')).toBe(9.95);
  });

  it('picks the cheapest platform fee', () => {
    expect(selectCheapestPlatformFee(90)).toMatchObject({
      platform: 'marketplace',
      fee: 0,
    });
    expect(selectCheapestPlatformFee(90, ['ebay', 'etsy'])).toMatchObject({
      platform: 'etsy',
      fee: 9,
    });
  });
});

describe('spec verified sourcing math examples', () => {
  // Fixture from spec §3.4 / mockup: likelyResale = $90, fees = $17 (yields max $24 at 3x, $36 at 2x)
  const likelyResale = 90;
  const feesCad = 17;

  it('computes maxPay = floor((resale - fees) / margin)', () => {
    expect(computeMaxPay(likelyResale, feesCad, 3)).toBe(24);
    expect(computeMaxPay(likelyResale, feesCad, 2)).toBe(36);
  });

  it('tag $14 at 3x -> BUY', () => {
    const res = evaluateSourcingVerdict({
      likelyResale,
      feesCad,
      tagPrice: 14,
      margin: 3,
      confidence: 4,
      compsCount: 5,
    });
    expect(res.verdict).toBe('BUY');
    expect(res.maxPay).toBe(24);
    expect(res.profit).toBe(59);
  });

  it('tag $30 at 3x -> PASS ($6 over)', () => {
    const res = evaluateSourcingVerdict({
      likelyResale,
      feesCad,
      tagPrice: 30,
      margin: 3,
      confidence: 4,
      compsCount: 5,
    });
    expect(res.verdict).toBe('PASS');
    expect(res.maxPay).toBe(24);
    expect(res.reason).toContain('$6 over');
  });

  it('switching tag $30 to 2x -> BUY, max $36', () => {
    const res = evaluateSourcingVerdict({
      likelyResale,
      feesCad,
      tagPrice: 30,
      margin: 2,
      confidence: 4,
      compsCount: 5,
    });
    expect(res.verdict).toBe('BUY');
    expect(res.maxPay).toBe(36);
  });
});

describe('$15 floor and MAYBE rules', () => {
  it('returns PASS "Under $15 floor" when likely resale < $15', () => {
    const res = evaluateSourcingVerdict({
      likelyResale: 14,
      feesCad: 0,
      tagPrice: 2,
      margin: 3,
      confidence: 5,
      compsCount: 8,
    });
    expect(res.verdict).toBe('PASS');
    expect(res.reason).toBe('Under $15 floor');
    expect(res.underFloor).toBe(true);
  });

  it('returns MAYBE (never BUY) when confidence <= 2 or compsCount < 3', () => {
    const lowConf = evaluateSourcingVerdict({
      likelyResale: 90,
      feesCad: 0,
      tagPrice: 5,
      margin: 3,
      confidence: 2,
      compsCount: 5,
    });
    expect(lowConf.verdict).toBe('MAYBE');
    expect(lowConf.lowConfidence).toBe(true);

    const fewComps = evaluateSourcingVerdict({
      likelyResale: 90,
      feesCad: 0,
      tagPrice: 5,
      margin: 3,
      confidence: 4,
      compsCount: 2,
    });
    expect(fewComps.verdict).toBe('MAYBE');
    expect(fewComps.lowConfidence).toBe(true);
  });
});
