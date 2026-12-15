import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InventoryBoard } from './InventoryBoard';
import type { InventoryItem } from '@/lib/types';

const item = (overrides: Partial<InventoryItem>): InventoryItem => ({
  id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Sold chair', description: '',
  date_listed: '2026-01-01', purchase_price: 5, asking_price: 100, status: 'sold',
  storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '',
  sold_date: '2026-01-03', sold_price: 70,
  photos: [{ id: 'p', item_id: '1', ledger_id: 'ledger', storage_path: 'p', sort_order: 0, is_cover: true, kind: 'original', created_at: '', signed_url: 'https://example.com/p.jpg' }],
  ...overrides,
} as InventoryItem);

describe('Sold Vault board', () => {
  it('starts in a sold-only view with sorting, detail links, images and actual sale data', () => {
    const html = renderToStaticMarkup(<InventoryBoard initialItems={[item({}), item({ id: '2', title: 'Unsold table', status: 'unsold', sold_date: null, sold_price: null })]} isConfigured mode="sold-vault" />);
    expect(html).toContain('Sold Vault');
    expect(html).toContain('Sold chair');
    expect(html).not.toContain('Unsold table');
    expect(html).toContain('/item/1');
    expect(html).toContain('https://example.com/p.jpg');
    expect(html).toContain('2026-01-03');
    expect(html).toContain('2d to sell');
    expect(html).toContain('Fastest selling');
    expect(html).toContain('Highest sold price');
    expect(html).not.toContain('Status filter');
  });
});
