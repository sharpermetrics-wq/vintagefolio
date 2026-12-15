import { describe, expect, it } from 'vitest';
import {
  buildCopyAllText,
  capEtsyTags,
  filterListingsQueue,
  getTitleCountStatus,
} from './listings';
import type { InventoryItem } from './types';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'item-1',
    ledger_id: '00000000-0000-0000-0000-000000000001',
    item_number: 'VF-001',
    title: 'Vintage Bowl',
    description: 'Pyrex bowl',
    date_listed: '2026-10-01',
    purchase_price: 10,
    asking_price: 45,
    status: 'unsold',
    storage_location: 'A1',
    condition_notes: '',
    listed_on: [],
    analysis_estimated_price: '$40 - $60',
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-01T10:00:00Z',
    ...overrides,
  };
}

describe('getTitleCountStatus', () => {
  it('checks platform limits (Marketplace 100, eBay 80, Etsy 140)', () => {
    expect(getTitleCountStatus('a'.repeat(100), 'marketplace')).toEqual({
      length: 100,
      limit: 100,
      over: false,
    });
    expect(getTitleCountStatus('a'.repeat(101), 'marketplace')).toEqual({
      length: 101,
      limit: 100,
      over: true,
    });

    expect(getTitleCountStatus('a'.repeat(80), 'ebay')).toEqual({
      length: 80,
      limit: 80,
      over: false,
    });
    expect(getTitleCountStatus('a'.repeat(81), 'ebay')).toEqual({
      length: 81,
      limit: 80,
      over: true,
    });

    expect(getTitleCountStatus('a'.repeat(140), 'etsy')).toEqual({
      length: 140,
      limit: 140,
      over: false,
    });
    expect(getTitleCountStatus('a'.repeat(141), 'etsy')).toEqual({
      length: 141,
      limit: 140,
      over: true,
    });
  });
});

describe('capEtsyTags', () => {
  it('caps at 13 unique tags, stripping # and trimming whitespace', () => {
    const raw = [
      ' #pyrex ',
      'Pyrex',
      'vintage bowl',
      't3',
      't4',
      't5',
      't6',
      't7',
      't8',
      't9',
      't10',
      't11',
      't12',
      't13',
      't14',
      't15',
    ];
    const capped = capEtsyTags(raw);
    expect(capped).toHaveLength(13);
    expect(capped[0]).toBe('pyrex');
    expect(capped).not.toContain('t14');
  });
});

describe('filterListingsQueue', () => {
  it('includes only unsold, non-deleted, non-staged, researched, unlisted items, sorted oldest first', () => {
    const items: InventoryItem[] = [
      makeItem({ id: 'newer', item_number: 'VF-002', date_listed: '2026-10-10' }),
      makeItem({ id: 'older', item_number: 'VF-001', date_listed: '2026-10-02' }),
      makeItem({ id: 'sold', status: 'sold', date_listed: '2026-09-01' }),
      makeItem({ id: 'deleted', deleted_at: '2026-10-05T00:00:00Z' }),
      makeItem({ id: 'staged', staged: true }),
      makeItem({
        id: 'unresearched',
        analysis_estimated_price: null,
        analysis_rating: null,
        analyzed_at: null,
      }),
      makeItem({
        id: 'already-listed',
        listed_on: [{ platform: 'ebay', listed_at: '2026-10-03' }],
      }),
      makeItem({
        id: 'delisted-everywhere',
        item_number: 'VF-003',
        date_listed: '2026-10-05',
        listed_on: [
          {
            platform: 'marketplace',
            listed_at: '2026-10-05',
            delisted_at: '2026-10-06',
          },
        ],
      }),
    ];

    const queue = filterListingsQueue(items);
    expect(queue.map((i) => i.id)).toEqual(['older', 'delisted-everywhere', 'newer']);
  });
});

describe('buildCopyAllText', () => {
  it('includes tags for etsy and omits them for marketplace', () => {
    const etsyText = buildCopyAllText('etsy', {
      title: 'Pyrex Bowl',
      body: 'Great condition.',
      tags: ['pyrex', 'vintage'],
      fields: [],
    });
    expect(etsyText).toContain('Tags: pyrex, vintage');

    const fbText = buildCopyAllText('marketplace', {
      title: 'Pyrex Bowl',
      body: 'Great condition.',
      fields: [],
    });
    expect(fbText).toBe('Pyrex Bowl\n\nGreat condition.');
  });
});
