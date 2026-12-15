import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LedgerClient } from './LedgerClient';
import type { InventoryItem } from '@/lib/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const today = new Date().toISOString().slice(0, 10);
const item = (overrides: Partial<InventoryItem>): InventoryItem => ({
  id: '1', ledger_id: 'ledger', item_number: 'VF-001', title: 'Brass lamp', description: '',
  date_listed: today, purchase_price: null, asking_price: 100, status: 'sold',
  storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '',
  sold_date: today, sold_price: 70, photos: [],
  ...overrides,
} as InventoryItem);

describe('Ledger costs', () => {
  it('renders a missing purchase price as — (never $0) and warns about overstated profit', () => {
    const html = renderToStaticMarkup(<LedgerClient items={[item({})]} currency="CAD" />);
    expect(html).toContain('missing-cost-note');
    expect(html).toContain('no');
    expect(html).toContain('purchase cost recorded');
    // The cost and profit cells show an em dash, never a phantom $0.
    expect(html).toContain('tabular-nums text-ink">—</span>');
    expect(html).toContain('font-normal">—</span>');
    expect(html).toContain('All figures CAD');
  });

  it('shows the real cost and no note when every sold item has a cost', () => {
    const html = renderToStaticMarkup(<LedgerClient items={[item({ purchase_price: 12 })]} />);
    expect(html).not.toContain('missing-cost-note');
    expect(html).toContain('$12');
    expect(html).toContain('+$58');
  });

  it('keeps JSON export out of the ledger header (it lives in Settings)', () => {
    const html = renderToStaticMarkup(<LedgerClient items={[]} />);
    expect(html).toContain('CSV');
    expect(html).not.toContain('JSON');
  });
});
