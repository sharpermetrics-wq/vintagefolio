'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { waitingText } from '@/lib/batch-review';
import { AddItemForm } from './AddItemForm';
import { BatchAddClient } from './BatchAddClient';
import type { WorkspaceContext } from '@/lib/workspace';

interface AddTabsProps {
  suggestedItemNumber: string;
  userEmail?: string | null;
  stagedCount?: number;
  showStagingLink?: boolean;
  initialTab?: 'single' | 'batch';
  /** Batch drafts already waiting for review (server-counted). */
  initialWaitingCount: number;
  ledgerId: string;
  workspace: WorkspaceContext;
}

type Tab = 'single' | 'batch';

export function AddTabs({
  suggestedItemNumber,
  userEmail,
  stagedCount,
  showStagingLink,
  initialTab = 'single',
  initialWaitingCount,
  ledgerId,
  workspace,
}: AddTabsProps) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [waiting, setWaiting] = useState(initialWaitingCount);

  const select = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'batch') url.searchParams.set('tab', 'batch');
    else url.searchParams.delete('tab');
    window.history.replaceState(null, '', url);
  };

  const tabClass = (active: boolean) =>
    cn(
      'flex-1 min-h-[44px] rounded-[8px] px-4 text-[15px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer',
      active ? 'bg-forest text-white' : 'text-ink-2 hover:bg-sunken'
    );

  return (
    <div className="max-w-2xl">
      <div className="pt-4 lg:pt-6">
        <div role="tablist" aria-label="Add mode" className="flex gap-1 rounded-[12px] border border-line bg-surface p-1">
          <button
            type="button"
            role="tab"
            id="tab-single"
            aria-selected={tab === 'single'}
            aria-controls="panel-single"
            onClick={() => select('single')}
            className={tabClass(tab === 'single')}
          >
            Single
          </button>
          <button
            type="button"
            role="tab"
            id="tab-batch"
            aria-selected={tab === 'batch'}
            aria-controls="panel-batch"
            onClick={() => select('batch')}
            className={tabClass(tab === 'batch')}
          >
            Batch
            {waiting > 0 && (
              <span className="rounded-full bg-brass text-white px-2 py-0.5 text-[12px] font-semibold tabular-nums leading-none">
                {waiting}
              </span>
            )}
          </button>
        </div>
        {tab === 'single' && waiting > 0 && (
          <button
            type="button"
            onClick={() => select('batch')}
            className="mt-3 w-full min-h-[44px] rounded-[12px] bg-brass-tint px-3.5 text-left text-[14px] font-medium text-brass-ink cursor-pointer"
          >
            {waitingText(waiting)} — open Batch ›
          </button>
        )}
      </div>

      {/* Single stays mounted (hidden) so a half-filled form survives a tab switch. */}
      <div role="tabpanel" id="panel-single" aria-labelledby="tab-single" hidden={tab !== 'single'}>
        <AddItemForm
          suggestedItemNumber={suggestedItemNumber}
          userEmail={userEmail}
          ledgerId={ledgerId}
          workspace={workspace}
          stagedCount={stagedCount}
          showStagingLink={showStagingLink}
        />
      </div>
      {tab === 'batch' && (
        <div role="tabpanel" id="panel-batch" aria-labelledby="tab-batch" className="pt-4">
          <BatchAddClient
            userEmail={userEmail}
            ledgerId={ledgerId}
            workspace={workspace}
            onWaitingChange={setWaiting}
          />
        </div>
      )}
    </div>
  );
}
