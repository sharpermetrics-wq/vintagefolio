'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Download } from 'lucide-react';
import { AESTHETIC_SWATCHES, AestheticName, InventoryItem } from '@/lib/types';
import {
  computeAestheticBreakdown,
  computeLedgerStats,
  computeMonthlyBreakdown,
  computeStaleDays,
  filterItemsByPeriod,
  formatMoney,
  isItemSold,
  itemsToCsv,
  LedgerPeriod,
  recordedAmount,
  summarizeSoldRevenue,
  toNumber,
} from '@/lib/ledger';
import type { WorkspaceCurrency } from '@/lib/workspace';
import { HangTag } from './HangTag';
import { StaleBadge } from './StaleBadge';
import { cn } from '@/lib/utils';

interface LedgerClientProps {
  items: InventoryItem[];
  currency?: WorkspaceCurrency;
}

/** Cost cell: a missing purchase price is unknown (—), never a phantom $0. */
function formatCost(value: InventoryItem['purchase_price']): string {
  const cost = recordedAmount(value);
  return cost === null ? '—' : formatMoney(cost);
}

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function LedgerClient({ items, currency = 'USD' }: LedgerClientProps) {
  const router = useRouter();
  const [period, setPeriod] = useState<LedgerPeriod>('year');
  const [toast, setToast] = useState<string | null>(null);

  const periodItems = useMemo(
    () => filterItemsByPeriod(items, period),
    [items, period]
  );

  const stats = useMemo(() => computeLedgerStats(periodItems), [periodItems]);
  const revenue = useMemo(() => summarizeSoldRevenue(periodItems), [periodItems]);
  const monthly = useMemo(
    () => computeMonthlyBreakdown(items, 6),
    [items]
  );
  const byAesthetic = useMemo(
    () => computeAestheticBreakdown(periodItems),
    [periodItems]
  );

  const maxMonthlyVal = useMemo(() => {
    let max = 1;
    for (const m of monthly) {
      max = Math.max(max, m.revenue, m.cost);
    }
    return max;
  }, [monthly]);

  const maxAestheticProfit = useMemo(() => {
    let max = 1;
    for (const a of byAesthetic) {
      max = Math.max(max, a.realizedProfit);
    }
    return max;
  }, [byAesthetic]);

  const recentRows = useMemo(() => {
    return [...periodItems]
      .sort((a, b) => {
        const da = (isItemSold(a) ? a.sold_date : a.date_listed) || '';
        const db = (isItemSold(b) ? b.sold_date : b.date_listed) || '';
        return db.localeCompare(da);
      })
      .slice(0, 15);
  }, [periodItems]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const handleExportCsv = () => {
    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `vintagefolio-ledger-${dateStr}.csv`;
    triggerDownload(itemsToCsv(items, currency), filename, 'text/csv;charset=utf-8');
    showToast(`${filename} downloaded`);
  };

  const monthlySummaryLabel = monthly
    .map((m) => `${m.label}: ${formatMoney(m.net, true)}`)
    .join(', ');

  return (
    <div className="py-4 lg:py-6 space-y-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="font-display text-[28px] leading-[34px] font-medium text-ink">
          Ledger
        </h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[40px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken px-3 text-[14px] font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="size-4" />
            CSV
          </button>
        </div>
      </header>

      {/* Period segmented control */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Period"
          className="inline-flex rounded-[8px] bg-sunken p-1 border border-line"
        >
          {(
            [
              { id: 'month', label: 'Month' },
              { id: 'quarter', label: 'Quarter' },
              { id: 'year', label: String(new Date().getFullYear()) },
              { id: 'all', label: 'All' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={period === opt.id}
              onClick={() => setPeriod(opt.id)}
              className={cn(
                'min-h-[34px] rounded-[6px] px-3 text-[13px] font-medium transition-colors duration-150 cursor-pointer',
                period === opt.id
                  ? 'bg-surface text-ink shadow-e1'
                  : 'text-ink-2 hover:text-ink'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <span className="text-[13px] text-ink-3">All figures {currency} · cash basis</span>
      </div>

      {/* Top Grid: Hero + By Month */}
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <section
          aria-labelledby="ncf-heading"
          className="rounded-[20px] bg-forest text-white p-5 flex flex-col justify-between gap-5"
        >
          <div>
            <div
              id="ncf-heading"
              className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#D9E4DC]"
            >
              Net cash flow
            </div>
            <div className="mt-1 font-display text-[44px] leading-[48px] font-medium tabular-nums">
              {formatMoney(stats.netCashFlow, true)}
            </div>
            <p className="mt-1 text-[14px] text-[#D9E4DC]">
              Sales received minus everything spent on stock
            </p>
            {revenue.missingCostCount > 0 && (
              <p
                data-testid="missing-cost-note"
                className="mt-2 inline-flex items-start gap-1.5 text-[13px] leading-[18px] text-[#D9E4DC]/90"
              >
                <AlertTriangle className="size-3.5 mt-0.5 shrink-0" aria-hidden />
                {revenue.missingCostCount} sold {revenue.missingCostCount === 1 ? 'item has' : 'items have'} no
                purchase cost recorded, so realized profit may be overstated.
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-px bg-white/15 rounded-[12px] overflow-hidden">
            <div className="bg-forest p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#D9E4DC]">
                Realized profit
              </div>
              <div className="mt-0.5 font-display text-[20px] tabular-nums">
                {formatMoney(stats.realizedProfit, true)}
              </div>
            </div>
            <div className="bg-forest p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#D9E4DC]">
                Unsold cost
              </div>
              <div className="mt-0.5 font-display text-[20px] tabular-nums">
                {formatMoney(stats.unsoldCost)}
              </div>
            </div>
            <div className="bg-forest p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#D9E4DC]">
                Revenue
              </div>
              <div className="mt-0.5 font-display text-[20px] tabular-nums">
                {formatMoney(revenue.total)}
              </div>
            </div>
          </div>
        </section>

        {/* By Month */}
        <section
          aria-labelledby="bym-heading"
          className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line flex flex-col justify-between"
        >
          <div className="flex items-baseline justify-between mb-3">
            <h2 id="bym-heading" className="text-[17px] font-semibold text-ink">
              By month
            </h2>
            <span className="text-[13px] text-ink-3">
              {monthly[0]?.label}–{monthly[monthly.length - 1]?.label}
            </span>
          </div>

          <div
            role="img"
            aria-label={`Revenue and stock spend per month. Net: ${monthlySummaryLabel}`}
            className="grid grid-cols-6 gap-2.5 items-end pt-2"
          >
            {monthly.map((m, idx) => {
              const revH = Math.round((m.revenue / maxMonthlyVal) * 80);
              const costH = Math.round((m.cost / maxMonthlyVal) * 80);
              const isCurrent = idx === monthly.length - 1;
              return (
                <div key={m.monthKey} className="flex flex-col items-center gap-1">
                  <div className="h-[110px] w-full max-w-[34px] flex flex-col justify-end gap-0.5">
                    {m.revenue > 0 && (
                      <div
                        className="w-full rounded-t-[4px] bg-forest"
                        style={{ height: `${Math.max(4, revH)}px` }}
                        title={`Sales: ${formatMoney(m.revenue)}`}
                      />
                    )}
                    {m.cost > 0 && (
                      <div
                        className={cn(
                          'w-full bg-brass',
                          m.revenue === 0 ? 'rounded-[4px]' : 'rounded-b-[4px]'
                        )}
                        style={{ height: `${Math.max(4, costH)}px` }}
                        title={`Stock bought: ${formatMoney(m.cost)}`}
                      />
                    )}
                  </div>
                  <span
                    className={cn(
                      'text-[12px] font-semibold tabular-nums',
                      m.net < 0 ? 'text-crit' : 'text-ink'
                    )}
                  >
                    {m.net >= 0 ? `+${Math.round(m.net)}` : `−${Math.round(Math.abs(m.net))}`}
                  </span>
                  <span
                    className={cn(
                      'text-[12px]',
                      isCurrent ? 'text-ink font-semibold' : 'text-ink-3'
                    )}
                  >
                    {m.label}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap gap-4 text-[13px] text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-2.5 rounded-[2px] bg-forest" />
              Sales
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-2.5 rounded-[2px] bg-brass" />
              Stock bought
            </span>
            <span>Number = net</span>
          </div>
        </section>
      </div>

      {/* Bottom Grid: Recent Table + By Aesthetic */}
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-[17px] font-semibold text-ink">Recent</h2>
            <span className="text-[13px] text-ink-3">Tap a row to open</span>
          </div>

          {recentRows.length === 0 ? (
            <p className="text-[15px] text-ink-3 py-6 text-center">
              No items in this period yet.
            </p>
          ) : (
            <>
              {/* Mobile stacked cards */}
              <div className="space-y-2.5 lg:hidden">
                {recentRows.map((item) => {
                  const sold = isItemSold(item);
                  const costKnown = recordedAmount(item.purchase_price) !== null;
                  const rev = sold ? toNumber(item.sold_price) : 0;
                  const profit = sold && costKnown ? rev - toNumber(item.purchase_price) : null;
                  const staleDays = computeStaleDays(item.date_listed, item.status);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => router.push(`/item/${item.id}`)}
                      className="w-full text-left rounded-[12px] border border-line bg-paper p-3.5 space-y-2 hover:bg-sunken cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <HangTag code={item.item_number} />
                            {sold ? (
                              <span className="text-[12px] text-ink-2">
                                {item.sold_platform || 'Sold'} · {item.sold_date}
                              </span>
                            ) : staleDays >= 30 ? (
                              <StaleBadge days={staleDays} />
                            ) : (
                              <span className="text-[12px] text-ink-3">In stock</span>
                            )}
                          </div>
                          <div className="mt-1 text-[15px] font-medium text-ink line-clamp-1">
                            {item.title || item.description}
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 border-t border-line text-[13px]">
                        <div>
                          <span className="block text-[11px] uppercase tracking-[0.06em] text-ink-3">
                            Cost
                          </span>
                          <span className="tabular-nums text-ink">{formatCost(item.purchase_price)}</span>
                        </div>
                        <div>
                          <span className="block text-[11px] uppercase tracking-[0.06em] text-ink-3">
                            Sold
                          </span>
                          <span className="tabular-nums text-ink">
                            {sold ? formatMoney(rev) : '—'}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="block text-[11px] uppercase tracking-[0.06em] text-ink-3">
                            Profit
                          </span>
                          <span
                            className={cn(
                              'tabular-nums font-semibold',
                              profit === null
                                ? 'text-ink-3 font-normal'
                                : profit >= 0
                                  ? 'text-pos'
                                  : 'text-crit'
                            )}
                          >
                            {profit !== null ? formatMoney(profit, true) : '—'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full border-collapse text-[14px]">
                  <thead>
                    <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-2">
                      <th className="py-2 px-2 text-left">Item</th>
                      <th className="py-2 px-2 text-left">Status</th>
                      <th className="py-2 px-2 text-right">Cost</th>
                      <th className="py-2 px-2 text-right">Sold</th>
                      <th className="py-2 px-2 text-right">Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {recentRows.map((item) => {
                      const sold = isItemSold(item);
                      const costKnown = recordedAmount(item.purchase_price) !== null;
                      const rev = sold ? toNumber(item.sold_price) : 0;
                      const profit = sold && costKnown ? rev - toNumber(item.purchase_price) : null;
                      const staleDays = computeStaleDays(item.date_listed, item.status);

                      return (
                        <tr
                          key={item.id}
                          onClick={() => router.push(`/item/${item.id}`)}
                          className="hover:bg-paper cursor-pointer"
                        >
                          <td className="py-2.5 px-2">
                            <HangTag code={item.item_number} />
                            <div className="mt-1 text-[13px] text-ink-2 line-clamp-1">
                              {item.title || item.description}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-[13px] text-ink-2">
                            {sold ? (
                              <span>
                                {item.sold_platform || 'Sold'} · {item.sold_date}
                              </span>
                            ) : staleDays >= 30 ? (
                              <StaleBadge days={staleDays} />
                            ) : (
                              <span className="text-ink-3">In stock</span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {formatCost(item.purchase_price)}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">
                            {sold ? formatMoney(rev) : '—'}
                          </td>
                          <td
                            className={cn(
                              'py-2.5 px-2 text-right tabular-nums font-semibold whitespace-nowrap',
                              profit === null
                                ? 'text-ink-3 font-normal'
                                : profit >= 0
                                  ? 'text-pos'
                                  : 'text-crit'
                            )}
                          >
                            {profit !== null ? formatMoney(profit, true) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-[17px] font-semibold text-ink">By aesthetic</h2>
            <span className="text-[13px] text-ink-3">profit · unsold cost</span>
          </div>

          <div className="divide-y divide-line">
            {byAesthetic.map((row) => {
              const swatch =
                AESTHETIC_SWATCHES[row.aesthetic as AestheticName] ??
                AESTHETIC_SWATCHES['Classic Vintage'];
              const pct =
                row.realizedProfit > 0
                  ? Math.max(4, Math.round((row.realizedProfit / maxAestheticProfit) * 100))
                  : 0;

              return (
                <div key={row.aesthetic} className="py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[14px]">
                    <span
                      className="inline-flex items-center gap-1.5 font-medium"
                      style={{ color: swatch.ink }}
                    >
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: swatch.ink }}
                      />
                      {row.aesthetic}
                    </span>
                    <span className="tabular-nums text-[14px] text-ink-2">
                      <strong className="font-semibold text-ink">
                        {formatMoney(row.realizedProfit, true)}
                      </strong>{' '}
                      · {formatMoney(row.unsoldCost)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-sunken overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: swatch.ink,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-full bg-ink text-white px-4 py-2 text-[14px] shadow-e3"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
