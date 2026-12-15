import { describe, expect, it } from 'vitest';
import {
  buildTextProbe,
  findCardDuplicates,
  groupPhotoMatches,
  loadDismissed,
  matchHeadline,
  mergeMatches,
  saveDismissed,
  textRowsToMatches,
  visibleMatches,
  type PhotoRpcRow,
  type TextRpcRow,
} from './dupes';
import type { ResearchResult } from './types';

const prow = (over: Partial<PhotoRpcRow>): PhotoRpcRow => ({
  probe_hash: '0000000000000000',
  photo_id: 'ph1',
  item_id: 'i1',
  item_number: 'VF-001',
  title: 'Bowl',
  status: 'unsold',
  thumb_path: 'l/i1/c.jpg',
  distance: 3,
  ...over,
});

describe('photo matches', () => {
  it('keeps the closest photo per item and sorts closest first', () => {
    const grouped = groupPhotoMatches([
      prow({ photo_id: 'a', distance: 7 }),
      prow({ photo_id: 'b', distance: 2 }),
      prow({ item_id: 'i2', item_number: 'VF-002', distance: 1, status: 'sold' }),
    ]);
    const list = grouped.get('0000000000000000')!;
    expect(list.map((m) => [m.itemNumber, m.distance])).toEqual([
      ['VF-002', 1],
      ['VF-001', 2],
    ]);
    expect(list[0].status).toBe('sold');
    expect(matchHeadline(list[0])).toBe('Looks like VF-002 (sold)');
    expect(matchHeadline(list[1])).toBe('Looks like VF-001');
  });

  it('merges per-photo lists into one deduped list', () => {
    const g = groupPhotoMatches([
      prow({ probe_hash: 'a'.repeat(16), distance: 6 }),
      prow({ probe_hash: 'b'.repeat(16), distance: 2 }),
    ]);
    const merged = mergeMatches([...g.values()]);
    expect(merged).toHaveLength(1);
    expect(merged[0].distance).toBe(2);
  });
});

describe('text matches', () => {
  const trow = (over: Partial<TextRpcRow>): TextRpcRow => ({
    item_id: 'i1',
    item_number: 'VF-010',
    title: 'Pyrex Bowl',
    status: 'unsold',
    thumb_path: null,
    score: 0.6,
    ...over,
  });

  it('applies the 0.45 floor, orders by score and caps at 3', () => {
    const out = textRowsToMatches([
      trow({ item_id: 'a', score: 0.44 }),
      trow({ item_id: 'b', score: 0.5 }),
      trow({ item_id: 'c', score: 0.9 }),
      trow({ item_id: 'd', score: 0.45 }),
      trow({ item_id: 'e', score: 0.7 }),
    ]);
    expect(out.map((m) => m.itemId)).toEqual(['c', 'e', 'b']);
    expect(matchHeadline({ ...out[0], status: 'sold' })).toBe('Possible duplicate: VF-010 (sold)');
  });

  it('builds a probe from the scan and drops "unknown" makers', () => {
    const base = { description: 'Pyrex mixing bowl', assigned_aesthetic: 'Classic Vintage' } as ResearchResult;
    expect(buildTextProbe({ ...base, investigationNotes: { makerMark: 'Pyrex' } } as ResearchResult, '')).toEqual({
      title: 'Pyrex mixing bowl',
      maker: 'Pyrex',
      category: 'Classic Vintage',
    });
    expect(buildTextProbe({ ...base, investigationNotes: { makerMark: 'Unknown' } } as ResearchResult, 'My title')?.maker).toBeNull();
    expect(buildTextProbe({ ...base, description: 'UNKNOWN' } as ResearchResult, '')).toBeNull();
  });
});

describe('dismissals', () => {
  it('hides dismissed keys only', () => {
    const list = textRowsToMatches([
      { item_id: 'a', item_number: 'VF-1', title: 't', status: 'unsold', thumb_path: null, score: 0.8 },
      { item_id: 'b', item_number: 'VF-2', title: 't', status: 'unsold', thumb_path: null, score: 0.7 },
    ]);
    expect(visibleMatches(list, ['text:a']).map((m) => m.itemId)).toEqual(['b']);
  });

  it('round-trips through storage and tolerates garbage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    saveDismissed(storage, { a: ['text:x'] });
    expect(loadDismissed(storage)).toEqual({ a: ['text:x'] });
    store.set('tr-dupe-dismissed-v1', '{not json');
    expect(loadDismissed(storage)).toEqual({});
    expect(loadDismissed(undefined)).toEqual({});
  });
});

describe('within-batch duplicates', () => {
  it('is symmetric, uses the closest photo pair, and ignores missing hashes', () => {
    const out = findCardDuplicates([
      { id: 'a', hashes: ['0000000000000000', 'ffffffffffffffff'] },
      { id: 'b', hashes: ['00000000000003ff'] },
      { id: 'c', hashes: [null] },
      { id: 'd', hashes: ['0f0f0f0f0f0f0f0f'] },
    ]);
    expect(out.a).toEqual([{ otherId: 'b', distance: 10 }]);
    expect(out.b).toEqual([{ otherId: 'a', distance: 10 }]);
    expect(out.c).toBeUndefined();
    expect(out.d).toBeUndefined();
  });
});
