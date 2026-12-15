import {
  InventoryItem,
  PREDEFINED_AESTHETICS,
  AestheticName,
  ListedOnEntry,
} from './types';

export interface LedgerStats {
  realizedProfit: number;
  unsoldCost: number;
  netCashFlow: number;
  totalRevenue: number;
  totalSpent: number;
  soldCount: number;
  unsoldCount: number;
  totalAsking: number;
}

export interface MonthlyBreakdown {
  monthKey: string; // YYYY-MM
  label: string; // e.g. Nov
  revenue: number;
  cost: number;
  net: number;
}

export interface AestheticBreakdown {
  aesthetic: string;
  realizedProfit: number;
  unsoldCost: number;
  soldCount: number;
  unsoldCount: number;
}

export type LedgerPeriod = 'month' | 'quarter' | 'year' | 'all';

export function toNumber(val: number | string | null | undefined): number {
  if (val === null || val === undefined || val === '') return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

export function isItemSold(item: Pick<InventoryItem, 'status' | 'sold_date' | 'sold_price'>): boolean {
  if (item.status === 'sold') return true;
  return Boolean(item.sold_date && item.sold_price !== null && item.sold_price !== undefined);
}

/** A recorded money value, or null when the field is blank (never coerce "unknown" to 0). */
export function recordedAmount(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

type RevenueFields = Pick<InventoryItem, 'status' | 'sold_date' | 'sold_price' | 'purchase_price'> &
  Partial<Pick<InventoryItem, 'is_draft' | 'deleted_at'>>;

export interface SoldRevenueSummary {
  /** Sold items counted (drafts and soft-deleted rows excluded). */
  count: number;
  /** Sum of recorded sold_price across those items. */
  total: number;
  /** Sold items with a recorded sold_price. */
  pricedCount: number;
  /** total / pricedCount, or null when nothing is priced. */
  average: number | null;
  /** Sold items with no purchase_price recorded (profit for them is overstated). */
  missingCostCount: number;
}

/**
 * THE sold-revenue calculation. Inventory (Sold filter), the Sold Vault and the Ledger all
 * derive their revenue from this one helper so the three views always report identical totals
 * for the same set of items.
 */
export function summarizeSoldRevenue(items: readonly RevenueFields[]): SoldRevenueSummary {
  let count = 0;
  let total = 0;
  let pricedCount = 0;
  let missingCostCount = 0;
  for (const item of items) {
    if (item.is_draft || item.deleted_at) continue;
    if (!isItemSold(item)) continue;
    count += 1;
    const price = recordedAmount(item.sold_price);
    if (price !== null) {
      total += price;
      pricedCount += 1;
    }
    if (recordedAmount(item.purchase_price) === null) missingCostCount += 1;
  }
  return { count, total, pricedCount, average: pricedCount ? total / pricedCount : null, missingCostCount };
}

/**
 * Computes realized profit, unsold cost, and net cash flow matching the original App.tsx semantics:
 * - totalSpent = sum of purchase_price across all items
 * - totalRevenue = sum of sold_price across sold items
 * - realizedProfit = sum(sold_price - purchase_price) for sold items
 * - unsoldCost = sum(purchase_price) for unsold items
 * - netCashFlow = totalRevenue - totalSpent
 */
export function computeLedgerStats(items: InventoryItem[]): LedgerStats {
  let realizedProfit = 0;
  let unsoldCost = 0;
  let totalSpent = 0;
  let soldCount = 0;
  let unsoldCount = 0;
  let totalAsking = 0;

  for (const item of items) {
    if (item.is_draft || item.deleted_at) continue;
    const cost = toNumber(item.purchase_price);
    totalSpent += cost;

    if (isItemSold(item)) {
      realizedProfit += toNumber(item.sold_price) - cost;
      soldCount += 1;
    } else {
      unsoldCost += cost;
      unsoldCount += 1;
      totalAsking += toNumber(item.asking_price);
    }
  }

  const revenueTotal = summarizeSoldRevenue(items).total;

  return {
    realizedProfit,
    unsoldCost,
    netCashFlow: revenueTotal - totalSpent,
    totalRevenue: revenueTotal,
    totalSpent,
    soldCount,
    unsoldCount,
    totalAsking,
  };
}

export function filterItemsByPeriod(
  items: InventoryItem[],
  period: LedgerPeriod,
  referenceDate = new Date()
): InventoryItem[] {
  if (period === 'all') return items;

  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const quarterStartMonth = Math.floor(month / 3) * 3;

  return items.filter((item) => {
    const dateStr = isItemSold(item) && item.sold_date ? item.sold_date : item.date_listed;
    if (!dateStr) return false;
    const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(d.getTime())) return false;

    if (period === 'year') {
      return d.getFullYear() === year;
    }
    if (period === 'quarter') {
      return (
        d.getFullYear() === year &&
        d.getMonth() >= quarterStartMonth &&
        d.getMonth() < quarterStartMonth + 3
      );
    }
    return d.getFullYear() === year && d.getMonth() === month;
  });
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function computeMonthlyBreakdown(
  items: InventoryItem[],
  monthsCount = 6,
  referenceDate = new Date()
): MonthlyBreakdown[] {
  const buckets = new Map<string, { revenue: number; cost: number; label: string }>();

  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    buckets.set(key, {
      revenue: 0,
      cost: 0,
      label: MONTH_SHORT[d.getMonth()],
    });
  }

  for (const item of items) {
    const buyKey = item.date_listed?.slice(0, 7);
    if (buyKey && buckets.has(buyKey)) {
      const b = buckets.get(buyKey)!;
      b.cost += toNumber(item.purchase_price);
    }

    if (isItemSold(item) && item.sold_date) {
      const sellKey = item.sold_date.slice(0, 7);
      if (sellKey && buckets.has(sellKey)) {
        const b = buckets.get(sellKey)!;
        b.revenue += toNumber(item.sold_price);
      }
    }
  }

  return Array.from(buckets.entries()).map(([monthKey, b]) => ({
    monthKey,
    label: b.label,
    revenue: b.revenue,
    cost: b.cost,
    net: b.revenue - b.cost,
  }));
}

export function computeAestheticBreakdown(items: InventoryItem[]): AestheticBreakdown[] {
  const map = new Map<string, AestheticBreakdown>();

  for (const aes of PREDEFINED_AESTHETICS) {
    map.set(aes, {
      aesthetic: aes,
      realizedProfit: 0,
      unsoldCost: 0,
      soldCount: 0,
      unsoldCount: 0,
    });
  }

  for (const item of items) {
    const aes = (item.assigned_aesthetic as AestheticName) || 'Classic Vintage';
    const entry = map.get(aes) ?? {
      aesthetic: aes,
      realizedProfit: 0,
      unsoldCost: 0,
      soldCount: 0,
      unsoldCount: 0,
    };

    const cost = toNumber(item.purchase_price);
    if (isItemSold(item)) {
      const rev = toNumber(item.sold_price);
      entry.realizedProfit += rev - cost;
      entry.soldCount += 1;
    } else {
      entry.unsoldCost += cost;
      entry.unsoldCount += 1;
    }

    map.set(aes, entry);
  }

  return Array.from(map.values()).sort((a, b) => b.realizedProfit - a.realizedProfit);
}

export function computeStaleDays(
  dateListed: string | null | undefined,
  status: 'unsold' | 'sold',
  referenceDate = new Date()
): number {
  if (status === 'sold' || !dateListed) return 0;
  const start = new Date(`${dateListed.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(start.getTime())) return 0;
  const ref = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const diffMs = ref.getTime() - start.getTime();
  return Math.max(0, Math.floor(diffMs / 86_400_000));
}

export function getStaleTier(days: number): 'none' | '30' | '60' | '90' {
  if (days >= 90) return '90';
  if (days >= 60) return '60';
  if (days >= 30) return '30';
  return 'none';
}

export function computeMargin(
  purchasePrice: number | null | undefined,
  askingOrSoldPrice: number | null | undefined
): number | null {
  if (
    purchasePrice === null ||
    purchasePrice === undefined ||
    askingOrSoldPrice === null ||
    askingOrSoldPrice === undefined
  ) {
    return null;
  }
  return toNumber(askingOrSoldPrice) - toNumber(purchasePrice);
}

export function getActiveListingsNeedingDelist(item: Pick<InventoryItem, 'status' | 'sold_platform' | 'listed_on'>): ListedOnEntry[] {
  if (item.status !== 'sold') return [];
  return (item.listed_on || []).filter(
    (entry) =>
      Boolean(entry.listed_at) &&
      !entry.delisted_at &&
      entry.platform !== item.sold_platform
  );
}

/** Compact money label ("$1,250", "−$4.50"). The workspace currency is shown alongside in the UI. */
export function formatMoney(amount: number, showPlus = false): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (amount < 0) return `−$${formatted}`;
  if (showPlus && amount > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function itemsToCsv(items: InventoryItem[], currency?: string): string {
  const headers = [
    'Item Number',
    'Title',
    'Description',
    'Aesthetic',
    'Storage Location',
    'Date Listed',
    'Purchase Price',
    'Asking Price',
    'Sold Date',
    'Sold Price',
    'Sold Platform',
    'Profit',
    'Status',
    'Currency',
  ];

  const rows = [headers.join(',')];

  for (const item of items) {
    const sold = isItemSold(item);
    const profit =
      sold && item.sold_price !== null && item.sold_price !== undefined && item.purchase_price !== null
        ? (toNumber(item.sold_price) - toNumber(item.purchase_price)).toFixed(2)
        : '';

    const row = [
      escapeCsvCell(item.item_number),
      escapeCsvCell(item.title),
      escapeCsvCell(item.description),
      escapeCsvCell(item.assigned_aesthetic ?? ''),
      escapeCsvCell(item.storage_location),
      escapeCsvCell(item.date_listed),
      escapeCsvCell(item.purchase_price ?? ''),
      escapeCsvCell(item.asking_price ?? ''),
      escapeCsvCell(item.sold_date ?? ''),
      escapeCsvCell(item.sold_price ?? ''),
      escapeCsvCell(item.sold_platform ?? ''),
      escapeCsvCell(profit),
      escapeCsvCell(sold ? 'Sold' : 'In Stock'),
      escapeCsvCell(currency ?? ''),
    ];
    rows.push(row.join(','));
  }

  return rows.join('\n');
}

export function itemsToJsonBackup(items: InventoryItem[]): string {
  return JSON.stringify(items, null, 2);
}
