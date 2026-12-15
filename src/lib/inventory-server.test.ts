import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchInventoryItems } from './inventory-server';
import { filterListingsQueue, hasItemResearch } from './listings';
import type { InventoryItem } from './types';

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  isSupabaseConfigured: () => true,
  createClient: async () => ({ from }),
}));

const item: InventoryItem & { sold_comps: object } = {
  id: 'one', ledger_id: 'ledger', item_number: 'VF-1', title: 'Chair', description: '',
  date_listed: '2026-01-01', purchase_price: 5, asking_price: 100, status: 'unsold',
  storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '',
  analysis_background: 'Maker research', analysis_profit_potential: 'Long write-up',
  analysis_recommended_platform: 'Long recommendation', sold_comps: {}, content_hash: 'hash',
  listing_drafts: null,
};
const select = vi.fn();
const range = vi.fn();
const or = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  from.mockImplementation((table: string) => ({
    select: (columns: string) => {
      select(table, columns);
      const data = table !== 'items' ? [] : [columns === '*' ? item :
        Object.fromEntries(columns.split(',').map((column) => [column, item[column as keyof typeof item]]))];
      const query = Object.assign(Promise.resolve({ data }), {
        eq: () => query, is: () => query, order: () => query, in: () => query,
        overrideTypes: () => query,
        or: (filter: string) => { or(filter); return query; },
        range: (first: number, last: number) => { range(first, last); return query; },
      });
      return query;
    },
  }));
});

describe('inventory list projection', () => {
  it('omits heavy detail fields but preserves queue eligibility for background-only research', async () => {
    const items = await fetchInventoryItems('ledger');
    expect(items).toHaveLength(1);
    for (const column of ['analysis_profit_potential', 'analysis_recommended_platform', 'sold_comps', 'content_hash', 'listing_drafts']) {
      expect(items[0]).not.toHaveProperty(column);
    }
    expect(hasItemResearch(items[0])).toBe(hasItemResearch(item));
    expect(filterListingsQueue(items).map(({ id }) => id)).toEqual(['one']);
  });

  it('uses the slim projection for the Sold Vault without changing its filter and pagination', async () => {
    await fetchInventoryItems('ledger', { soldVault: true });
    expect(select.mock.calls[0][0]).toBe('items');
    expect(select.mock.calls[0][1]).not.toBe('*');
    expect(or).toHaveBeenCalledWith('status.eq.sold,and(sold_date.not.is.null,sold_price.not.is.null)');
    expect(range).toHaveBeenCalledWith(0, 499);
  });

  it('keeps full records available for backups', async () => {
    const items = await fetchInventoryItems('ledger', { full: true });
    expect(select).toHaveBeenCalledWith('items', '*');
    expect(items[0]).toMatchObject(item);
  });
});
