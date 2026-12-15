import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ItemDetailClient } from './ItemDetailClient';
import type { InventoryItem, ListedOnEntry } from '@/lib/types';

const WORKSPACE = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' } as const;

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

function render(listed_on: ListedOnEntry[]) {
  const item: InventoryItem = {
    id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Piece', description: '',
    date_listed: '2026-10-01', purchase_price: 5, asking_price: 40, status: 'unsold',
    storage_location: '', condition_notes: '', listed_on, assigned_aesthetic: 'Classic Vintage',
    created_at: '', updated_at: '', photos: [],
  };
  return renderToStaticMarkup(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} />);
}

function listingLinks(html: string) {
  return [...html.matchAll(/<a\b[^>]*>Open listing<\/a>/g)].map(([link]) => link);
}

describe('saved listing links', () => {
  it('renders external links for Marketplace and other saved platform URLs while retaining the editor', () => {
    const html = render([
      { platform: 'marketplace', url: 'https://www.facebook.com/marketplace/item/123/', listed_at: '2026-10-01' },
      { platform: 'ebay', url: 'http://example.com/item/2', delisted_at: '2026-10-02' },
    ]);
    const links = listingLinks(html);
    expect(links).toHaveLength(2);
    expect(links[0]).toContain('href="https://www.facebook.com/marketplace/item/123/"');
    expect(links[1]).toContain('href="http://example.com/item/2"');
    for (const link of links) {
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
    }
    expect(html).toContain('placeholder="Listing URL (optional)"');
    expect(html).toContain('value="https://www.facebook.com/marketplace/item/123/"');
  });

  it.each(['', '  ', 'javascript:alert(1)', 'data:text/html,hello', '/relative', 'https://'])('does not link invalid URL %j', (url) => {
    expect(listingLinks(render([{ platform: 'marketplace', url, listed_at: '2026-10-01' }]))).toHaveLength(0);
  });
});
