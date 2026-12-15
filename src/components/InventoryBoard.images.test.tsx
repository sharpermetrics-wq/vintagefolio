import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InventoryBoard } from './InventoryBoard';
import type { InventoryItem } from '@/lib/types';

// Render the real filtering/grouping path with controlled initial filter state.
const filters = vi.hoisted(() => ({ query: '', status: 'unsold' }));
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState: (initial: unknown) => {
      if (initial === '') return react.useState(filters.query);
      if (initial === 'unsold') return react.useState(filters.status);
      return react.useState(initial);
    },
  };
});
afterEach(() => { filters.query = ''; filters.status = 'unsold'; });

function item(n: number, aesthetic: string, status: 'unsold' | 'sold' = 'unsold'): InventoryItem {
  return {
    id: String(n), ledger_id: 'ledger', item_number: `VF-${n}`, title: `Piece ${n}`,
    description: '', date_listed: '2026-10-01', purchase_price: 5, asking_price: 40,
    status, storage_location: '', condition_notes: '', listed_on: [],
    assigned_aesthetic: aesthetic, created_at: '', updated_at: '',
    photos: [{ id: `photo-${n}`, item_id: String(n), ledger_id: 'ledger',
      storage_path: `photo-${n}`, sort_order: 0, is_cover: true, kind: 'original',
      created_at: '', signed_url: `https://example.com/photo-${n}.jpg` }],
  };
}

function images(items: InventoryItem[]) {
  const html = renderToStaticMarkup(<InventoryBoard initialItems={items} isConfigured />);
  return [...html.matchAll(/<img\b[^>]*>/g)].map(([tag]) => tag);
}

describe('inventory cover loading', () => {
  it('eager-loads only the first five displayed cards across aesthetic groups', () => {
    const items = [
      ...Array.from({ length: 3 }, (_, i) => item(i, 'Dark Academia')),
      ...Array.from({ length: 6 }, (_, i) => item(i + 3, 'Mid-Century Modern')),
    ];
    const tags = images(items);
    expect(tags).toHaveLength(9);
    expect(tags.map((tag) => tag.match(/loading="([^"]+)"/)?.[1])).toEqual([
      'eager', 'eager', 'eager', 'eager', 'eager', 'lazy', 'lazy', 'lazy', 'lazy',
    ]);
  });

  it('recalculates the eager budget after status and search filters', () => {
    filters.status = 'sold';
    filters.query = 'Piece';
    const tags = images([
      ...Array.from({ length: 8 }, (_, i) => item(i, 'Dark Academia')),
      ...Array.from({ length: 7 }, (_, i) => item(i + 8, 'Mid-Century Modern', 'sold')),
    ]);
    expect(tags).toHaveLength(7);
    expect(tags.map((tag) => tag.match(/loading="([^"]+)"/)?.[1])).toEqual([
      'eager', 'eager', 'eager', 'eager', 'eager', 'lazy', 'lazy',
    ]);
    expect(tags.some((tag) => tag.includes('photo-8.jpg'))).toBe(true);
    expect(tags.every((tag) => !tag.includes('photo-0.jpg'))).toBe(true);
    filters.query = 'Piece 14';
    expect(images([
      item(0, 'Dark Academia'), item(14, 'Mid-Century Modern', 'sold'),
    ])[0]).toContain('loading="eager"');
  });

  it('keeps original URLs and reserves the existing cover aspect ratio', () => {
    const [tag] = images([item(1, 'Dark Academia')]);
    expect(tag).toContain('src="https://example.com/photo-1.jpg"');
    expect(tag).toContain('decoding="async"');
    expect(tag).toContain('width="400"');
    expect(tag).toContain('height="500"');
  });
});
