import { computeNextItemNumber } from './staging';
import { InventoryItem } from './types';

export const DRAFT_ITEM_NUMBER_PREFIX = 'DRAFT-';

/**
 * Generate a non-colliding placeholder item_number for draft items created during
 * a pre-save Scan so cancelled scans never burn real SKU numbers.
 */
export function makeDraftItemNumber(): string {
  const shortId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8).toUpperCase()
      : Math.random().toString(36).slice(2, 10).toUpperCase();
  return `${DRAFT_ITEM_NUMBER_PREFIX}${shortId}`;
}

export function isDraftItem(item: Pick<InventoryItem, 'is_draft'>): boolean {
  return Boolean(item.is_draft);
}

/**
 * Filter out draft (and soft-deleted) items from inventory views/stats.
 */
export function filterNonDraftItems<T extends Pick<InventoryItem, 'is_draft' | 'deleted_at'>>(
  items: T[]
): T[] {
  return items.filter((item) => !item.is_draft && !item.deleted_at);
}

/**
 * Compute the next `{sku_prefix}-###` item number ignoring any draft or soft-deleted items.
 */
export function computeNextNonDraftItemNumber(
  items: Pick<InventoryItem, 'item_number' | 'is_draft' | 'deleted_at'>[],
  skuPrefix?: string
): string {
  const liveNumbers = filterNonDraftItems(items).map((i) => i.item_number);
  return computeNextItemNumber(liveNumbers, skuPrefix);
}
