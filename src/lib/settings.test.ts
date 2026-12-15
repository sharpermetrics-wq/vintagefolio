import { describe, expect, it } from 'vitest';
import { parseWorkspaceSettings } from './settings';

const valid = { name: '  Maple Finds ', location_label: 'Halifax, NS', currency: 'CAD', ebay_marketplace: 'EBAY_CA', sku_prefix: 'mf1' };

describe('workspace settings validation', () => {
  it('accepts valid settings, trims text and upper-cases the SKU prefix', () => {
    expect(parseWorkspaceSettings(valid)).toEqual({
      ok: true,
      value: { name: 'Maple Finds', location_label: 'Halifax, NS', currency: 'CAD', ebay_marketplace: 'EBAY_CA', sku_prefix: 'MF1' },
    });
  });

  it('rejects values the ledgers CHECK constraints would reject', () => {
    expect(parseWorkspaceSettings({ ...valid, currency: 'EUR' }).ok).toBe(false);
    expect(parseWorkspaceSettings({ ...valid, ebay_marketplace: 'EBAY_GB' }).ok).toBe(false);
    expect(parseWorkspaceSettings({ ...valid, sku_prefix: 'TOO-LONG-1' })).toEqual({ ok: false, error: 'SKU prefix must be 1–8 letters or numbers' });
    expect(parseWorkspaceSettings({ ...valid, sku_prefix: '' }).ok).toBe(false);
    expect(parseWorkspaceSettings({ ...valid, name: '   ' })).toEqual({ ok: false, error: 'Shop name is required' });
  });

  it('never passes billing fields through', () => {
    const out = parseWorkspaceSettings({ ...valid, scan_credits: 9999, plan: 'pro' });
    expect(out.ok && Object.keys(out.value).sort()).toEqual(['currency', 'ebay_marketplace', 'location_label', 'name', 'sku_prefix']);
  });
});
