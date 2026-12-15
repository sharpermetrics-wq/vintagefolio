import { describe, expect, it } from 'vitest';
import { computeLedgerStats, summarizeSoldRevenue } from './ledger';
import { summarizeSold, summarizeSoldVault } from './sold';
import type { InventoryItem } from './types';

const base = {
  ledger_id: 'l', title: '', description: '', storage_location: '', date_listed: '2026-01-01',
  asking_price: null, sold_platform: null, listed_on: [], photos: [], is_draft: false, deleted_at: null,
} as unknown as InventoryItem;

const item = (over: Partial<InventoryItem>): InventoryItem => ({ ...base, id: Math.random().toString(), item_number: 'VF-1', ...over });

const items: InventoryItem[] = [
  item({ status: 'sold', sold_date: '2026-03-01', sold_price: 40, purchase_price: 10 }),
  item({ status: 'sold', sold_date: '2026-03-02', sold_price: '25.50' as unknown as number, purchase_price: null }),
  // Sold but price never recorded: counts as sold, adds nothing, excluded from the average.
  item({ status: 'sold', sold_date: '2026-03-03', sold_price: null, purchase_price: 5 }),
  // Legacy shape: sold_date + sold_price without status flip still counts.
  item({ status: 'unsold', sold_date: '2026-03-04', sold_price: 10, purchase_price: 2 }),
  item({ status: 'unsold', sold_price: null, purchase_price: 7 }),
  // Drafts and soft-deleted rows never count toward revenue.
  item({ status: 'sold', sold_date: '2026-03-05', sold_price: 999, is_draft: true }),
  item({ status: 'sold', sold_date: '2026-03-05', sold_price: 999, deleted_at: '2026-03-06' }),
];

describe('summarizeSoldRevenue (single source of truth)', () => {
  it('sums recorded sold prices of live sold items', () => {
    expect(summarizeSoldRevenue(items)).toEqual({
      count: 4,
      total: 75.5,
      pricedCount: 3,
      average: 75.5 / 3,
      missingCostCount: 1,
    });
  });

  it('Inventory, Sold Vault and Ledger all report the identical revenue total', () => {
    const shared = summarizeSoldRevenue(items).total;
    expect(summarizeSold(items).total).toBe(shared);
    expect(summarizeSoldVault(items).total).toBe(shared);
    expect(computeLedgerStats(items).totalRevenue).toBe(shared);
    expect(summarizeSold(items).count).toBe(summarizeSoldVault(items).count);
    expect(computeLedgerStats(items).soldCount).toBe(summarizeSoldRevenue(items).count);
  });

  it('handles an empty ledger', () => {
    expect(summarizeSoldRevenue([])).toEqual({ count: 0, total: 0, pricedCount: 0, average: null, missingCostCount: 0 });
  });
});
