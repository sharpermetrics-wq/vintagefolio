// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@/lib/types';

const api = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), update: vi.fn(), single: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: api.push, refresh: api.refresh }) }));
vi.mock('@/lib/supabase/client', () => ({ isSupabaseConfigured: () => true, createClient: () => ({ from: () => ({ update: api.update }) }) }));
vi.mock('@/lib/use-research-runner', () => ({ useResearchRunner: () => ({ isRunning: false, startResearch: vi.fn(), getLatestJobForItem: () => null }) }));
vi.mock('./ResearchResultView', () => ({ ResearchResultView: () => null }));
vi.mock('./PostReadyPhotos', () => ({ PostReadyPhotos: () => null }));
import { ItemDetailClient } from './ItemDetailClient';

const WORKSPACE = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' } as const;

const item = { id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Chair', description: '', date_listed: '2026-01-01', purchase_price: 5, asking_price: 100, status: 'unsold', storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '', photos: [] } as InventoryItem;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
const status = () => host.querySelector('span[role=status]')?.textContent?.trim();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  api.update.mockReturnValue({ eq: () => ({ select: () => ({ single: api.single }) }) });
  act(() => root.render(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} userEmail="user@example.com" />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('item save feedback', () => {
  it('starts idle instead of claiming the record is saved', () => {
    expect(status()).toBe('Ready');
    expect(host.textContent).not.toContain('Changes saved');
  });

  it('shows pending on both save buttons, then a timed success badge and toast', async () => {
    vi.useFakeTimers();
    let resolve!: (value: { data: InventoryItem; error: null }) => void;
    api.single.mockReturnValue(new Promise((r) => { resolve = r; }));
    await act(async () => { button('Save changes')!.click(); });
    expect(status()).toBe('Saving…');
    expect(button('Saving…')?.disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update.mock.calls[0][0]).toMatchObject({ title: 'Chair', asking_price: 100 });

    await act(async () => {
      resolve({ data: { ...item, asking_price: 120 }, error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(status()).toContain('Saved');
    expect(host.textContent).toContain('Changes saved');
    expect(api.refresh).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(2600); });
    expect(status()).toBe('Ready');
    expect(host.textContent).not.toContain('Changes saved');
  });

  it('keeps the error badge and offers retry when the backend rejects the save', async () => {
    api.single.mockResolvedValue({ data: null, error: { message: 'Permission denied' } });
    await act(async () => { button('Save changes')!.click(); });
    expect(status()).toBe('Not saved · Retry');
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Permission denied');
    expect(button('Retry')?.disabled).toBe(false);
    expect(api.refresh).not.toHaveBeenCalled();

    let resolve!: (value: { data: InventoryItem; error: null }) => void;
    api.single.mockReturnValue(new Promise((r) => { resolve = r; }));
    await act(async () => { button('Retry')!.click(); });
    expect(status()).toBe('Saving…');
    await act(async () => { resolve({ data: item, error: null }); });
    expect(status()).toContain('Saved');
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('does not fire a second save while the first is in flight', async () => {
    let resolve!: (value: { data: InventoryItem; error: null }) => void;
    api.single.mockReturnValue(new Promise((r) => { resolve = r; }));
    await act(async () => {
      button('Save changes')!.click();
      button('Save changes')!.click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(api.update).toHaveBeenCalledTimes(1);
    await act(async () => { button('Saving…')!.click(); });
    expect(api.update).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ data: item, error: null }); });
  });
});
