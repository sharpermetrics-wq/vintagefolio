'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { matchHeadline, type DupeMatch } from '@/lib/dupes';

interface DuplicateBannerProps {
  matches: DupeMatch[];
  /** storage_path -> signed URL */
  thumbUrls: Record<string, string>;
  onDismiss: (match: DupeMatch) => void;
  onDiscard?: () => void;
  discarding?: boolean;
  discardLabel?: string;
}

/** Amber, non-blocking warning. Never prevents adding; "Not a duplicate" hides it. */
export function DuplicateBanner({
  matches,
  thumbUrls,
  onDismiss,
  onDiscard,
  discarding = false,
  discardLabel = 'Discard this one',
}: DuplicateBannerProps) {
  if (matches.length === 0) return null;
  return (
    <div role="status" className="space-y-2">
      {matches.map((m) => {
        const thumb = m.thumbPath ? thumbUrls[m.thumbPath] : undefined;
        return (
          <div
            key={m.key}
            className="rounded-[12px] border border-warn/30 bg-warn-tint p-3 text-[14px] text-ink"
          >
            <div className="flex items-start gap-3">
              <div className="size-14 shrink-0 rounded-[8px] overflow-hidden bg-sunken border border-line flex items-center justify-center">
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb} alt={`${m.itemNumber} thumbnail`} className="h-full w-full object-cover" />
                ) : (
                  <AlertTriangle className="size-5 text-warn" aria-hidden />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-warn">
                  <AlertTriangle className="size-3.5 inline -mt-0.5 mr-1" aria-hidden />
                  {matchHeadline(m)}
                </p>
                <p className="truncate text-ink-2">{m.title || 'Untitled'}</p>
                <p className="text-[12px] text-ink-3 tabular-nums">
                  {m.kind === 'photo'
                    ? `Photo match (${m.distance ?? '?'}/64 bits apart)`
                    : `Title match ${Math.round((m.score ?? 0) * 100)}%`}
                  {m.status === 'sold' ? ' · sold: may just be a re-buy' : ''}
                </p>
                <Link
                  href={`/item/${m.itemId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex min-h-[44px] items-center text-[14px] font-medium text-forest underline underline-offset-2"
                >
                  Open {m.itemNumber} in a new tab
                </Link>
              </div>
            </div>
            <div className="mt-1 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onDismiss(m)}
                className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface px-3.5 text-[14px] font-medium text-ink hover:bg-sunken cursor-pointer"
              >
                Not a duplicate
              </button>
              {onDiscard && (
                <button
                  type="button"
                  disabled={discarding}
                  onClick={onDiscard}
                  className="min-h-[44px] rounded-[8px] border border-crit/30 bg-surface px-3.5 text-[14px] font-medium text-crit hover:bg-paper cursor-pointer disabled:opacity-60"
                >
                  {discarding ? 'Discarding…' : discardLabel}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
