import { isUnderFloor } from './research';
import { isResearchResult, type InventoryItem, type ResearchJob, type ResearchResult } from './types';

export type CardStatus = 'queued' | 'scanning' | 'ready' | 'failed';

/** Map the latest research job for a draft onto the four review-card states. */
export function deriveCardStatus(job: Pick<ResearchJob, 'status' | 'result'> | null | undefined): CardStatus {
  if (!job) return 'queued';
  switch (job.status) {
    case 'queued':
      return 'queued';
    case 'running':
      return 'scanning';
    case 'failed':
      return 'failed';
    case 'done':
      return isResearchResult(job.result) ? 'ready' : 'failed';
    default:
      return 'queued';
  }
}

export interface Progress {
  total: number;
  /** Cards whose scan has finished (ready or failed). */
  finished: number;
  ready: number;
  failed: number;
  label: string;
}

export function batchProgress(statuses: CardStatus[]): Progress {
  const total = statuses.length;
  const ready = statuses.filter((s) => s === 'ready').length;
  const failed = statuses.filter((s) => s === 'failed').length;
  const finished = ready + failed;
  const label =
    failed > 0
      ? `${finished} of ${total} scanned (${failed} failed)`
      : `${finished} of ${total} scanned`;
  return { total, finished, ready, failed, label };
}

export function isUnderPriceFloor(result: ResearchResult | null | undefined): boolean {
  if (!result) return false;
  return Boolean(result.under_floor || isUnderFloor(result.estimatedPrice));
}

/** Title used for a card: explicit title wins, then the scan description, then the draft number. */
export function cardTitle(
  item: Pick<InventoryItem, 'title' | 'item_number'>,
  result: Pick<ResearchResult, 'description'> | null | undefined
): string {
  const explicit = item.title?.trim();
  if (explicit) return explicit;
  const desc = result?.description?.trim();
  if (desc && desc !== 'UNKNOWN') return desc.slice(0, 80);
  return item.item_number;
}

export interface ReviewCard {
  id: string;
  itemNumber: string;
  title: string;
  /** All storage paths, cover first. */
  photoPaths: string[];
  hashes: (string | null)[];
}

export interface ReviewState {
  order: string[];
  cards: Record<string, ReviewCard>;
  checked: Record<string, boolean>;
  openId: string | null;
  dismissed: Record<string, string[]>;
}

export type ReviewAction =
  | { type: 'load'; cards: ReviewCard[]; dismissed?: Record<string, string[]> }
  | { type: 'toggleChecked'; id: string }
  | { type: 'setAllChecked'; value: boolean }
  | { type: 'open'; id: string }
  | { type: 'close' }
  | { type: 'next' }
  | { type: 'remove'; ids: string[] }
  | { type: 'dismiss'; id: string; key: string }
  | { type: 'patchCard'; id: string; patch: Partial<Pick<ReviewCard, 'title'>> };

export const initialReviewState: ReviewState = {
  order: [],
  cards: {},
  checked: {},
  openId: null,
  dismissed: {},
};

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case 'load': {
      const cards: Record<string, ReviewCard> = {};
      const checked: Record<string, boolean> = {};
      for (const c of action.cards) {
        cards[c.id] = c;
        checked[c.id] = state.checked[c.id] ?? false;
      }
      const order = action.cards.map((c) => c.id);
      return {
        order,
        cards,
        checked,
        openId: state.openId && cards[state.openId] ? state.openId : null,
        dismissed: action.dismissed ?? state.dismissed,
      };
    }
    case 'toggleChecked':
      if (!(action.id in state.cards)) return state;
      return { ...state, checked: { ...state.checked, [action.id]: !state.checked[action.id] } };
    case 'setAllChecked': {
      const checked: Record<string, boolean> = {};
      for (const id of state.order) checked[id] = action.value;
      return { ...state, checked };
    }
    case 'open':
      return state.cards[action.id] ? { ...state, openId: action.id } : state;
    case 'close':
      return { ...state, openId: null };
    case 'next': {
      if (!state.openId) return state;
      const idx = state.order.indexOf(state.openId);
      if (idx < 0 || state.order.length === 0) return { ...state, openId: null };
      return { ...state, openId: state.order[(idx + 1) % state.order.length] };
    }
    case 'remove': {
      const drop = new Set(action.ids);
      const order = state.order.filter((id) => !drop.has(id));
      const cards: Record<string, ReviewCard> = {};
      const checked: Record<string, boolean> = {};
      for (const id of order) {
        cards[id] = state.cards[id];
        checked[id] = state.checked[id];
      }
      let openId = state.openId;
      if (openId && drop.has(openId)) {
        // Land on whichever card now sits where the removed one was; close when none are left.
        const oldIdx = state.order.indexOf(openId);
        const following = state.order.slice(oldIdx + 1).find((id) => !drop.has(id));
        openId = following ?? order[order.length - 1] ?? null;
      }
      return { ...state, order, cards, checked, openId };
    }
    case 'dismiss': {
      const cur = state.dismissed[action.id] ?? [];
      if (cur.includes(action.key)) return state;
      return { ...state, dismissed: { ...state.dismissed, [action.id]: [...cur, action.key] } };
    }
    case 'patchCard': {
      const card = state.cards[action.id];
      if (!card) return state;
      return { ...state, cards: { ...state.cards, [action.id]: { ...card, ...action.patch } } };
    }
    default:
      return state;
  }
}

export function checkedIds(state: ReviewState): string[] {
  return state.order.filter((id) => state.checked[id]);
}

/** "Add checked" only adds finished scans; everything else is reported as skipped. */
export function partitionForBulkAdd(
  ids: string[],
  statusOf: (id: string) => CardStatus
): { addable: string[]; skipped: string[] } {
  const addable: string[] = [];
  const skipped: string[] = [];
  for (const id of ids) (statusOf(id) === 'ready' ? addable : skipped).push(id);
  return { addable, skipped };
}

export function waitingText(count: number): string {
  return `You have ${count} ${count === 1 ? 'item' : 'items'} waiting for review`;
}
