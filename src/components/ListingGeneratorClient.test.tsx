// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ListingGeneratorClient } from './ListingGeneratorClient';
import type { InventoryItem, ListingDrafts } from '@/lib/types';

const api = vi.hoisted(() => ({ db: vi.fn(), fetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/lib/supabase/client', () => ({ isSupabaseConfigured: () => true, createClient: api.db }));
const item: InventoryItem = {
  id: 'item', ledger_id: 'ledger', item_number: 'VF-1', title: 'Chair', description: '',
  date_listed: '2026-01-01', purchase_price: 5, asking_price: 20, status: 'unsold',
  storage_location: '', condition_notes: '', listed_on: [], created_at: '', updated_at: '',
  photos: [{ id: 'photo', item_id: 'item', ledger_id: 'ledger', storage_path: 'chair.jpg', sort_order: 0, is_cover: true, kind: 'original', created_at: '' }],
  listing_drafts: {
    marketplace: { title: 'Chair', body: 'Oak chair', fields: [] },
    ebay: { title: 'Wooden chair', body: 'Solid oak', fields: [] },
    etsy: { title: 'Vintage chair', body: 'Vintage oak', fields: [], tags: ['oak'] },
  },
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let row: ListingDrafts;
const transport = vi.fn<typeof fetch>();
const db = createClient('https://test.invalid', 'fake-key', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: transport },
});
const writes = () => transport.mock.calls.filter(([input]) => String(input).endsWith('/rpc/save_listing_drafts'));
let beforePatch: () => void | Promise<void>;
let failPatch: boolean;
let rewriteRecord: { token: string; before: ListingDrafts } | null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.resetAllMocks();
  row = structuredClone(item.listing_drafts!);
  beforePatch = () => {};
  failPatch = false;
  rewriteRecord = null;
  // Exercise the real supabase-js builder against an isolated HTTP transport.
  transport.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://test.invalid');
    if (url.pathname === '/rest/v1/rpc/save_listing_drafts') {
      expect(url.search).toBe('');
      expect(init?.method).toBe('POST');
      const args = JSON.parse(String(init?.body));
      expect(args).toMatchObject({ p_item_id: 'item', p_ledger_id: 'ledger' });
      await beforePatch();
      if (failPatch) return Response.json({ message: 'save failed' }, { status: 500 });
      if (JSON.stringify(args.p_expected) !== JSON.stringify(row)) return Response.json(false);
      row = args.p_drafts;
      rewriteRecord = null;
      return Response.json(true);
    }
    if (url.pathname === '/rest/v1/rpc/undo_listing_rewrite') {
      const { p_token, p_platform } = JSON.parse(String(init?.body));
      if (!rewriteRecord || p_token !== rewriteRecord.token) return Response.json(false);
      row = { ...row, [p_platform]: rewriteRecord.before[p_platform as keyof ListingDrafts] };
      rewriteRecord = null;
      return Response.json(true);
    }
    expect(url.pathname).toBe('/rest/v1/items');
    expect(url.searchParams.get('id')).toBe('eq.item');
    expect(url.searchParams.get('ledger_id')).toBe('eq.ledger');
    return Response.json({ listing_drafts: row, listing_rewrite: rewriteRecord });
  });
  api.db.mockReturnValue(db);
  api.fetch.mockImplementation(async (_url, init) => Response.json({ job: init?.method === 'POST' ? { id: 'job', status: 'queued' } : null }, { status: init?.method === 'POST' ? 202 : 200 }));
  vi.stubGlobal('fetch', api.fetch);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const WORKSPACE = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' } as const;
const render = (value = item) => act(async () => root.render(<ListingGeneratorClient initialItem={value} userEmail="owner@example.com" ledgerId="ledger" workspace={WORKSPACE} />));
const field = (label = 'Description') => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
const change = (value: string, label?: string) => act(async () => {
  const input = field(label);
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const blurField = (label = 'Description') => act(async () => {
  const input = field(label);
  input.focus();
  input.blur();
});

it('saves large Unicode snapshots and edits without putting them in a URL', async () => {
  const original = '椅子 🪑 café e\u0301\n'.repeat(20);
  row.marketplace!.body = original;
  await render({ ...item, listing_drafts: structuredClone(row) });
  await change(`${original}— 改订`);
  await blurField();
  expect(row.marketplace!.body).toBe(`${original}— 改订`);
  expect(writes()).toHaveLength(1);
  expect(writes()[0][1]?.body).toContain('椅子 🪑');
});

const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);

it.each(['restore', 'stale-before', 'changed-in-flight', 'remote-after', 'local-after'] as const)('guards rewrite Undo: %s', async (scenario) => {
  const defaultFetch = api.fetch.getMockImplementation()!;
  api.fetch.mockImplementation(async (url, init) => {
    if (url === '/api/listings/enqueue') return Response.json({ job: { id: 'rewrite' } });
    if (url === '/api/listings/run') {
      if (scenario === 'changed-in-flight') row.marketplace!.title = 'Edit during generation';
      rewriteRecord = { token: 'generation-1', before: structuredClone(row) };
      row = { ...row, marketplace: { ...row.marketplace!, body: 'Rewrite' }, generated_at: 'new' };
      return Response.json({ drafts: row });
    }
    return defaultFetch(url, init);
  });
  await render();
  if (scenario === 'stale-before') row.marketplace!.body = 'Unseen pre-rewrite edit';
  await act(async () => button('Rewrite')!.click());
  expect(field().value).toBe('Rewrite');
  if (scenario === 'stale-before' || scenario === 'changed-in-flight') {
    expect(button('Undo rewrite')).toBeUndefined();
    return;
  }
  if (scenario === 'remote-after') {
    rewriteRecord = null;
    row.marketplace!.title = 'Post-rewrite remote edit';
  }
  if (scenario === 'local-after') await change('Post-rewrite local edit');
  if (scenario === 'local-after') expect(button('Undo rewrite')).toBeUndefined();
  else await act(async () => button('Undo rewrite')!.click());
  expect(row.marketplace!.body).toBe(scenario === 'restore' ? 'Oak chair' : 'Rewrite');
  expect(field().value).toBe(scenario === 'restore' ? 'Oak chair' : scenario === 'local-after' ? 'Post-rewrite local edit' : 'Rewrite');
  if (scenario === 'remote-after') expect(row.marketplace!.title).toBe('Post-rewrite remote edit');
});

it.each([
  ['run', 'edit'], ['claimed-elsewhere', 'edit'], ['claimed-elsewhere', 'undo'],
] as const)('handles a %s rewrite followed by %s without re-saving generated copy', async (path, action) => {
  vi.useFakeTimers();
  try {
    const generated: ListingDrafts = { ...row, marketplace: { ...row.marketplace!, body: 'Server rewrite' }, engine: 'deepseek', generated_at: 'new' };
    const job = { id: 'rewrite', status: 'done', result: generated };
    const defaultFetch = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (url, init) => {
      if (url === '/api/listings/enqueue') return Response.json({ job: { id: 'rewrite', status: 'queued' } });
      if (url === '/api/listings/run' && path === 'claimed-elsewhere') return Response.json({ job, claimed: false });
      if (url === '/api/listings/run' || String(url).startsWith('/api/research/status?')) {
        rewriteRecord = { token: 'generation-1', before: structuredClone(row) };
        row = structuredClone(generated);
        return Response.json({ jobs: [job], drafts: generated });
      }
      return defaultFetch(url, init);
    });
    await render();
    const rewrite = [...host.querySelectorAll('button')].find(b => b.textContent === 'Rewrite')!;
    await act(async () => rewrite.click());
    if (path === 'claimed-elsewhere') await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(field().value).toBe('Server rewrite');
    if (action === 'undo') {
      await act(async () => button('Undo rewrite')!.click());
      expect(row.marketplace!.body).toBe('Oak chair');
      expect(field().value).toBe('Oak chair');
      expect(writes()).toHaveLength(0);
      return;
    }
    // A later human edit is saved normally, never re-saved as generated copy.
    await change('Human edit after rewrite');
    await blurField();
    expect(row.marketplace!.body).toBe('Human edit after rewrite');
    expect(writes()).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it('auto-generates all three channel drafts once on mount under StrictMode', async () => {
  const generated: ListingDrafts = {
    tone: 'warm',
    marketplace: { title: 'Walnut Turntable', body: 'Warm marketplace copy', fields: [] },
    ebay: { title: 'Walnut Belt-Drive Turntable', body: 'Collector eBay copy', fields: [] },
    etsy: { title: 'Vintage Walnut Turntable', body: 'Etsy story copy', fields: [], tags: ['walnut', 'turntable'] },
  };
  const calls: string[] = [];
  const defaultFetch = api.fetch.getMockImplementation()!;
  api.fetch.mockImplementation(async (url, init) => {
    calls.push(`${init?.method ?? 'GET'} ${String(url)}`);
    if (url === '/api/listings/enqueue') {
      expect(JSON.parse(String(init?.body))).toMatchObject({ itemId: 'item', platform: 'all' });
      return Response.json({ job: { id: 'auto', status: 'queued' } });
    }
    if (url === '/api/listings/run') {
      row = structuredClone(generated);
      return Response.json({ drafts: generated, job: { id: 'auto', status: 'done', result: generated }, claimed: true });
    }
    return defaultFetch(url, init);
  });
  const withoutDrafts = { ...item, listing_drafts: undefined };
  await act(async () => {
    root.render(
      <React.StrictMode>
        <ListingGeneratorClient initialItem={withoutDrafts} userEmail="owner@example.com" ledgerId="ledger" workspace={WORKSPACE} />
      </React.StrictMode>
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
  });
  expect(calls.filter((c) => c === 'POST /api/listings/enqueue')).toHaveLength(1);
  expect(calls).toContain('POST /api/listings/run');
  expect(field('Description').value).toBe('Warm marketplace copy');
  expect(row.ebay?.body).toBe('Collector eBay copy');
  expect(row.etsy?.body).toBe('Etsy story copy');
});
