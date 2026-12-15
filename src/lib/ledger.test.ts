import { describe, it, expect } from 'vitest';
import {
  computeLedgerStats,
  computeMonthlyBreakdown,
  computeAestheticBreakdown,
  computeStaleDays,
  getStaleTier,
  computeMargin,
  filterItemsByPeriod,
  getActiveListingsNeedingDelist,
  itemsToCsv,
  formatMoney,
} from './ledger';
import { InventoryItem } from './types';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'item-1',
    ledger_id: '00000000-0000-0000-0000-000000000001',
    item_number: 'VF-0001',
    title: 'Pyrex Butterprint 404',
    description: 'Turquoise on white mixing bowl',
    date_listed: '2026-10-01',
    purchase_price: 20,
    asking_price: 75,
    status: 'unsold',
    storage_location: 'Bin B3',
    condition_notes: '',
    listed_on: [],
    assigned_aesthetic: 'Mid-Century Modern',
    created_at: '2026-10-01T12:00:00Z',
    updated_at: '2026-10-01T12:00:00Z',
    ...overrides,
  };
}

describe('computeLedgerStats', () => {
  it('computes realized profit, unsold cost, and net cash flow', () => {
    const items: InventoryItem[] = [
      makeItem({
        id: '1',
        purchase_price: 22,
        asking_price: 245,
        sold_price: 245,
        sold_date: '2026-11-09',
        status: 'sold',
      }),
      makeItem({
        id: '2',
        purchase_price: 30,
        asking_price: 50,
        sold_price: 24,
        sold_date: '2026-10-28',
        status: 'sold',
      }),
      makeItem({
        id: '3',
        purchase_price: 38,
        asking_price: 74,
        status: 'unsold',
      }),
    ];

    const stats = computeLedgerStats(items);
    expect(stats.realizedProfit).toBe(217);
    expect(stats.unsoldCost).toBe(38);
    expect(stats.totalRevenue).toBe(269);
    expect(stats.totalSpent).toBe(90);
    expect(stats.netCashFlow).toBe(179);
    expect(stats.soldCount).toBe(2);
    expect(stats.unsoldCount).toBe(1);
    expect(stats.totalAsking).toBe(74);
  });

  it('handles empty inventory cleanly', () => {
    const stats = computeLedgerStats([]);
    expect(stats.realizedProfit).toBe(0);
    expect(stats.unsoldCost).toBe(0);
    expect(stats.netCashFlow).toBe(0);
  });

  it('matches original App.tsx ledger maths across edge cases', () => {
    const items: InventoryItem[] = [
      // Sold with profit
      makeItem({
        id: 'a1',
        purchase_price: 25,
        sold_date: '2026-10-10',
        sold_price: 100,
        status: 'sold',
      }),
      // Sold at a loss
      makeItem({
        id: 'a2',
        purchase_price: 60,
        sold_date: '2026-10-12',
        sold_price: 40,
        status: 'sold',
      }),
      // Sold for $0 (e.g. donated/written off)
      makeItem({
        id: 'a3',
        purchase_price: 15,
        sold_date: '2026-10-15',
        sold_price: 0,
        status: 'sold',
      }),
      // Unsold with cost
      makeItem({
        id: 'a4',
        purchase_price: 85,
        status: 'unsold',
      }),
      // Unsold with null cost
      makeItem({
        id: 'a5',
        purchase_price: null,
        status: 'unsold',
      }),
    ];

    // Direct App.tsx formula
    let expectedRealized = 0;
    let expectedUnsold = 0;
    let expectedRev = 0;
    let expectedSpent = 0;
    for (const it of items) {
      const cost = Number(it.purchase_price) || 0;
      expectedSpent += cost;
      if (it.sold_date && it.sold_price !== undefined && it.sold_price !== null) {
        const rev = Number(it.sold_price) || 0;
        expectedRev += rev;
        expectedRealized += rev - cost;
      } else {
        expectedUnsold += cost;
      }
    }

    const stats = computeLedgerStats(items);
    expect(stats.realizedProfit).toBe(expectedRealized); // (100-25)+(40-60)+(0-15) = 40
    expect(stats.unsoldCost).toBe(expectedUnsold); // 85
    expect(stats.netCashFlow).toBe(expectedRev - expectedSpent); // 140 - 185 = -45
  });
});

describe('computeMonthlyBreakdown', () => {
  it('groups stock spend by date_listed and revenue by sold_date', () => {
    const ref = new Date(2026, 10, 14);
    const items: InventoryItem[] = [
      makeItem({
        id: '1',
        date_listed: '2026-10-05',
        purchase_price: 30,
        sold_date: '2026-11-09',
        sold_price: 120,
        status: 'sold',
      }),
      makeItem({
        id: '2',
        date_listed: '2026-11-02',
        purchase_price: 20,
        status: 'unsold',
      }),
    ];

    const months = computeMonthlyBreakdown(items, 3, ref);
    expect(months.map((m) => m.monthKey)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(months[1]).toMatchObject({ revenue: 0, cost: 30, net: -30 });
    expect(months[2]).toMatchObject({ revenue: 120, cost: 20, net: 100 });
  });
});

describe('computeAestheticBreakdown', () => {
  it('aggregates profit and unsold cost per aesthetic sorted by profit desc', () => {
    const items: InventoryItem[] = [
      makeItem({
        id: '1',
        assigned_aesthetic: 'Dark Academia',
        purchase_price: 20,
        sold_price: 100,
        sold_date: '2026-11-01',
        status: 'sold',
      }),
      makeItem({
        id: '2',
        assigned_aesthetic: 'Mid-Century Modern',
        purchase_price: 40,
        status: 'unsold',
      }),
    ];

    const breakdown = computeAestheticBreakdown(items);
    expect(breakdown[0].aesthetic).toBe('Dark Academia');
    expect(breakdown[0].realizedProfit).toBe(80);
    const mcm = breakdown.find((b) => b.aesthetic === 'Mid-Century Modern');
    expect(mcm?.unsoldCost).toBe(40);
  });
});

describe('stale days & margin', () => {
  it('computes stale days and tiers only for unsold items', () => {
    const ref = new Date(2026, 10, 14);
    expect(computeStaleDays('2026-10-15', 'unsold', ref)).toBe(30);
    expect(getStaleTier(30)).toBe('30');
    expect(getStaleTier(67)).toBe('60');
    expect(getStaleTier(94)).toBe('90');
    expect(computeStaleDays('2026-01-01', 'sold', ref)).toBe(0);
  });

  it('computes margin and delist reminders', () => {
    expect(computeMargin(38, 74)).toBe(36);
    expect(computeMargin(null, 74)).toBeNull();

    const soldItem = makeItem({
      status: 'sold',
      sold_platform: 'marketplace',
      listed_on: [
        { platform: 'marketplace', listed_at: '2026-11-01' },
        { platform: 'etsy', listed_at: '2026-11-02', delisted_at: null },
        { platform: 'ebay', listed_at: '2026-11-02', delisted_at: '2026-11-10' },
      ],
    });
    const reminders = getActiveListingsNeedingDelist(soldItem);
    expect(reminders).toHaveLength(1);
    expect(reminders[0].platform).toBe('etsy');
  });
});

describe('period filtering, currency formatting, and CSV export', () => {
  it('filters items by month/quarter/year/all', () => {
    const ref = new Date(2026, 10, 14);
    const items = [
      makeItem({ id: '1', date_listed: '2026-11-01' }),
      makeItem({ id: '2', date_listed: '2026-10-01' }),
      makeItem({ id: '3', date_listed: '2025-11-01' }),
    ];

    expect(filterItemsByPeriod(items, 'month', ref)).toHaveLength(1);
    expect(filterItemsByPeriod(items, 'quarter', ref)).toHaveLength(2);
    expect(filterItemsByPeriod(items, 'year', ref)).toHaveLength(2);
    expect(filterItemsByPeriod(items, 'all', ref)).toHaveLength(3);
  });

  it('formats CAD currency and exports CSV with escaped quotes', () => {
    expect(formatMoney(1184, true)).toBe('+$1,184');
    expect(formatMoney(-46)).toBe('−$46');

    const csv = itemsToCsv([
      makeItem({
        item_number: 'VF-0142',
        title: 'Pyrex "Butterprint" Bowl',
        storage_location: 'Bin B3',
        purchase_price: 38,
        asking_price: 74,
      }),
    ]);
    expect(csv).toContain('Item Number,Title,Description,Aesthetic,Storage Location');
    expect(csv).toContain('"Pyrex ""Butterprint"" Bowl"');
    expect(csv).toContain('In Stock');
  });
});
