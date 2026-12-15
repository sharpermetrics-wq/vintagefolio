'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Search, MapPin, Images, Check, Clock, Plus, AlertTriangle } from 'lucide-react';
import { InventoryItem, PREDEFINED_AESTHETICS } from '@/lib/types';
import type { WorkspaceCurrency } from '@/lib/workspace';
import {
  computeLedgerStats,
  computeStaleDays,
  formatMoney,
  getActiveListingsNeedingDelist,
  isItemSold,
} from '@/lib/ledger';
import { daysToSell, sortBySoldDateDesc, summarizeSold, sortSoldVault, summarizeSoldVault, vaultDaysToSell, type SoldVaultSort } from '@/lib/sold';
import { HangTag } from './HangTag';
import { StaleBadge } from './StaleBadge';
import { AestheticLabel } from './AestheticLabel';
import { cn } from '@/lib/utils';
import { readInventoryReturn, writeInventoryReturn } from '@/lib/inventory-return';
import { visibleCover, visiblePhotos } from '@/lib/visible-photos';

type StatusFilter = 'unsold' | 'sold' | 'stale' | 'all';
type GroupMode = 'aesthetic' | 'newest' | 'oldest';

interface InventoryBoardProps {
  initialItems: InventoryItem[];
  isConfigured: boolean;
  mode?: 'inventory' | 'sold-vault';
  /** Workspace currency, shown next to money totals. */
  currency?: WorkspaceCurrency;
}

export function InventoryBoard({
  initialItems,
  isConfigured,
  mode = 'inventory',
  currency = 'USD',
}: InventoryBoardProps) {
  const vault = mode === 'sold-vault';
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(vault ? 'sold' : 'unsold');
  const [vaultSort, setVaultSort] = useState<SoldVaultSort>('newest');
  const [groupMode, setGroupMode] = useState<GroupMode>('aesthetic');
  const searchRef = useRef<HTMLInputElement>(null);
  const [restoreScroll, setRestoreScroll] = useState<number | null>(null);

  useEffect(() => {
    const saved = readInventoryReturn();
    if (saved?.entered && saved.origin === (vault ? '/sold' : '/')) {
      writeInventoryReturn(null);
      // One-shot restore from sessionStorage after mount keeps SSR output
      // identical (no hydration mismatch) and is covered by inventory-return tests.
      /* eslint-disable react-hooks/set-state-in-effect */
      setQuery(saved.query);
      setStatusFilter(saved.status);
      setGroupMode(saved.group);
      setVaultSort(saved.sort);
      setRestoreScroll(saved.scrollY);
      /* eslint-enable react-hooks/set-state-in-effect */
    } else if (saved) {
      writeInventoryReturn(null);
    }
  }, [vault]);

  useEffect(() => {
    if (restoreScroll === null) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, restoreScroll);
      setRestoreScroll(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [restoreScroll]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.key === '/' &&
        target?.tagName !== 'INPUT' &&
        target?.tagName !== 'TEXTAREA' &&
        target?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const counts = useMemo(() => {
    let unsold = 0;
    let sold = 0;
    let stale = 0;
    for (const item of initialItems) {
      if (isItemSold(item)) {
        sold += 1;
      } else {
        unsold += 1;
        if (computeStaleDays(item.date_listed, item.status) >= 30) {
          stale += 1;
        }
      }
    }
    return { unsold, sold, stale, all: initialItems.length };
  }, [initialItems]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return initialItems.filter((item) => {
      const sold = isItemSold(item);
      const staleDays = computeStaleDays(item.date_listed, item.status);

      if (vault && !sold) return false;
      if (statusFilter === 'unsold' && sold) return false;
      if (statusFilter === 'sold' && !sold) return false;
      if (statusFilter === 'stale' && (sold || staleDays < 30)) return false;

      if (!q) return true;
      const haystack = [
        item.item_number,
        item.title,
        item.description,
        item.storage_location,
        item.assigned_aesthetic ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [initialItems, query, statusFilter, vault]);

  const stats = useMemo(() => computeLedgerStats(filteredItems), [filteredItems]);
  const soldSummary = useMemo(() => summarizeSold(filteredItems), [filteredItems]);
  const vaultSummary = useMemo(() => summarizeSoldVault(filteredItems), [filteredItems]);

  const groups = useMemo(() => {
    const sortByDate = (list: InventoryItem[], asc: boolean) =>
      [...list].sort((a, b) => {
        const cmp = (a.date_listed || '').localeCompare(b.date_listed || '');
        return asc ? cmp : -cmp;
      });

    if (statusFilter === 'sold') {
      return [
        {
          label: vault ? ({ newest: 'Recently sold', fastest: 'Fastest selling', highest: 'Highest sold price' }[vaultSort]) : 'Recently sold',
          aesthetic: null as string | null,
          items: vault ? sortSoldVault(filteredItems, vaultSort) : sortBySoldDateDesc(filteredItems),
        },
      ];
    }

    if (groupMode === 'newest') {
      return [{ label: 'Newest first', aesthetic: null as string | null, items: sortByDate(filteredItems, false) }];
    }
    if (groupMode === 'oldest') {
      return [{ label: 'Oldest first', aesthetic: null as string | null, items: sortByDate(filteredItems, true) }];
    }

    const byAes = new Map<string, InventoryItem[]>();
    for (const aes of PREDEFINED_AESTHETICS) {
      byAes.set(aes, []);
    }

    for (const item of filteredItems) {
      const aes = item.assigned_aesthetic || 'Classic Vintage';
      const bucket = byAes.get(aes) ?? [];
      bucket.push(item);
      byAes.set(aes, bucket);
    }

    return Array.from(byAes.entries())
      .filter(([, list]) => list.length > 0)
      .map(([aes, list]) => ({
        label: aes,
        aesthetic: aes,
        items: sortByDate(list, false),
      }));
  }, [filteredItems, groupMode, statusFilter, vault, vaultSort]);

  return (
    <div className="py-4 lg:py-6">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-3 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="font-display text-[28px] leading-[34px] font-medium text-ink">
              {vault ? 'Sold Vault' : 'Inventory'}
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-2 border border-line">
              <span className="size-1.5 rounded-full bg-pos" aria-hidden />
              {isConfigured ? 'Synced' : 'Local preview'}
            </span>
          </div>
        </div>

        <Link
          href="/add"
          className="lg:hidden min-h-[40px] rounded-[8px] bg-forest hover:bg-forest-2 text-white text-[14px] font-medium px-3 inline-flex items-center gap-1.5"
        >
          <Plus className="size-4" />
          Add
        </Link>
      </header>

      {/* Sticky Toolbar */}
      <div className="sticky top-0 z-10 bg-paper/95 backdrop-blur py-2 space-y-3 border-b border-line/60">
        <div className="grid gap-3 lg:grid-cols-[minmax(280px,420px)_1fr] lg:items-center">
          <label className="relative block">
            <span className="sr-only">Search inventory</span>
            <Search className="size-4 text-ink-3 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, SKU, bin…"
              className="w-full min-h-[44px] rounded-[8px] border border-line bg-surface pl-10 pr-10 text-[16px] text-ink placeholder:text-ink-3"
            />
            <kbd className="hidden lg:inline-block absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[12px] text-ink-3 px-1.5 py-0.5 rounded-[4px] border border-line">
              /
            </kbd>
          </label>

          {!vault && <div
            role="group"
            aria-label="Status filter"
            className="-mx-4 px-4 lg:mx-0 lg:px-0 flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0 no-scrollbar scroll-px-4 after:content-[''] after:shrink-0 after:w-px lg:after:hidden"
          >
            {(
              [
                { id: 'unsold', label: 'Unsold', count: counts.unsold },
                { id: 'sold', label: 'Sold', count: counts.sold },
                { id: 'stale', label: 'Stale 30d+', count: counts.stale, icon: Clock },
                { id: 'all', label: 'All', count: counts.all },
              ] as const
            ).map((chip) => {
              const active = statusFilter === chip.id;
              const Icon = 'icon' in chip ? chip.icon : null;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(chip.id)}
                  className={cn(
                    'min-h-[38px] shrink-0 rounded-[8px] px-3 text-[14px] font-medium inline-flex items-center gap-1.5 border transition-colors duration-150 cursor-pointer tabular-nums',
                    active
                      ? 'bg-forest text-white border-forest'
                      : 'bg-surface text-ink-2 border-line hover:bg-sunken'
                  )}
                >
                  {Icon && <Icon className="size-3.5" />}
                  <span>{chip.label}</span>
                  <span
                    className={cn(
                      'text-[12px]',
                      active ? 'text-white/80' : 'text-ink-3'
                    )}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>}
        </div>

        {/* Summary + Group by */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
          {statusFilter === 'sold' ? (
            <div
              data-testid="sold-summary"
              className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-ink-2 tabular-nums"
            >
              <span>
                <strong className="font-semibold text-ink">{soldSummary.count}</strong> sold
              </span>
              <span>
                <strong className="font-semibold text-ink">
                  {formatMoney(vault ? vaultSummary.total : soldSummary.total)}
                </strong>{' '}
                total
              </span>
              <span>
                <strong className="font-semibold text-ink">
                  {vault && vaultSummary.average === null ? '—' : formatMoney(vault ? vaultSummary.average! : soldSummary.average)}
                </strong>{' '}
                average{vault && vaultSummary.pricedCount < vaultSummary.count ? ` (${vaultSummary.pricedCount} priced)` : ''}
              </span>
              <span className="text-ink-3">{currency}</span>
            </div>
          ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-ink-2 tabular-nums">
              <span>
                <strong className="font-semibold text-ink">{filteredItems.length}</strong>{' '}
                shown
              </span>
              <span>
                <strong className="font-semibold text-ink">
                  {formatMoney(stats.unsoldCost)}
                </strong>{' '}
                cost in stock
              </span>
              <span>
                <strong className="font-semibold text-ink">
                  {formatMoney(stats.totalAsking)}
                </strong>{' '}
                asking
              </span>
              <span className="text-ink-3">{currency}</span>
            </div>
  
          )}

          {vault ? (
            <label className="flex items-center gap-2 text-[14px] text-ink-2">
              Sort by
              <select aria-label="Sort sold items" value={vaultSort} onChange={(e) => setVaultSort(e.target.value as SoldVaultSort)} className="min-h-[40px] rounded-[8px] border border-line bg-surface px-3 text-ink">
                <option value="newest">Newest sold</option>
                <option value="fastest">Fastest selling</option>
                <option value="highest">Highest sold price</option>
              </select>
            </label>
          ) : <div
            role="group"
            aria-label="Group by"
            hidden={statusFilter === 'sold'}
            className="inline-flex rounded-[8px] bg-sunken p-1 border border-line"
          >
            {(
              [
                { id: 'aesthetic', label: 'Aesthetic' },
                { id: 'newest', label: 'Newest' },
                { id: 'oldest', label: 'Oldest' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={groupMode === opt.id}
                onClick={() => setGroupMode(opt.id)}
                className={cn(
                  'min-h-[32px] rounded-[6px] px-3 text-[13px] font-medium transition-colors duration-150 cursor-pointer',
                  groupMode === opt.id
                    ? 'bg-surface text-ink shadow-e1'
                    : 'text-ink-2 hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>}
        </div>
      </div>

      {/* Empty States */}
      {vault && filteredItems.length === 0 ? (
        <div className="mt-10 rounded-[20px] bg-surface border border-line p-8 text-center max-w-md mx-auto shadow-e1">
          <h2 className="font-display text-[20px] font-medium text-ink">{query ? 'No matching sold items' : 'No sold items yet'}</h2>
          {query && <button type="button" onClick={() => setQuery('')} className="mt-4 min-h-[40px] rounded-[8px] border border-line-strong px-4 text-[14px] font-medium text-ink hover:bg-sunken cursor-pointer">Clear search</button>}
        </div>
      ) : initialItems.length === 0 ? (
        <div className="mt-10 rounded-[20px] bg-surface border border-line p-8 text-center max-w-md mx-auto shadow-e1">
          <HangTag code="VF-001" size="lg" className="mb-4" />
          <h2 className="font-display text-[22px] font-medium text-ink">
            No items in inventory yet
          </h2>
          <p className="mt-2 text-[14px] text-ink-2">
            Add your first piece or import your existing AI Studio JSON backup using the
            import script.
          </p>
          <Link
            href="/add"
            className="mt-5 min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-medium text-[15px] px-5 inline-flex items-center gap-2"
          >
            <Plus className="size-4" />
            Add first item
          </Link>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="mt-10 rounded-[20px] bg-surface border border-line p-8 text-center max-w-md mx-auto shadow-e1">
          <h2 className="font-display text-[20px] font-medium text-ink">
            No matching items
          </h2>
          <p className="mt-1.5 text-[14px] text-ink-2">
            Try clearing your search or switching the status filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setStatusFilter('all');
            }}
            className="mt-4 min-h-[40px] rounded-[8px] border border-line-strong px-4 text-[14px] font-medium text-ink hover:bg-sunken cursor-pointer"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-8 mt-5">
          {groups.map((group, groupIndex) => {
            // One desktop row, counted across groups in displayed order.
            const precedingCards = groups.slice(0, groupIndex).reduce((sum, g) => sum + g.items.length, 0);
            const groupAsk = group.items.reduce(
              (sum, i) =>
                sum + Number(isItemSold(i) ? i.sold_price ?? 0 : i.asking_price ?? 0),
              0
            );
            return (
              <section key={group.label} className="space-y-3">
                <div className="flex items-baseline gap-2.5 border-b border-line pb-2">
                  {group.aesthetic ? (
                    <AestheticLabel aesthetic={group.aesthetic} showDotOnly />
                  ) : null}
                  <h2 className="font-display text-[20px] lg:text-[22px] font-medium text-ink">
                    {group.label}
                  </h2>
                  <span className="ml-auto text-[13px] text-ink-3 tabular-nums">
                    {group.items.length} {group.items.length === 1 ? 'item' : 'items'} ·{' '}
                    {formatMoney(groupAsk)}{' '}
                    {statusFilter === 'sold' ? 'sold' : 'asking'}
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-3 gap-y-5 lg:gap-x-5 lg:gap-y-6">
                  {group.items.map((item, itemIndex) => {
                    const sold = isItemSold(item);
                    const staleDays = computeStaleDays(item.date_listed, item.status);
                    const delistNeeded = getActiveListingsNeedingDelist(item);
                    const coverPhoto = visibleCover(item.photos);
                    const photoCount = visiblePhotos(item.photos).length;
                    const displayPrice = sold ? item.sold_price : item.asking_price;

                    return (
                      <Link
                        key={item.id}
                        href={`/item/${item.id}`}
                        onNavigate={() => writeInventoryReturn({ origin: vault ? '/sold' : '/', itemId: item.id, query, status: statusFilter, group: groupMode, sort: vaultSort, scrollY: window.scrollY, entered: false })}
                        className="group flex flex-col rounded-[12px] transition-transform duration-150 active:scale-[0.98]"
                      >
                        <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[12px] bg-sunken outline outline-1 -outline-offset-1 outline-ink/10 group-hover:shadow-e2 transition-shadow duration-200">
                          {coverPhoto?.thumb_url ?? coverPhoto?.signed_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={coverPhoto.thumb_url ?? coverPhoto.signed_url}
                              alt={item.title || item.item_number}
                              loading={precedingCards + itemIndex < 5 ? 'eager' : 'lazy'}
                              decoding="async"
                              width={400}
                              height={500}
                              className={cn(
                                'h-full w-full object-cover',
                                sold && 'opacity-75'
                              )}
                            />
                          ) : (
                            <div className="h-full w-full flex items-center justify-center text-ink-3 text-[12px] font-mono">
                              No photo
                            </div>
                          )}

                          {/* Top-left badge */}
                          <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                            {sold ? (
                              <span className="inline-flex items-center gap-1 rounded-[4px] bg-pos-tint text-pos px-1.5 py-0.5 text-[11px] font-semibold">
                                <Check className="size-3" strokeWidth={2.5} />
                                Sold
                              </span>
                            ) : (
                              <StaleBadge days={staleDays} />
                            )}
                            {delistNeeded.length > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-[4px] bg-crit text-white px-1.5 py-0.5 text-[11px] font-semibold">
                                <AlertTriangle className="size-3" />
                                Delist
                              </span>
                            )}
                          </div>

                          {/* Bottom-right photo count */}
                          {photoCount > 0 && (
                            <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 h-5 px-1.5 rounded-[4px] bg-ink/70 text-white text-[11px] font-semibold tabular-nums">
                              <Images className="size-3" />
                              {photoCount}
                            </span>
                          )}
                        </div>

                        <div className="pt-2 px-0.5 flex-1 flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <HangTag code={item.item_number} />
                            <span
                              className={cn(
                                'text-[15px] font-semibold tabular-nums',
                                sold ? 'text-pos' : 'text-ink'
                              )}
                            >
                              {displayPrice !== null && displayPrice !== undefined
                                ? formatMoney(Number(displayPrice))
                                : '—'}
                            </span>
                          </div>

                          <div className="text-[14px] leading-[19px] text-ink line-clamp-2 font-medium">
                            {item.title || item.description || 'Untitled piece'}
                          </div>

                          {sold && (
                            <div className="text-[12px] text-ink-3 tabular-nums">
                              {item.sold_date ? `Sold ${item.sold_date}` : 'Sold'}
                              {(vault ? vaultDaysToSell(item) : daysToSell(item)) !== null && ` · ${vault ? vaultDaysToSell(item) : daysToSell(item)}d to sell`}
                            </div>
                          )}

                          {item.storage_location && (
                            <div className="mt-auto pt-0.5 flex items-center gap-1 text-[12px] text-ink-3 truncate">
                              <MapPin className="size-3 shrink-0" />
                              <span className="truncate">{item.storage_location}</span>
                            </div>
                          )}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
