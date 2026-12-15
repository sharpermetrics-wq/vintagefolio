import { describe, it, expect } from 'vitest';
import { daysToSell, putBackPatch, sortBySoldDateDesc, summarizeSold } from './sold';
import type { InventoryItem } from './types';

function item(o: Partial<InventoryItem>): InventoryItem {
  return {
    id: 'i',
    ledger_id: 'l',
    item_number: 'VF-001',
    title: 't',
    description: '',
    date_listed: '2026-10-01',
    purchase_price: 5,
    asking_price: 40,
    status: 'sold',
    storage_location: '',
    condition_notes: '',
    listed_on: [],
    created_at: '',
    updated_at: '',
    ...o,
  } as InventoryItem;
}

describe('putBackPatch', () => {
  it('returns to unsold, clears sold fields, and leaves asking_price alone', () => {
    const p = putBackPatch();
    expect(p).toEqual({ status: 'unsold', sold_price: null, sold_date: null, sold_platform: null });
    expect('asking_price' in p).toBe(false);
  });
  it('applied to a sold item leaves it unsold, hidden from the sold summary, with asking price intact', () => {
    const sold = item({ status: 'sold', sold_price: 35, sold_date: '2026-10-09', sold_platform: 'marketplace' });
    const back = { ...sold, ...putBackPatch() };
    expect(back.asking_price).toBe(40);
    expect(back.status).toBe('unsold');
    expect(summarizeSold([back])).toEqual({ count: 0, total: 0, average: 0 });
  });
});

describe('daysToSell', () => {
  it('counts whole days between listed and sold', () => {
    expect(daysToSell({ date_listed: '2026-10-01', sold_date: '2026-10-11' })).toBe(10);
  });
  it('is 0 for same-day sales and clamps negatives', () => {
    expect(daysToSell({ date_listed: '2026-10-01', sold_date: '2026-10-01' })).toBe(0);
    expect(daysToSell({ date_listed: '2026-10-05', sold_date: '2026-10-01' })).toBe(0);
  });
  it('is null when a date is missing', () => {
    expect(daysToSell({ date_listed: '2026-10-01', sold_date: null })).toBeNull();
  });
});

describe('sortBySoldDateDesc', () => {
  it('orders newest sold first, undated last, without mutating input', () => {
    const a = item({ item_number: 'VF-001', sold_date: '2026-10-05' });
    const b = item({ item_number: 'VF-002', sold_date: '2026-11-01' });
    const c = item({ item_number: 'VF-003', sold_date: null });
    const input = [a, c, b];
    expect(sortBySoldDateDesc(input).map((x) => x.item_number)).toEqual(['VF-002', 'VF-001', 'VF-003']);
    expect(input[0]).toBe(a);
  });
});

describe('summarizeSold', () => {
  it('reports count, total and average of sold prices only', () => {
    const s = summarizeSold([
      item({ sold_price: 30 }),
      item({ sold_price: 50 }),
      item({ status: 'unsold', sold_price: null, sold_date: null }),
    ]);
    expect(s).toEqual({ count: 2, total: 80, average: 40 });
  });
  it('handles an empty set', () => {
    expect(summarizeSold([])).toEqual({ count: 0, total: 0, average: 0 });
  });
});
