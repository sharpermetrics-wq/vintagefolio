import { describe, expect, it } from 'vitest';
import {
  computeNextNonDraftItemNumber,
  DRAFT_ITEM_NUMBER_PREFIX,
  filterNonDraftItems,
  isDraftItem,
  makeDraftItemNumber,
} from './drafts';

describe('drafts helpers', () => {
  it('generates non-colliding draft placeholder numbers that do not match VF-###', () => {
    const a = makeDraftItemNumber();
    const b = makeDraftItemNumber();
    expect(a.startsWith(DRAFT_ITEM_NUMBER_PREFIX)).toBe(true);
    expect(b.startsWith(DRAFT_ITEM_NUMBER_PREFIX)).toBe(true);
    expect(a).not.toBe(b);
    expect(/^VF-\d+$/i.test(a)).toBe(false);
  });

  it('filters out draft and soft-deleted items', () => {
    const items = [
      { id: '1', item_number: 'VF-001', is_draft: false, deleted_at: null },
      { id: '2', item_number: 'DRAFT-ABCD1234', is_draft: true, deleted_at: null },
      { id: '3', item_number: 'VF-002', is_draft: false, deleted_at: '2026-11-14T00:00:00Z' },
      { id: '4', item_number: 'VF-003' },
    ];
    expect(isDraftItem(items[1])).toBe(true);
    expect(isDraftItem(items[0])).toBe(false);
    expect(filterNonDraftItems(items).map((i) => i.id)).toEqual(['1', '4']);
  });

  it('computes next VF-### number ignoring drafts and deleted items', () => {
    const items = [
      { item_number: 'VF-041', is_draft: false, deleted_at: null },
      { item_number: 'VF-999', is_draft: true, deleted_at: null },
      { item_number: 'DRAFT-12345678', is_draft: true, deleted_at: null },
      { item_number: 'VF-500', is_draft: false, deleted_at: '2026-11-14T00:00:00Z' },
    ];
    expect(computeNextNonDraftItemNumber(items)).toBe('VF-042');
  });
});
