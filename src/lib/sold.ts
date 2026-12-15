import { recordedAmount, summarizeSoldRevenue } from './ledger';
import type { InventoryItem } from './types';

type SoldFields = Pick<InventoryItem, 'status' | 'sold_date' | 'sold_price' | 'sold_platform'> &
  Partial<Pick<InventoryItem, 'purchase_price' | 'is_draft' | 'deleted_at'>>;

/** Fields written when a sale falls through. asking_price is intentionally absent so it is kept. */
export function putBackPatch(): {
  status: 'unsold';
  sold_price: null;
  sold_date: null;
  sold_platform: null;
} {
  return { status: 'unsold', sold_price: null, sold_date: null, sold_platform: null };
}

const DAY_MS = 86_400_000;

function parseDay(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Whole days between date_listed and sold_date; null when either is missing/invalid. Never negative. */
export function daysToSell(
  item: Pick<InventoryItem, 'date_listed' | 'sold_date'>
): number | null {
  const listed = parseDay(item.date_listed);
  const sold = parseDay(item.sold_date);
  if (listed === null || sold === null) return null;
  return Math.max(0, Math.round((sold - listed) / DAY_MS));
}

/** Newest sold date first; items without a sold date go last; ties break on item number. */
export function sortBySoldDateDesc<T extends Pick<InventoryItem, 'sold_date' | 'item_number'>>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const ad = a.sold_date ?? '';
    const bd = b.sold_date ?? '';
    if (ad !== bd) {
      if (!ad) return 1;
      if (!bd) return -1;
      return bd.localeCompare(ad);
    }
    return a.item_number.localeCompare(b.item_number);
  });
}

export interface SoldSummary {
  count: number;
  total: number;
  average: number;
}

/** Inventory "Sold" summary — delegates to the shared summarizeSoldRevenue helper. */
export function summarizeSold(items: Array<SoldFields>): SoldSummary {
  const s = summarizeSoldRevenue(items.map((i) => ({ purchase_price: null, ...i })));
  return { count: s.count, total: s.total, average: s.average ?? 0 };
}

export type SoldVaultSort = 'newest' | 'fastest' | 'highest';

/** Invalid and reversed dates are unknown, not instantaneous sales. */
export function vaultDaysToSell(item: Pick<InventoryItem, 'date_listed' | 'sold_date'>): number | null {
  const valid = (value: string | null | undefined) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  };
  if (!valid(item.date_listed) || !valid(item.sold_date) || item.sold_date! < item.date_listed!) return null;
  return daysToSell(item);
}

const recordedPrice = (price: InventoryItem['sold_price']): number | null => recordedAmount(price);

export function sortSoldVault(items: InventoryItem[], sort: SoldVaultSort): InventoryItem[] {
  const newest = sortBySoldDateDesc(items);
  if (sort === 'newest') return newest;
  return newest.sort((a, b) => {
    const av = sort === 'fastest' ? vaultDaysToSell(a) : recordedPrice(a.sold_price);
    const bv = sort === 'fastest' ? vaultDaysToSell(b) : recordedPrice(b.sold_price);
    if (av === null) return bv === null ? 0 : 1;
    if (bv === null) return -1;
    return sort === 'fastest' ? av - bv : bv - av;
  });
}

/** Sold Vault summary — same shared helper, so totals match Inventory and Ledger. */
export function summarizeSoldVault(items: InventoryItem[]) {
  const s = summarizeSoldRevenue(items);
  return { count: s.count, total: s.total, average: s.average, pricedCount: s.pricedCount };
}
