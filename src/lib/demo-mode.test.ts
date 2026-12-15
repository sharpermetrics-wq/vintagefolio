import { afterEach, describe, expect, it } from 'vitest';
import { DEMO_LEDGER_ID, isDemoMode } from './demo-mode';
import { buildDemoListingDrafts, buildDemoResearchResult, buildDemoSourcingResult } from './demo-ai';
import {
  DEMO_STORAGE_PREFIX,
  executeDemoQuery,
  executeDemoRpc,
  resetDemoStore,
  resolveDemoStorageUrl,
  type DemoQuery,
} from './demo-store';
import type { InventoryItem } from './types';
import { DEMO_WORKSPACE_DEFAULT } from './demo-mode';

afterEach(() => {
  delete process.env.DEMO_MODE;
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
});

describe('demo mode flag', () => {
  it('is off when neither env var is set (normal mode unchanged)', () => {
    expect(isDemoMode()).toBe(false);
  });

  it('is on when DEMO_MODE=1 or NEXT_PUBLIC_DEMO_MODE=1', () => {
    process.env.DEMO_MODE = '1';
    expect(isDemoMode()).toBe(true);
    delete process.env.DEMO_MODE;
    process.env.NEXT_PUBLIC_DEMO_MODE = '1';
    expect(isDemoMode()).toBe(true);
  });

  it('maps seeded photo keys to /demo/ and uploaded keys to the object route', () => {
    expect(resolveDemoStorageUrl(`${DEMO_STORAGE_PREFIX}teak-sideboard-1.png`)).toBe('/demo/teak-sideboard-1.png');
    expect(resolveDemoStorageUrl(`${DEMO_LEDGER_ID}/item-1/orig-abc.jpg`)).toBe(
      `/api/demo/object?key=${encodeURIComponent(`${DEMO_LEDGER_ID}/item-1/orig-abc.jpg`)}`
    );
  });
});

describe('demo store', () => {
  it('seeds an unsold inventory and sold history for Maple & Pine Vintage', () => {
    resetDemoStore();
    const base: DemoQuery = {
      table: 'items',
      action: 'select',
      filters: [
        { kind: 'eq', column: 'ledger_id', value: DEMO_LEDGER_ID },
        { kind: 'eq', column: 'is_draft', value: false },
        { kind: 'is', column: 'deleted_at', value: null },
      ],
      orders: [],
      select: 'id,status,sold_date,sold_price',
    };
    const all = executeDemoQuery(base);
    expect(all.error).toBeNull();
    const rows = all.data as { status: string; sold_date: string | null }[];
    expect(rows.length).toBeGreaterThanOrEqual(14);
    expect(rows.filter((r) => r.status === 'sold').length).toBeGreaterThanOrEqual(4);
    expect(rows.filter((r) => r.status !== 'sold').length).toBeGreaterThanOrEqual(10);

    const ledger = executeDemoQuery({
      table: 'ledgers',
      action: 'select',
      filters: [{ kind: 'eq', column: 'id', value: DEMO_LEDGER_ID }],
      orders: [],
      single: 'maybeSingle',
    }).data as Record<string, unknown>;
    expect(ledger.name).toBe('Maple & Pine Vintage');
    expect(ledger.currency).toBe('CAD');
    expect(ledger.ebay_marketplace).toBe('EBAY_CA');
  });

  it('supports insert defaults, filters, updates and the sold-vault OR filter', () => {
    resetDemoStore();
    const insert = executeDemoQuery({
      table: 'items',
      action: 'insert',
      filters: [],
      orders: [],
      values: { ledger_id: DEMO_LEDGER_ID, title: 'Demo Test Item', is_draft: false },
      select: 'id,title,ledger_id',
      single: 'single',
    });
    expect(insert.error).toBeNull();
    const inserted = insert.data as Record<string, unknown>;
    expect(inserted.title).toBe('Demo Test Item');
    expect(typeof inserted.id).toBe('string');

    const update = executeDemoQuery({
      table: 'items',
      action: 'update',
      filters: [{ kind: 'eq', column: 'id', value: inserted.id }],
      orders: [],
      values: { asking_price: 99 },
      select: 'id,asking_price',
      single: 'single',
    });
    expect((update.data as Record<string, unknown>).asking_price).toBe(99);

    const sold = executeDemoQuery({
      table: 'items',
      action: 'select',
      filters: [
        { kind: 'eq', column: 'ledger_id', value: DEMO_LEDGER_ID },
        { kind: 'eq', column: 'is_draft', value: false },
        { kind: 'is', column: 'deleted_at', value: null },
        { kind: 'or', expression: 'status.eq.sold,and(sold_date.not.is.null,sold_price.not.is.null)' },
      ],
      orders: [],
      select: 'id,status',
    });
    const soldRows = sold.data as { status?: string }[];
    expect(soldRows.length).toBeGreaterThan(0);
    expect(soldRows.every((r) => r.status === 'sold')).toBe(true);
  });

  it('handles listing draft RPCs and credit metering', () => {
    resetDemoStore();
    const item = executeDemoQuery({
      table: 'items',
      action: 'select',
      filters: [{ kind: 'eq', column: 'item_number', value: 'MP-1014' }],
      orders: [],
      single: 'single',
    }).data as Record<string, unknown>;
    const drafts = { tone: 'warm', marketplace: { title: 'New', body: 'Body', fields: [] } };
    const saved = executeDemoRpc('save_listing_drafts', {
      p_item_id: item.id,
      p_ledger_id: DEMO_LEDGER_ID,
      p_expected: item.listing_drafts ?? {},
      p_drafts: drafts,
    });
    expect(saved.error).toBeNull();
    expect(saved.data).toBe(true);
    const reread = executeDemoQuery({
      table: 'items',
      action: 'select',
      filters: [{ kind: 'eq', column: 'id', value: item.id }],
      orders: [],
      single: 'single',
    }).data as Record<string, unknown>;
    expect((reread.listing_drafts as { tone: string }).tone).toBe('warm');

    const consumed = executeDemoRpc('consume_ledger_credit', {
      p_ledger_id: DEMO_LEDGER_ID,
      p_kind: 'scan',
      p_amount: 1,
    });
    expect(consumed.data).toBe(true);
    const ledger = executeDemoQuery({
      table: 'ledgers',
      action: 'select',
      filters: [{ kind: 'eq', column: 'id', value: DEMO_LEDGER_ID }],
      orders: [],
      single: 'single',
    }).data as Record<string, unknown>;
    expect(Number(ledger.scan_credits)).toBe(47);
  });
});

describe('demo AI canned results', () => {
  const item = {
    id: 'item-1',
    ledger_id: DEMO_LEDGER_ID,
    item_number: 'MP-1014',
    title: 'Danish Teak Credenza Sideboard',
    description: '',
    asking_price: 1450,
    purchase_price: 620,
    assigned_aesthetic: 'Mid-Century Modern',
  } as unknown as InventoryItem;

  it('returns realistic research with CAD pricing, 0–100 rating and eBay.ca comps', () => {
    const result = buildDemoResearchResult(item, 'detailed', DEMO_WORKSPACE_DEFAULT);
    expect(result.estimatedPrice).toContain('CAD');
    expect(result.rating).toBeGreaterThanOrEqual(70);
    expect(result.rating).toBeLessThanOrEqual(100);
    expect(result.ebayComps.length).toBeGreaterThanOrEqual(3);
    expect(result.groundingSources.length).toBeGreaterThan(0);
  });

  it('produces Warm / Collector / Short drafts for all three platforms', () => {
    const warm = buildDemoListingDrafts(item, 'warm', ['marketplace', 'ebay', 'etsy'], DEMO_WORKSPACE_DEFAULT);
    const collector = buildDemoListingDrafts(item, 'collector', ['marketplace', 'ebay', 'etsy'], DEMO_WORKSPACE_DEFAULT);
    const short = buildDemoListingDrafts(item, 'short', ['marketplace', 'ebay', 'etsy'], DEMO_WORKSPACE_DEFAULT);
    for (const d of [warm, collector, short]) {
      expect(d.marketplace?.body.length).toBeGreaterThan(20);
      expect(d.ebay?.title.length).toBeGreaterThan(10);
      expect(d.etsy?.tags?.length).toBeGreaterThan(5);
    }
    expect(warm.marketplace?.body).not.toBe(collector.marketplace?.body);
    expect((short.marketplace?.body ?? '').length).toBeLessThan((warm.marketplace?.body ?? '').length);
  });

  it('returns tailored sourcing results for known queries', () => {
    const pyrex = buildDemoSourcingResult('vintage pyrex bowls', DEMO_WORKSPACE_DEFAULT);
    expect(pyrex.title.toLowerCase()).toContain('pyrex');
    expect(pyrex.estimatedLikely).toBeGreaterThan(100);
    const generic = buildDemoSourcingResult('brass wall sconce', DEMO_WORKSPACE_DEFAULT);
    expect(generic.ebayComps.length).toBeGreaterThan(2);
  });
});
