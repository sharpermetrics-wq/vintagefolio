import { describe, expect, it } from 'vitest';
import {
  MAX_BATCH_PHOTOS,
  MAX_PHOTOS_PER_ITEM,
  canCombine,
  groupingReducer,
  includedPhotoCount,
  initialGroupingState,
  plannedItems,
  summaryText,
  type GroupingState,
} from './batch-grouping';

const photos = (n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, dhash: null }));

function withPhotos(n: number): GroupingState {
  return groupingReducer(initialGroupingState, { type: 'add', photos: photos(n) });
}

describe('batch grouping', () => {
  it('defaults to one photo = one item, all checked', () => {
    const s = withPhotos(3);
    expect(s.groups).toEqual([['p1'], ['p2'], ['p3']]);
    expect(plannedItems(s)).toHaveLength(3);
    expect(summaryText(s)).toBe('3 photos → 3 items');
  });

  it('ignores duplicate ids and caps at MAX_BATCH_PHOTOS', () => {
    let s = withPhotos(2);
    s = groupingReducer(s, { type: 'add', photos: photos(2) });
    expect(s.photos).toHaveLength(2);
    s = groupingReducer(s, { type: 'add', photos: photos(100, 10) });
    expect(s.photos).toHaveLength(MAX_BATCH_PHOTOS);
  });

  it('combines 2+ selected photos into one item and splits them back', () => {
    let s = withPhotos(4);
    s = groupingReducer(s, { type: 'toggleSelected', photoId: 'p2' });
    expect(canCombine(s)).toBe(false);
    s = groupingReducer(s, { type: 'toggleSelected', photoId: 'p4' });
    expect(canCombine(s)).toBe(true);
    s = groupingReducer(s, { type: 'combine' });
    expect(s.groups).toEqual([['p1'], ['p2', 'p4'], ['p3']]);
    expect(s.selection).toEqual([]);
    expect(summaryText(s)).toBe('4 photos → 3 items');
    s = groupingReducer(s, { type: 'split', groupIndex: 1 });
    expect(s.groups).toEqual([['p1'], ['p2'], ['p4'], ['p3']]);
    expect(summaryText(s)).toBe('4 photos → 4 items');
  });

  it('merging into an existing group keeps all its photos together', () => {
    let s = withPhotos(4);
    for (const id of ['p1', 'p2']) s = groupingReducer(s, { type: 'toggleSelected', photoId: id });
    s = groupingReducer(s, { type: 'combine' });
    for (const id of ['p2', 'p3']) s = groupingReducer(s, { type: 'toggleSelected', photoId: id });
    s = groupingReducer(s, { type: 'combine' });
    expect(s.groups).toEqual([['p1', 'p2', 'p3'], ['p4']]);
  });

  it('combine is a no-op for two photos already in one group', () => {
    let s = withPhotos(3);
    for (const id of ['p1', 'p2']) s = groupingReducer(s, { type: 'toggleSelected', photoId: id });
    s = groupingReducer(s, { type: 'combine' });
    for (const id of ['p1', 'p2']) s = groupingReducer(s, { type: 'toggleSelected', photoId: id });
    expect(canCombine(s)).toBe(false);
  });

  it('refuses to build an item with more than MAX_PHOTOS_PER_ITEM photos', () => {
    let s = withPhotos(MAX_PHOTOS_PER_ITEM + 1);
    for (const p of s.photos) s = groupingReducer(s, { type: 'toggleSelected', photoId: p.id });
    expect(canCombine(s)).toBe(false);
    expect(groupingReducer(s, { type: 'combine' }).groups).toHaveLength(MAX_PHOTOS_PER_ITEM + 1);
  });

  it('unchecked photos are dropped from the plan; a group with none checked disappears', () => {
    let s = withPhotos(4);
    for (const id of ['p1', 'p2']) s = groupingReducer(s, { type: 'toggleSelected', photoId: id });
    s = groupingReducer(s, { type: 'combine' });
    s = groupingReducer(s, { type: 'toggleIncluded', photoId: 'p2' });
    s = groupingReducer(s, { type: 'toggleIncluded', photoId: 'p3' });
    expect(plannedItems(s)).toEqual([{ photoIds: ['p1'] }, { photoIds: ['p4'] }]);
    expect(includedPhotoCount(s)).toBe(2);
    expect(summaryText(s)).toBe('2 photos → 2 items');
    s = groupingReducer(s, { type: 'toggleIncluded', photoId: 'p1' });
    expect(plannedItems(s)).toEqual([{ photoIds: ['p4'] }]);
    expect(summaryText(groupingReducer(s, { type: 'setAllIncluded', value: false }))).toBe('0 photos → 0 items');
  });

  it('unchecking removes a photo from the pending selection and only included photos can be selected', () => {
    let s = withPhotos(2);
    s = groupingReducer(s, { type: 'toggleSelected', photoId: 'p1' });
    s = groupingReducer(s, { type: 'toggleIncluded', photoId: 'p1' });
    expect(s.selection).toEqual([]);
    s = groupingReducer(s, { type: 'toggleSelected', photoId: 'p1' });
    expect(s.selection).toEqual([]);
  });

  it('removePhoto prunes groups, checkbox state and selection', () => {
    let s = withPhotos(3);
    for (const id of ['p1', 'p2']) s = groupingReducer(s, { type: 'toggleSelected', photoId: id });
    s = groupingReducer(s, { type: 'combine' });
    s = groupingReducer(s, { type: 'removePhoto', photoId: 'p1' });
    expect(s.groups).toEqual([['p2'], ['p3']]);
    expect('p1' in s.included).toBe(false);
  });

  it('singular wording', () => {
    expect(summaryText(withPhotos(1))).toBe('1 photo → 1 item');
  });
});
