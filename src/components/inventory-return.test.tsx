// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '@/lib/types';

vi.mock('next/link', () => ({ default: ({ children, onNavigate, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { onNavigate?: () => void }) => <a {...props} onClick={(event) => { event.preventDefault(); onNavigate?.(); }}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }) }));
vi.mock('@/lib/use-research-runner', () => ({ useResearchRunner: () => ({ isRunning: false, startResearch: vi.fn(), getLatestJobForItem: () => null }) }));
vi.mock('./ResearchResultView', () => ({ ResearchResultView: () => null }));
import { InventoryBoard } from './InventoryBoard';
import { ItemDetailClient } from './ItemDetailClient';

const WORKSPACE = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' } as const;

const item = { id: '1', ledger_id: 'ledger', item_number: 'VF-1', title: 'Chair', description: '', date_listed: '2026-01-01', purchase_price: 5, asking_price: 100, status: 'unsold', storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '', photos: [] } as InventoryItem;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, '', '/');
  window.sessionStorage.clear();
  Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
  window.scrollTo = vi.fn((x: number | ScrollToOptions = 0, y?: number) => { Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: typeof x === 'number' ? y : x.top }); }) as typeof window.scrollTo;
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { fn(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const board = () => <InventoryBoard initialItems={[item]} isConfigured={false} />;
const show = (node: React.ReactNode) => act(() => root.render(node));

describe('return from item detail', () => {
  it('restores the inventory query, grouping and scroll after the in-app back link', () => {
    show(board());
    const input = host.querySelector('input[type=search]') as HTMLInputElement;
    act(() => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; setter.call(input, 'Chair'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const oldest = [...host.querySelectorAll('button')].find(b => b.textContent === 'Oldest')!;
    act(() => oldest.click());
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 900 });
    act(() => (host.querySelector('a[href="/item/1"]') as HTMLAnchorElement).click());
    window.history.pushState(null, '', '/item/1');
    show(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} />);
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
    const back = host.querySelector('a[aria-label="Back to inventory"]') as HTMLAnchorElement;
    act(() => back.click());
    window.history.pushState(null, '', '/');
    show(board());
    expect((host.querySelector('input[type=search]') as HTMLInputElement).value).toBe('Chair');
    expect([...host.querySelectorAll('button')].find(b => b.textContent === 'Oldest')?.getAttribute('aria-pressed')).toBe('true');
    expect(window.scrollY).toBe(900);
  });
  it('restores a filtered inventory on a browser-back-style remount, once only', () => {
    show(board());
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('All'))!.click());
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 630 });
    act(() => (host.querySelector('a[href="/item/1"]') as HTMLAnchorElement).click());
    window.history.pushState(null, '', '/item/1');
    show(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} />);
    window.history.replaceState(null, '', '/');
    show(board());
    expect([...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('All'))?.getAttribute('aria-pressed')).toBe('true');
    expect(window.scrollY).toBe(630);
    show(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} />);
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
    show(board());
    expect([...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('Unsold'))?.getAttribute('aria-pressed')).toBe('true');
    expect(window.scrollY).toBe(0);
  });
  it('returns from a sold item to Sold Vault with its query, sort and scroll', () => {
    const sold = { ...item, status: 'sold', sold_date: '2026-01-03', sold_price: 70 } as InventoryItem;
    const vault = () => <InventoryBoard initialItems={[sold]} isConfigured={false} mode="sold-vault" />;
    window.history.replaceState(null, '', '/sold');
    show(vault());
    const input = host.querySelector('input[type=search]') as HTMLInputElement;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Chair'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const select = host.querySelector('select')!;
    act(() => { select.value = 'highest'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 420 });
    act(() => (host.querySelector('a[href="/item/1"]') as HTMLAnchorElement).click());
    window.history.pushState(null, '', '/item/1');
    show(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={sold} />);
    expect(host.querySelector('a[aria-label="Back to Sold Vault"]')?.getAttribute('href')).toBe('/sold');
    window.history.pushState(null, '', '/sold');
    show(vault());
    expect((host.querySelector('input[type=search]') as HTMLInputElement).value).toBe('Chair');
    expect(host.querySelector('select')?.value).toBe('highest');
    expect(window.scrollY).toBe(420);
  });
  it('defaults direct item visits to inventory', () => {
    window.history.replaceState(null, '', '/item/1');
    show(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={item} />);
    const back = host.querySelector('a[aria-label="Back to inventory"]');
    expect(back?.getAttribute('href')).toBe('/');
    expect(back?.classList.contains('lg:size-10')).toBe(false);
    expect(back?.classList.contains('active:opacity-70')).toBe(true);
  });
  it('does not apply a Sold Vault snapshot to inventory or a later vault visit', () => {
    const sold = { ...item, status: 'sold', sold_date: '2026-01-03', sold_price: 70 } as InventoryItem;
    const vault = () => <InventoryBoard initialItems={[sold]} isConfigured={false} mode="sold-vault" />;
    show(vault());
    const select = host.querySelector('select')!;
    act(() => { select.value = 'highest'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => (host.querySelector('a[href="/item/1"]') as HTMLAnchorElement).click());
    show(<ItemDetailClient ledgerId="ledger" workspace={WORKSPACE} initialItem={sold} />);
    show(board());
    expect([...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('Unsold'))?.getAttribute('aria-pressed')).toBe('true');
    show(vault());
    expect(host.querySelector('select')?.value).toBe('newest');
  });
});
