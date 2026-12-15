import { describe, expect, it } from 'vitest';
import {
  batchProgress,
  cardTitle,
  checkedIds,
  deriveCardStatus,
  initialReviewState,
  isUnderPriceFloor,
  partitionForBulkAdd,
  reviewReducer,
  waitingText,
  type ReviewCard,
  type ReviewState,
} from './batch-review';
import type { ResearchResult } from './types';

const card = (id: string): ReviewCard => ({
  id,
  itemNumber: `DRAFT-${id}`,
  title: '',
  photoPaths: [`l/${id}/1.jpg`],
  hashes: [null],
});

function loaded(ids: string[]): ReviewState {
  return reviewReducer(initialReviewState, { type: 'load', cards: ids.map(card) });
}

const validResult = {
  description: 'Pyrex bowl',
  estimatedPrice: '$20 - $30',
  under_floor: false,
  ebayComps: [],
} as unknown as ResearchResult;

describe('deriveCardStatus', () => {
  it('maps job state to the four card states', () => {
    expect(deriveCardStatus(null)).toBe('queued');
    expect(deriveCardStatus({ status: 'queued', result: null })).toBe('queued');
    expect(deriveCardStatus({ status: 'running', result: null })).toBe('scanning');
    expect(deriveCardStatus({ status: 'failed', result: null })).toBe('failed');
    expect(deriveCardStatus({ status: 'done', result: null })).toBe('failed');
  });
});

describe('progress', () => {
  it('reports "N of M scanned"', () => {
    expect(batchProgress(['ready', 'ready', 'scanning', 'queued', 'queued']).label).toBe('2 of 5 scanned');
    const p = batchProgress(['ready', 'failed', 'queued']);
    expect(p.finished).toBe(2);
    expect(p.label).toBe('2 of 3 scanned (1 failed)');
    expect(batchProgress([]).total).toBe(0);
  });
});

describe('price floor + titles', () => {
  it('flags under $15 either by server flag or price text', () => {
    expect(isUnderPriceFloor({ ...validResult, estimatedPrice: '$8 - $12' })).toBe(true);
    expect(isUnderPriceFloor({ ...validResult, under_floor: true })).toBe(true);
    expect(isUnderPriceFloor(validResult)).toBe(false);
    expect(isUnderPriceFloor(null)).toBe(false);
  });

  it('title falls back from explicit to description to number', () => {
    const item = { title: '', item_number: 'DRAFT-1' };
    expect(cardTitle({ ...item, title: ' Bowl ' }, validResult)).toBe('Bowl');
    expect(cardTitle(item, validResult)).toBe('Pyrex bowl');
    expect(cardTitle(item, { description: 'UNKNOWN' })).toBe('DRAFT-1');
    expect(cardTitle(item, null)).toBe('DRAFT-1');
  });
});

describe('review reducer', () => {
  it('loads cards unchecked and preserves checks/open card across reloads', () => {
    let s = loaded(['a', 'b', 'c']);
    expect(checkedIds(s)).toEqual([]);
    s = reviewReducer(s, { type: 'toggleChecked', id: 'b' });
    s = reviewReducer(s, { type: 'open', id: 'c' });
    s = reviewReducer(s, { type: 'load', cards: ['a', 'b', 'c', 'd'].map(card) });
    expect(checkedIds(s)).toEqual(['b']);
    expect(s.openId).toBe('c');
    s = reviewReducer(s, { type: 'load', cards: ['a', 'b'].map(card) });
    expect(s.openId).toBeNull();
  });

  it('select all / none', () => {
    let s = loaded(['a', 'b']);
    s = reviewReducer(s, { type: 'setAllChecked', value: true });
    expect(checkedIds(s)).toEqual(['a', 'b']);
    s = reviewReducer(s, { type: 'setAllChecked', value: false });
    expect(checkedIds(s)).toEqual([]);
  });

  it('Next wraps around', () => {
    let s = loaded(['a', 'b', 'c']);
    s = reviewReducer(s, { type: 'open', id: 'b' });
    s = reviewReducer(s, { type: 'next' });
    expect(s.openId).toBe('c');
    s = reviewReducer(s, { type: 'next' });
    expect(s.openId).toBe('a');
  });

  it('removing the open card advances to the next remaining one, then closes when empty', () => {
    let s = loaded(['a', 'b', 'c']);
    s = reviewReducer(s, { type: 'open', id: 'b' });
    s = reviewReducer(s, { type: 'remove', ids: ['b'] });
    expect(s.order).toEqual(['a', 'c']);
    expect(s.openId).toBe('c');
    s = reviewReducer(s, { type: 'remove', ids: ['c'] });
    expect(s.openId).toBe('a');
    s = reviewReducer(s, { type: 'remove', ids: ['a'] });
    expect(s.openId).toBeNull();
    expect(s.order).toEqual([]);
  });

  it('bulk remove drops checks for removed cards', () => {
    let s = loaded(['a', 'b', 'c']);
    s = reviewReducer(s, { type: 'setAllChecked', value: true });
    s = reviewReducer(s, { type: 'remove', ids: ['a', 'c'] });
    expect(checkedIds(s)).toEqual(['b']);
    expect('a' in s.checked).toBe(false);
  });

  it('dismissals are per card and idempotent', () => {
    let s = loaded(['a']);
    s = reviewReducer(s, { type: 'dismiss', id: 'a', key: 'photo:x' });
    const again = reviewReducer(s, { type: 'dismiss', id: 'a', key: 'photo:x' });
    expect(again).toBe(s);
    expect(s.dismissed).toEqual({ a: ['photo:x'] });
  });
});

describe('bulk add partition', () => {
  it('only Ready cards are added; the rest are skipped, never auto-added', () => {
    const status = { a: 'ready', b: 'queued', c: 'failed', d: 'ready', e: 'scanning' } as const;
    const { addable, skipped } = partitionForBulkAdd(['a', 'b', 'c', 'd', 'e'], (id) => status[id as keyof typeof status]);
    expect(addable).toEqual(['a', 'd']);
    expect(skipped).toEqual(['b', 'c', 'e']);
  });
});

describe('waiting text', () => {
  it('pluralises', () => {
    expect(waitingText(1)).toBe('You have 1 item waiting for review');
    expect(waitingText(9)).toBe('You have 9 items waiting for review');
  });
});
