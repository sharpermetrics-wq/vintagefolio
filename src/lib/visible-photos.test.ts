import { describe, expect, it } from 'vitest';
import { mergeVisibleOrder, replacedOriginalIds, visibleCover, visiblePhotos } from './visible-photos';

type P = { id: string; sort_order: number; is_cover: boolean; kind: 'original' | 'enhanced';
  background?: string | null; source_photo_id?: string | null; deleted_at?: string | null };
const o = (id: string, sort_order: number, is_cover = false): P => ({ id, sort_order, is_cover, kind: 'original', background: null });
const pr = (id: string, sort_order: number, source: string, is_cover = false, deleted_at: string | null = null): P =>
  ({ id, sort_order, is_cover, kind: 'enhanced', background: null, source_photo_id: source, deleted_at });
const ids = (ps: { id: string }[]) => ps.map(p => p.id);

describe('visiblePhotos', () => {
  it('mixed item: hides only originals that have a post-ready copy', () => {
    // post-ready of o1 inherited the cover (insert_post_ready_photo moves it)
    const photos = [o('o1', 0), pr('e1', 1, 'o1', true), o('o2', 2), o('o3', 3)];
    expect(ids(visiblePhotos(photos))).toEqual(['e1', 'o2', 'o3']);
    expect([...replacedOriginalIds(photos)]).toEqual(['o1']);
    expect(visibleCover(photos)?.id).toBe('e1');
  });

  it('fully processed item: shows only post-ready copies', () => {
    const photos = [o('o1', 0), pr('e1', 1, 'o1', true), o('o2', 2), pr('e2', 3, 'o2')];
    expect(ids(visiblePhotos(photos))).toEqual(['e1', 'e2']);
    expect(visiblePhotos(photos).every(p => p.kind === 'enhanced')).toBe(true);
  });

  it('undo restores originals into view (children soft-deleted, cover back on original)', () => {
    const afterUndo = [o('o1', 0, true), pr('e1', 1, 'o1', false, '2026-11-24T10:00:00Z'), o('o2', 2), pr('e2', 3, 'o2', false, '2026-11-24T10:00:00Z')];
    expect(ids(visiblePhotos(afterUndo))).toEqual(['o1', 'o2']);
    expect(visibleCover(afterUndo)?.id).toBe('o1');
  });

  it('cover follows the post-ready copy when the flag is still on a hidden original', () => {
    const photos = [o('o1', 0), o('o2', 1, true), pr('e2', 2, 'o2')];
    const shown = visiblePhotos(photos);
    expect(ids(shown)).toEqual(['o1', 'e2']);
    expect(shown.find(p => p.is_cover)?.id).toBe('e2');
    expect(visibleCover(photos)?.id).toBe('e2');
    expect(photos[2].is_cover).toBe(false); // input untouched
  });

  it('keeps backdrop variants and deleted-source orphans visible, drops deleted rows', () => {
    const photos = [o('o1', 0, true), { ...pr('l1', 1, 'o1'), background: 'linen' }, pr('e9', 2, 'gone'), { ...o('o4', 3), deleted_at: 'x' }];
    expect(ids(visiblePhotos(photos))).toEqual(['o1', 'l1', 'e9']);
    expect(visiblePhotos(null)).toEqual([]);
    expect(visibleCover([])).toBeUndefined();
  });
});

describe('mergeVisibleOrder', () => {
  it('reorders visible photos and keeps each hidden original before its copy', () => {
    const all = [o('o1', 0), pr('e1', 1, 'o1', true), o('o2', 2)];
    const merged = mergeVisibleOrder(all, [all[2], all[1]]); // move o2 left of e1
    expect(merged.map(p => [p.id, p.sort_order])).toEqual([['o2', 0], ['o1', 1], ['e1', 2]]);
    expect(ids(visiblePhotos(merged))).toEqual(['o2', 'e1']);
  });

  it('never persists a display-only cover rehome', () => {
    const all = [o('o1', 0, true), pr('e1', 1, 'o1')];
    const merged = mergeVisibleOrder(all, visiblePhotos(all));
    expect(merged.find(p => p.id === 'e1')?.is_cover).toBe(false);
    expect(merged.find(p => p.id === 'o1')?.is_cover).toBe(true);
  });
});
