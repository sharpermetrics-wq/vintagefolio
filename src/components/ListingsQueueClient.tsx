'use client';

import Link from 'next/link';
import { ArrowRight, Tag } from 'lucide-react';
import { filterListingsQueue } from '@/lib/listings';
import type { InventoryItem } from '@/lib/types';
import { HangTag } from './HangTag';
import { AestheticLabel } from './AestheticLabel';
import { visibleCover } from '@/lib/visible-photos';

interface ListingsQueueClientProps {
  items: InventoryItem[];
}

export function ListingsQueueClient({ items }: ListingsQueueClientProps) {
  const queue = filterListingsQueue(items);

  return (
    <div className="py-5 lg:py-8 space-y-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="font-display text-[26px] lg:text-[32px] font-medium text-ink">
            Listings queue
          </h1>
          <p className="text-[14px] text-ink-3 mt-0.5">
            Researched items not yet listed anywhere, oldest first.
          </p>
        </div>
        <span className="text-[14px] font-medium text-ink-2 tabular-nums">
          {queue.length} {queue.length === 1 ? 'item' : 'items'} ready
        </span>
      </header>

      {queue.length === 0 ? (
        <div className="rounded-[20px] bg-surface p-10 text-center shadow-e1 border border-line space-y-3">
          <div className="mx-auto size-12 rounded-full bg-forest-tint text-forest flex items-center justify-center">
            <Tag className="size-6" strokeWidth={1.75} />
          </div>
          <h2 className="font-display text-[22px] font-medium text-ink">
            Everything researched is listed
          </h2>
          <p className="text-[14px] text-ink-3 max-w-md mx-auto">
            Items appear here once they have completed AI research and have not been marked live on any platform yet.
          </p>
          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[8px] bg-forest hover:bg-forest-2 active:opacity-70 text-white text-[15px] font-medium"
            >
              Back to inventory
            </Link>
          </div>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {queue.map((item) => {
            const cover = visibleCover(item.photos);
            return (
              <li key={item.id}>
                <Link
                  href={`/item/${item.id}/listings`}
                  className="flex items-center gap-3.5 p-3.5 rounded-[16px] bg-surface shadow-e1 hover:shadow-e2 border border-line/70 transition-shadow group"
                >
                  <div className="size-16 rounded-[10px] bg-sunken overflow-hidden shrink-0">
                    {cover?.thumb_url ?? cover?.signed_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={cover.thumb_url ?? cover.signed_url}
                        alt={item.title || item.item_number}
                        className="size-full object-cover"
                      />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <HangTag code={item.item_number} />
                      <AestheticLabel aesthetic={item.assigned_aesthetic} />
                    </div>
                    <div className="font-semibold text-[16px] text-ink truncate">
                      {item.title || item.description || 'Untitled item'}
                    </div>
                    <div className="text-[13px] text-ink-3 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                      <span>Listed {item.date_listed}</span>
                      {item.analysis_estimated_price && (
                        <span>Est. {item.analysis_estimated_price}</span>
                      )}
                      {item.asking_price != null && (
                        <span>Ask ${item.asking_price}</span>
                      )}
                    </div>
                  </div>
                  <ArrowRight
                    className="size-5 text-ink-3 group-hover:text-forest group-hover:translate-x-0.5 transition-all shrink-0"
                    strokeWidth={1.75}
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
