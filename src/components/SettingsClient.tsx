'use client';

import { useActionState } from 'react';
import { Database, Download, FileJson, Gauge, Store } from 'lucide-react';
import type { InventoryItem } from '@/lib/types';
import { itemsToCsv, itemsToJsonBackup } from '@/lib/ledger';
import { saveWorkspaceSettings, type SaveSettingsState } from '@/lib/settings-actions';
import { CURRENCIES, EBAY_MARKETPLACES, type WorkspaceContext, type WorkspacePlan } from '@/lib/workspace';

interface SettingsClientProps {
  items: InventoryItem[];
  userEmail?: string | null;
  isConfigured: boolean;
  isOwner: boolean;
  workspace: WorkspaceContext;
  plan: WorkspacePlan;
  scanCredits: number;
  coverCredits: number;
}

const PLAN_LABELS: Record<WorkspacePlan, string> = { free: 'Free', starter: 'Starter', pro: 'Pro' };
const MARKETPLACE_LABELS: Record<string, string> = { EBAY_CA: 'eBay Canada (eBay.ca)', EBAY_US: 'eBay US (eBay.com)' };

function downloadFile(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const inputClass =
  'w-full min-h-[44px] rounded-[8px] border border-line bg-paper px-3 text-[16px] text-ink placeholder:text-ink-3 disabled:opacity-60';
const labelClass = 'block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1.5';

export function SettingsClient({
  items,
  userEmail,
  isConfigured,
  isOwner,
  workspace,
  plan,
  scanCredits,
  coverCredits,
}: SettingsClientProps) {
  const [state, formAction, pending] = useActionState<SaveSettingsState, FormData>(
    saveWorkspaceSettings,
    { ok: false }
  );
  const dateStr = new Date().toISOString().slice(0, 10);
  const canEdit = isConfigured && isOwner;

  return (
    <div className="py-4 lg:py-6 max-w-2xl space-y-5">
      <h1 className="font-display text-[28px] leading-[34px] font-medium text-ink">Settings</h1>

      <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-4">
        <div className="flex items-center gap-2">
          <Store className="size-5 text-forest" />
          <h2 className="text-[17px] font-semibold text-ink">Shop</h2>
        </div>
        {!canEdit && (
          <p className="text-[14px] text-ink-3">
            {isConfigured ? 'Only the workspace owner can change shop settings.' : 'Connect Supabase to edit shop settings.'}
          </p>
        )}
        <form action={formAction} className="grid gap-4 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className={labelClass}>Shop name</span>
            <input name="name" required maxLength={80} defaultValue={workspace.name} disabled={!canEdit} className={inputClass} />
          </label>
          <label className="sm:col-span-2">
            <span className={labelClass}>Location</span>
            <input
              name="location_label"
              maxLength={80}
              defaultValue={workspace.location_label}
              placeholder="City, region"
              disabled={!canEdit}
              className={inputClass}
            />
          </label>
          <label>
            <span className={labelClass}>Currency</span>
            <select name="currency" defaultValue={workspace.currency} disabled={!canEdit} className={inputClass}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelClass}>eBay marketplace</span>
            <select name="ebay_marketplace" defaultValue={workspace.ebay_marketplace} disabled={!canEdit} className={inputClass}>
              {EBAY_MARKETPLACES.map((m) => (
                <option key={m} value={m}>{MARKETPLACE_LABELS[m] ?? m}</option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelClass}>SKU prefix</span>
            <input
              name="sku_prefix"
              required
              maxLength={8}
              pattern="[A-Za-z0-9]{1,8}"
              defaultValue={workspace.sku_prefix}
              disabled={!canEdit}
              className={`${inputClass} font-mono uppercase`}
            />
            <span className="mt-1 block text-[12px] text-ink-3">New items are numbered {workspace.sku_prefix}-001, {workspace.sku_prefix}-002…</span>
          </label>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={!canEdit || pending}
              className="min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white px-4 text-[15px] font-medium disabled:opacity-50 cursor-pointer"
            >
              {pending ? 'Saving…' : 'Save settings'}
            </button>
            <span role="status" aria-live="polite" className="text-[14px]">
              {state.error ? <span className="text-crit">{state.error}</span> : state.ok ? <span className="text-pos">Saved</span> : null}
            </span>
          </div>
        </form>
      </section>

      <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-3">
        <div className="flex items-center gap-2">
          <Gauge className="size-5 text-forest" />
          <h2 className="text-[17px] font-semibold text-ink">Plan &amp; credits</h2>
        </div>
        <dl className="grid grid-cols-3 gap-px bg-line rounded-[12px] overflow-hidden text-center">
          <div className="bg-paper p-3">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">Plan</dt>
            <dd className="mt-0.5 font-display text-[20px] text-ink">{PLAN_LABELS[plan]}</dd>
          </div>
          <div className="bg-paper p-3">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">Scan credits</dt>
            <dd data-testid="scan-credits" className="mt-0.5 font-display text-[20px] tabular-nums text-ink">{scanCredits}</dd>
          </div>
          <div className="bg-paper p-3">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">Cover credits</dt>
            <dd data-testid="cover-credits" className="mt-0.5 font-display text-[20px] tabular-nums text-ink">{coverCredits}</dd>
          </div>
        </dl>
        <p className="text-[13px] text-ink-3">
          Each research or sourcing scan uses one scan credit; failed scans are refunded. Listing copy is always free.
        </p>
        {userEmail && <p className="text-[13px] text-ink-3">Signed in as {userEmail}</p>}
      </section>

      <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-3">
        <div className="flex items-center gap-2">
          <Database className="size-5 text-forest" />
          <h2 className="text-[17px] font-semibold text-ink">Export data</h2>
        </div>
        <p className="text-[14px] text-ink-2">
          Download your inventory and ledger ({items.length} items) as a spreadsheet, or a full JSON backup.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <button
            type="button"
            onClick={() =>
              downloadFile(itemsToCsv(items, workspace.currency), `vintagefolio-ledger-${dateStr}.csv`, 'text/csv;charset=utf-8')
            }
            className="min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white px-4 text-[14px] font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="size-4" />
            Download CSV
          </button>
          <button
            type="button"
            onClick={() => downloadFile(itemsToJsonBackup(items), `vintagefolio-backup-${dateStr}.json`, 'application/json')}
            className="min-h-[44px] rounded-[8px] border border-line-strong bg-paper hover:bg-sunken px-4 text-[14px] font-medium text-ink inline-flex items-center gap-2 cursor-pointer"
          >
            <FileJson className="size-4" />
            JSON backup
          </button>
        </div>
      </section>
    </div>
  );
}
