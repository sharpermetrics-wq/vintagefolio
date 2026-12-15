// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@/lib/types';

const api = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), update: vi.fn(), eq: vi.fn(), select: vi.fn(), configured: true }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: api.push, refresh: api.refresh }) }));
vi.mock('@/lib/supabase/client', () => ({ isSupabaseConfigured: () => api.configured, createClient: () => ({ from: () => ({ update: api.update }) }) }));
vi.mock('@/lib/use-research-runner', () => ({ useResearchRunner: () => ({ isRunning: false, startResearch: vi.fn(), getLatestJobForItem: () => null }) }));
vi.mock('./ResearchResultView', () => ({ ResearchResultView: () => null }));
vi.mock('./PostReadyPhotos', () => ({ PostReadyPhotos: () => null }));
import { ItemDetailClient } from './ItemDetailClient';

const WORKSPACE = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' } as const;

const item = { id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Chair', description: '', date_listed: '2026-01-01', purchase_price: 5, asking_price: 100, status: 'unsold', storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '', photos: [] } as InventoryItem;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks(); api.configured = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  api.update.mockReturnValue({ eq: api.eq });
  act(() => root.render(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} userEmail="user@example.com" />));
  act(() => button('Delete item').click());
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('item soft delete', () => {
  it('keeps the dialog open and shows an error when the backend rejects the update', async () => {
    const response = { data: null, error: { message: 'Permission denied' } };
    api.eq.mockReturnValue(Object.assign(Promise.resolve(response), { select: api.select.mockResolvedValue(response) }));
    await act(async () => { button('Delete').click(); });
    expect(api.push).not.toHaveBeenCalled();
    expect(host.querySelector('[role=alertdialog]')).not.toBeNull();
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Permission denied');
  });
  it('does not navigate when the update affects zero rows', async () => {
    api.eq.mockReturnValue({ select: api.select.mockResolvedValue({ data: [], error: null }) });
    await act(async () => { button('Delete').click(); });
    expect(api.push).not.toHaveBeenCalled();
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Could not confirm deletion');
  });
  it('locks delete and cancel while pending, then navigates only on a confirmed matching row', async () => {
    let resolve!: (value: { data: { id: string }[]; error: null }) => void;
    const pending = new Promise<{ data: { id: string }[]; error: null }>(r => { resolve = r; });
    api.eq.mockReturnValue({ select: api.select.mockReturnValue(pending) });
    act(() => { button('Delete').click(); button('Delete').click(); });
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(button('Deleting…').disabled).toBe(true);
    expect(button('Cancel').disabled).toBe(true);
    expect(api.push).not.toHaveBeenCalled();
    await act(async () => { resolve({ data: [{ id: '1' }], error: null }); await pending; });
    expect(api.eq).toHaveBeenCalledWith('id', '1');
    expect(api.select).toHaveBeenCalledWith('id');
    expect(api.push).toHaveBeenCalledWith('/');
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });
  it('shows a network error and permits retry', async () => {
    api.eq.mockReturnValue({ select: api.select.mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValueOnce({ data: [{ id: '1' }], error: null }) });
    await act(async () => { button('Delete').click(); });
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Network unavailable');
    expect(api.push).not.toHaveBeenCalled();
    await act(async () => { button('Delete').click(); });
    expect(api.push).toHaveBeenCalledWith('/');
  });
});
