'use client';

import { useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { isUnderFloor } from '@/lib/research';
import {
  CompListing,
  InventoryItem,
  ResearchResult,
} from '@/lib/types';
import { cn } from '@/lib/utils';

const BACKGROUND_PREVIEW_CHARS = 220;

interface ResearchResultViewProps {
  estimatedPrice?: string | null;
  timeFrame?: string | null;
  rating?: number | null;
  profitPotential?: string | null;
  recommendedPlatform?: string | null;
  background?: string | null;
  comps?: CompListing[];
  latestResult?: ResearchResult | null;
  itemForDefaults?: Pick<
    InventoryItem,
    | 'analysis_estimated_price'
    | 'analysis_time_frame'
    | 'analysis_rating'
    | 'analysis_profit_potential'
    | 'analysis_recommended_platform'
    | 'analysis_background'
    | 'comps'
  >;
}

export function ResearchResultView({
  estimatedPrice,
  timeFrame,
  rating,
  profitPotential,
  recommendedPlatform,
  background,
  comps,
  latestResult,
  itemForDefaults,
}: ResearchResultViewProps) {
  const [backgroundExpanded, setBackgroundExpanded] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const priceText = estimatedPrice ?? itemForDefaults?.analysis_estimated_price ?? null;
  const sellTime = timeFrame ?? itemForDefaults?.analysis_time_frame ?? null;
  const buyRating = rating ?? itemForDefaults?.analysis_rating ?? null;
  const profit = profitPotential ?? itemForDefaults?.analysis_profit_potential ?? null;
  const platform =
    recommendedPlatform ?? itemForDefaults?.analysis_recommended_platform ?? null;
  const bgNotes = background ?? itemForDefaults?.analysis_background ?? null;
  const compList = comps ?? itemForDefaults?.comps ?? [];

  const confidencePips =
    buyRating !== null && buyRating !== undefined
      ? Math.max(1, Math.min(5, Math.round(buyRating / 20)))
      : null;

  const underFloor = Boolean(latestResult?.under_floor || isUnderFloor(priceText));

  const needsTruncation = Boolean(
    bgNotes && bgNotes.trim().length > BACKGROUND_PREVIEW_CHARS
  );
  const bgPreview =
    bgNotes && needsTruncation && !backgroundExpanded
      ? `${bgNotes.trim().slice(0, BACKGROUND_PREVIEW_CHARS).trimEnd()}…`
      : bgNotes;

  return (
    <div className="space-y-4">
      {underFloor && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-[6px] bg-crit-tint text-crit px-2.5 py-1 text-[12px] font-semibold">
            Under $15 — pass
          </span>
        </div>
      )}

      {(priceText || sellTime || confidencePips !== null) && (
        <div className="rounded-[12px] bg-sunken p-3.5 space-y-1.5">
          {priceText && (
            <div className="font-display text-[26px] leading-[32px] font-medium tabular-nums text-ink break-words">
              {priceText}
            </div>
          )}
          {sellTime && (
            <div className="text-[14px] text-ink-2">
              Estimated sell time: {sellTime}
            </div>
          )}
          {confidencePips !== null && (
            <div className="flex flex-wrap items-center gap-2 text-[14px] text-ink-2">
              <span>Buy rating</span>
              <span
                className="flex gap-1"
                aria-label={`Buy rating ${buyRating} of 100`}
              >
                {[1, 2, 3, 4, 5].map((pip) => (
                  <i
                    key={pip}
                    className={cn(
                      'w-3.5 h-1.5 rounded-[2px]',
                      pip <= confidencePips ? 'bg-forest' : 'bg-line'
                    )}
                  />
                ))}
              </span>
              <span className="font-semibold tabular-nums text-ink">
                {buyRating}/100
              </span>
            </div>
          )}
        </div>
      )}

      {profit && (
        <div className="rounded-[12px] bg-paper border border-line p-3 space-y-0.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">
            Profit potential &amp; buy note
          </div>
          <p className="text-[15px] leading-[22px] text-ink break-words">{profit}</p>
        </div>
      )}

      {platform && (
        <p className="text-[15px] leading-[22px] text-ink-2">
          Recommended platform: <strong className="text-ink">{platform}</strong>
        </p>
      )}

      {/* Comparable listings · eBay asking prices */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 pt-1">
          <span>Comparable listings · eBay asking prices</span>
        </div>

        {compList.length > 0 ? (
          <div className="divide-y divide-line">
            {compList.map((comp) => (
              <div
                key={comp.id}
                className={cn(
                  'py-2.5 flex items-start justify-between gap-3',
                  comp.excluded && 'opacity-60'
                )}
              >
                <div className="min-w-0 flex-1">
                  {comp.url ? (
                    <a
                      href={comp.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[14px] font-medium text-ink hover:underline inline-flex items-start gap-1 max-w-full"
                    >
                      <span className="line-clamp-2 break-words">{comp.title}</span>
                      <ExternalLink className="size-3.5 shrink-0 mt-0.5 text-ink-3" />
                    </a>
                  ) : (
                    <div className="text-[14px] font-medium text-ink line-clamp-2 break-words">
                      {comp.title}
                    </div>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">
                    <span className="rounded-[4px] bg-sunken px-1.5 py-0.5 font-semibold text-ink-2">
                      {comp.source}
                    </span>
                    {comp.condition && <span>{comp.condition}</span>}
                    {comp.excluded && comp.exclude_reason && (
                      <span>· Excluded: {comp.exclude_reason}</span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0 font-semibold tabular-nums text-[15px] text-ink">
                  ${Number(comp.price).toFixed(0)}{' '}
                  <span className="text-[11px] font-medium text-ink-3">{comp.currency}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[14px] text-ink-3">No stored comparable listings yet.</p>
        )}
      </div>

      {/* Google Search Grounding Sources */}
      {latestResult?.groundingSources && latestResult.groundingSources.length > 0 && (
        <div className="pt-1">
          <button
            type="button"
            aria-expanded={sourcesOpen}
            aria-controls="research-grounding-sources"
            onClick={() => setSourcesOpen((v) => !v)}
            className="min-h-[44px] -ml-2 px-2 inline-flex items-center gap-1.5 text-[14px] font-semibold text-forest hover:underline cursor-pointer"
          >
            View {latestResult.groundingSources.length}{' '}
            {latestResult.groundingSources.length === 1 ? 'source' : 'sources'}
            <ChevronDown
              aria-hidden
              className={cn('size-4 transition-transform duration-150', sourcesOpen && 'rotate-180')}
            />
          </button>
          {sourcesOpen && (
          <ul id="research-grounding-sources" className="space-y-1.5 pt-1">
            {latestResult.groundingSources.map((src, idx) => (
              <li key={`${src.url}-${idx}`} className="text-[14px]">
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-forest hover:underline inline-flex items-center gap-1 max-w-full"
                >
                  <span className="truncate">{src.title || src.url}</span>
                  <ExternalLink className="size-3.5 shrink-0" />
                </a>
              </li>
            ))}
          </ul>
          )}
        </div>
      )}

      {/* Background & maker notes — visible preview + "more" (never collapsed <details>) */}
      {bgNotes && (
        <div className="rounded-[12px] bg-paper border border-line p-3.5 space-y-1.5">
          <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2">
            Background &amp; maker notes
          </div>
          <p className="text-[15px] leading-[22px] text-ink-2 whitespace-pre-wrap break-words">
            {bgPreview}
          </p>
          {needsTruncation && (
            <button
              type="button"
              onClick={() => setBackgroundExpanded((v) => !v)}
              className="min-h-[44px] px-2 -ml-2 text-[14px] font-semibold text-forest hover:underline inline-flex items-center cursor-pointer"
            >
              {backgroundExpanded ? 'Show less' : 'more'}
            </button>
          )}
        </div>
      )}

      {latestResult && (
        <p className="text-[12px] text-ink-3 pt-1">
          {latestResult.mode === 'detailed' ? 'Detailed' : 'Fast'} ·{' '}
          {latestResult.model_used} ·{' '}
          {new Date(latestResult.finished_at).toLocaleString()}
        </p>
      )}
    </div>
  );
}
