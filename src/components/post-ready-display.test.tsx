import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InventoryBoard } from './InventoryBoard';
import { ItemDetailClient } from './ItemDetailClient';
import { ListingsQueueClient } from './ListingsQueueClient';
import type { InventoryItem, ItemPhoto } from '@/lib/types';

const WORKSPACE = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' } as const;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(),
}));

const photo = (id: string, sort_order: number, extra: Partial<ItemPhoto> = {}): ItemPhoto => ({
  id, item_id: '1', ledger_id: 'ledger', storage_path: `${id}.jpg`, sort_order, is_cover: false,
  kind: 'original', background: null, created_at: '', signed_url: `https://cdn.example/${id}.jpg`, ...extra,
});
const postReady = (id: string, sort_order: number, source: string, extra: Partial<ItemPhoto> = {}) =>
  photo(id, sort_order, { kind: 'enhanced', source_photo_id: source, ...extra });

function item(photos: ItemPhoto[]): InventoryItem {
  return {
    id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Blue Vase', description: '',
    date_listed: '2026-10-01', purchase_price: 5, asking_price: 40, status: 'unsold',
    storage_location: '', condition_notes: '', listed_on: [], assigned_aesthetic: 'Classic Vintage',
    created_at: '', updated_at: '', photos,
  };
}
const srcs = (html: string) => [...html.matchAll(/<img\b[^>]*src="([^"]+)"/g)].map(m => m[1].replace('https://cdn.example/', ''));

const mixed = [photo('o1', 0), postReady('e1', 1, 'o1', { is_cover: true }), photo('o2', 2)];
const full = [photo('o1', 0), postReady('e1', 1, 'o1', { is_cover: true }), photo('o2', 2), postReady('e2', 3, 'o2')];
const undone = [photo('o1', 0, { is_cover: true }), photo('o2', 1)];
const staleCover = [photo('o1', 0, { is_cover: true }), postReady('e1', 1, 'o1')];

describe('item detail shows only the post-ready copy', () => {
  const render = (photos: ItemPhoto[]) => renderToStaticMarkup(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item(photos)} />);

  it('mixed item: main image is the post-ready cover; thumbnails omit replaced originals', () => {
    const shown = srcs(render(mixed));
    expect(shown[0]).toBe('e1.jpg');
    expect(shown).not.toContain('o1.jpg');
    expect(shown).toContain('o2.jpg');
  });

  it('fully processed: no original anywhere', () => {
    const shown = srcs(render(full));
    expect(shown.filter(s => s.startsWith('o'))).toEqual([]);
    expect(new Set(shown)).toEqual(new Set(['e1.jpg', 'e2.jpg']));
  });

  it('undo restores originals', () => {
    expect(new Set(srcs(render(undone)))).toEqual(new Set(['o1.jpg', 'o2.jpg']));
  });

  it('cover follows the post-ready copy', () => {
    const html = render(staleCover);
    expect(srcs(html)[0]).toBe('e1.jpg');
    expect(srcs(html)).not.toContain('o1.jpg');
    expect(html).not.toContain('Make cover'); // the shown copy already is the cover
  });
});

describe('inventory and listing cards use the post-ready cover', () => {
  it.each([
    ['mixed', mixed, 'e1.jpg'], ['fully processed', full, 'e1.jpg'],
    ['undo', undone, 'o1.jpg'], ['stale cover', staleCover, 'e1.jpg'],
  ])('%s', (_label, photos, cover) => {
    const board = srcs(renderToStaticMarkup(<InventoryBoard initialItems={[item(photos)]} isConfigured />));
    expect(board).toEqual([cover]);
    const queue = srcs(renderToStaticMarkup(<ListingsQueueClient items={[{ ...item(photos), analyzed_at: '2026-11-20T00:00:00Z' }]} />));
    expect(queue).toEqual([cover]);
  });
});
