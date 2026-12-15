import { describe, expect, it } from 'vitest';
import { sortSoldVault, summarizeSoldVault } from './sold';
import type { InventoryItem } from './types';

const item = (overrides: Partial<InventoryItem>): InventoryItem => ({
  id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Chair', description: '',
  date_listed: '2026-01-01', purchase_price: 5, asking_price: 100, status: 'sold',
  storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '',
  ...overrides,
} as InventoryItem);

describe('sold vault calculations', () => {
  const a = item({ item_number: 'A', sold_date: '2026-01-03', sold_price: 40 });
  const b = item({ item_number: 'B', sold_date: '2026-01-10', sold_price: 80 });
  const missing = item({ item_number: 'C', date_listed: '', sold_date: null, sold_price: null });
  const bad = item({ item_number: 'D', date_listed: '2026-01-12', sold_date: '2026-01-10', sold_price: 0 });
  it('sorts newest, fastest and highest price with missing or impossible dates last without mutation', () => {
    const input = [missing, b, bad, a];
    expect(sortSoldVault(input, 'newest').map(x => x.item_number)).toEqual(['B', 'D', 'A', 'C']);
    expect(sortSoldVault(input, 'fastest').map(x => x.item_number)).toEqual(['A', 'B', 'D', 'C']);
    expect(sortSoldVault(input, 'highest').map(x => x.item_number)).toEqual(['B', 'A', 'D', 'C']);
    expect(input[0]).toBe(missing);
  });
  it('averages recorded sale prices only and retains zero as a recorded sale price', () => {
    expect(summarizeSoldVault([a, b, missing, bad])).toEqual({ count: 4, total: 120, average: 40, pricedCount: 3 });
    expect(summarizeSoldVault([missing]).average).toBeNull();
  });
});
