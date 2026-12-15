/**
 * Which item photos the app shows. After "Make post-ready", only the post-ready
 * copy is shown: a live original that has a live post-ready child (kind 'enhanced',
 * background null, source_photo_id -> original) is hidden from every display
 * surface. Originals stay in the DB/storage untouched; Undo soft-deletes the
 * child, so the original shows again. The photo worker's photos.py mirrors
 * this rule for the photos it uploads to Facebook.
 */
export interface PhotoLike {
  id: string;
  is_cover: boolean;
  kind?: string | null;
  background?: string | null;
  source_photo_id?: string | null;
  deleted_at?: string | null;
}

export function isPostReadyCopy(photo: PhotoLike): boolean {
  return photo.kind === 'enhanced' && photo.background == null && Boolean(photo.source_photo_id);
}

/** IDs of live originals replaced by a live post-ready copy. */
export function replacedOriginalIds(photos: readonly PhotoLike[]): Set<string> {
  const live = new Set(photos.filter(p => !p.deleted_at).map(p => p.id));
  const ids = new Set<string>();
  for (const p of photos) {
    if (!p.deleted_at && isPostReadyCopy(p) && live.has(p.source_photo_id!)) ids.add(p.source_photo_id!);
  }
  return ids;
}

/**
 * Photos to display, in input order. If the cover flag sits on a hidden original,
 * the cover follows its post-ready copy (returned as a copy with is_cover true).
 */
export function visiblePhotos<T extends PhotoLike>(photos: readonly T[] | null | undefined): T[] {
  const list = photos ?? [];
  const hidden = replacedOriginalIds(list);
  const shown = list.filter(p => !p.deleted_at && !(p.kind !== 'enhanced' && hidden.has(p.id)));
  if (shown.some(p => p.is_cover)) return shown;
  const hiddenCover = list.find(p => p.is_cover && hidden.has(p.id));
  if (!hiddenCover) return shown;
  return shown.map(p => (isPostReadyCopy(p) && p.source_photo_id === hiddenCover.id ? { ...p, is_cover: true } : p));
}

/** The displayed cover: flagged visible photo, else the first visible photo. */
export function visibleCover<T extends PhotoLike>(photos: readonly T[] | null | undefined): T | undefined {
  const shown = visiblePhotos(photos);
  return shown.find(p => p.is_cover) ?? shown[0];
}

/**
 * Full gallery in a new display order: `orderedVisible` is the reordered visible
 * list; each hidden original is kept directly before its post-ready copy so Undo
 * restores it in place. sort_order is reindexed 0..n-1.
 */
export function mergeVisibleOrder<T extends PhotoLike & { sort_order: number }>(
  all: readonly T[], orderedVisible: readonly T[],
): T[] {
  const hidden = replacedOriginalIds(all);
  const byId = new Map(all.map(p => [p.id, p]));
  const out: T[] = [];
  const placed = new Set<string>();
  for (const v of orderedVisible) {
    const src = v.source_photo_id;
    if (isPostReadyCopy(v) && src && hidden.has(src) && !placed.has(src)) {
      out.push(byId.get(src)!);
      placed.add(src);
    }
    out.push(byId.get(v.id) ?? v); // real row: a display-only cover rehome is not persisted
    placed.add(v.id);
  }
  for (const p of all) if (!placed.has(p.id)) out.push(p); // deleted/unmatched rows keep their place at the end
  return out.map((p, i) => ({ ...p, sort_order: i }));
}
