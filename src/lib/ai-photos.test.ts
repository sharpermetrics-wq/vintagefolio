import { describe, expect, it } from 'vitest';
import { AI_PHOTO_LIMIT, photosForAI, type AiPhoto } from './ai-photos';

const photo = (over: Partial<AiPhoto> & { id: string }): AiPhoto => ({
  storage_path: `${over.id}.jpg`,
  sort_order: 0,
  is_cover: false,
  kind: 'original',
  background: null,
  source_photo_id: null,
  deleted_at: null,
  ...over,
});

const original = photo({ id: 'o1', is_cover: true });
const copy = photo({ id: 'e1', kind: 'enhanced', source_photo_id: 'o1', sort_order: 1 });

describe('photosForAI', () => {
  it('shows the post-ready copy and hides the original it replaced', () => {
    const shown = photosForAI([original, copy]);
    expect(shown.map(p => p.id)).toEqual(['e1']);
    expect(shown[0].is_cover).toBe(true); // cover follows the copy
  });

  it('falls back to the original when the copy was undone', () => {
    const undone = { ...copy, deleted_at: '2026-11-24T00:00:00Z' };
    expect(photosForAI([original, undone]).map(p => p.id)).toEqual(['o1']);
  });

  it('keeps post-ready copies made with an AI background (not a replacement)', () => {
    const styled = photo({ id: 'e2', kind: 'enhanced', background: 'studio' });
    expect(photosForAI([original, styled]).map(p => p.id)).toEqual(['o1', 'e2']);
  });

  it('caps the set the model receives and tolerates null rows', () => {
    const many = Array.from({ length: 6 }, (_, i) => photo({ id: `p${i}`, sort_order: i }));
    expect(photosForAI(many)).toHaveLength(AI_PHOTO_LIMIT);
    expect(photosForAI(null)).toEqual([]);
    expect(photosForAI([])).toEqual([]);
  });
});
