/**
 * Batch "select" stage state: many photos -> items.
 *
 * Model: `photos` (flat, insertion order), `groups` (ordered lists of photo ids; every photo is in
 * exactly one group, default one photo per group), `included` (the per-photo checkbox; unchecked
 * photos are dropped on Continue) and `selection` (photos tapped in "Group" mode, awaiting
 * "Combine into one item").
 */

export const MAX_BATCH_PHOTOS = 40;
export const MAX_PHOTOS_PER_ITEM = 8;

export interface BatchPhotoMeta {
  id: string;
  dhash: string | null;
}

export interface GroupingState {
  photos: BatchPhotoMeta[];
  groups: string[][];
  included: Record<string, boolean>;
  selection: string[];
}

export type GroupingAction =
  | { type: 'add'; photos: BatchPhotoMeta[] }
  | { type: 'toggleIncluded'; photoId: string }
  | { type: 'setAllIncluded'; value: boolean }
  | { type: 'toggleSelected'; photoId: string }
  | { type: 'clearSelection' }
  | { type: 'combine' }
  | { type: 'split'; groupIndex: number }
  | { type: 'removePhoto'; photoId: string }
  | { type: 'reset' };

export const initialGroupingState: GroupingState = {
  photos: [],
  groups: [],
  included: {},
  selection: [],
};

export function groupingReducer(state: GroupingState, action: GroupingAction): GroupingState {
  switch (action.type) {
    case 'add': {
      const known = new Set(state.photos.map((p) => p.id));
      const room = Math.max(0, MAX_BATCH_PHOTOS - state.photos.length);
      const fresh = action.photos.filter((p) => !known.has(p.id)).slice(0, room);
      if (fresh.length === 0) return state;
      const included = { ...state.included };
      for (const p of fresh) included[p.id] = true;
      return {
        ...state,
        photos: [...state.photos, ...fresh],
        groups: [...state.groups, ...fresh.map((p) => [p.id])],
        included,
      };
    }
    case 'toggleIncluded': {
      if (!(action.photoId in state.included)) return state;
      const next = !state.included[action.photoId];
      return {
        ...state,
        included: { ...state.included, [action.photoId]: next },
        selection: next ? state.selection : state.selection.filter((id) => id !== action.photoId),
      };
    }
    case 'setAllIncluded': {
      const included: Record<string, boolean> = {};
      for (const p of state.photos) included[p.id] = action.value;
      return { ...state, included, selection: action.value ? state.selection : [] };
    }
    case 'toggleSelected': {
      if (!state.included[action.photoId]) return state;
      const has = state.selection.includes(action.photoId);
      return {
        ...state,
        selection: has
          ? state.selection.filter((id) => id !== action.photoId)
          : [...state.selection, action.photoId],
      };
    }
    case 'clearSelection':
      return { ...state, selection: [] };
    case 'combine':
      return combineSelection(state);
    case 'split': {
      const group = state.groups[action.groupIndex];
      if (!group || group.length < 2) return state;
      const groups = [...state.groups];
      groups.splice(action.groupIndex, 1, ...group.map((id) => [id]));
      return { ...state, groups, selection: state.selection.filter((id) => !group.includes(id)) };
    }
    case 'removePhoto': {
      const photos = state.photos.filter((p) => p.id !== action.photoId);
      const groups = state.groups
        .map((g) => g.filter((id) => id !== action.photoId))
        .filter((g) => g.length > 0);
      const included = { ...state.included };
      delete included[action.photoId];
      return {
        photos,
        groups,
        included,
        selection: state.selection.filter((id) => id !== action.photoId),
      };
    }
    case 'reset':
      return initialGroupingState;
    default:
      return state;
  }
}

/**
 * Merge every group containing a selected photo into one group, placed where the first affected
 * group was. Requires 2+ selected photos. Refuses (no-op) if the result would exceed
 * MAX_PHOTOS_PER_ITEM included photos. Photo order inside the merged group follows the order of
 * the original groups, so the cover (first photo) is the first selected group's first photo.
 */
export function combineSelection(state: GroupingState): GroupingState {
  if (state.selection.length < 2) return state;
  const picked = new Set(state.selection);
  const touched = state.groups
    .map((g, idx) => ({ g, idx }))
    .filter(({ g }) => g.some((id) => picked.has(id)));
  if (touched.length === 0) return state;
  const merged = touched.flatMap(({ g }) => g);
  if (touched.length < 2 && merged.length === touched[0].g.length) {
    // Both selected photos already live in one group: nothing to do.
    return { ...state, selection: [] };
  }
  const includedCount = merged.filter((id) => state.included[id]).length;
  if (includedCount > MAX_PHOTOS_PER_ITEM) return state;
  const firstIdx = touched[0].idx;
  const touchedIdx = new Set(touched.map((t) => t.idx));
  const groups: string[][] = [];
  state.groups.forEach((g, idx) => {
    if (idx === firstIdx) groups.push(merged);
    else if (!touchedIdx.has(idx)) groups.push(g);
  });
  return { ...state, groups, selection: [] };
}

export function canCombine(state: GroupingState): boolean {
  if (state.selection.length < 2) return false;
  const next = combineSelection(state);
  return next !== state && next.groups.length !== state.groups.length;
}

export interface PlannedItem {
  /** Included photo ids, in display order; first is the cover. */
  photoIds: string[];
}

/** The items Continue will create: groups reduced to included photos, empty groups dropped. */
export function plannedItems(state: GroupingState): PlannedItem[] {
  return state.groups
    .map((g) => ({ photoIds: g.filter((id) => state.included[id]) }))
    .filter((it) => it.photoIds.length > 0);
}

export function includedPhotoCount(state: GroupingState): number {
  return state.photos.filter((p) => state.included[p.id]).length;
}

export function summaryText(state: GroupingState): string {
  const photos = includedPhotoCount(state);
  const items = plannedItems(state).length;
  return `${photos} ${photos === 1 ? 'photo' : 'photos'} → ${items} ${items === 1 ? 'item' : 'items'}`;
}
