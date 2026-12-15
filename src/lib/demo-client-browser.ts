'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import { DEMO_USER_EMAIL, DEMO_USER_ID } from './demo-mode';
import type { DemoFilter, DemoQuery, DemoQueryResult } from './demo-store';

async function demoRequest(body: unknown): Promise<DemoQueryResult> {
  try {
    const res = await fetch('/api/demo/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { data: null, error: { message: text || `Demo request failed (${res.status})` } };
    }
    return (await res.json()) as DemoQueryResult;
  } catch (err) {
    return { data: null, error: { message: err instanceof Error ? err.message : 'Demo request failed' } };
  }
}

/** Browser Supabase-compatible client that forwards queries to /api/demo/db. */
class DemoBrowserQueryBuilder implements PromiseLike<DemoQueryResult> {
  private query: DemoQuery;

  constructor(table: string) {
    this.query = { table, action: 'select', filters: [], orders: [] };
  }

  select(columns = '*', options?: { count?: 'exact'; head?: boolean }) {
    this.query.select = columns;
    if (options?.count) this.query.count = options.count;
    if (options?.head) this.query.head = options.head;
    return this;
  }
  insert(values: Record<string, unknown> | Record<string, unknown>[]) {
    this.query.action = 'insert';
    this.query.values = values;
    return this;
  }
  update(values: Record<string, unknown>) {
    this.query.action = 'update';
    this.query.values = values;
    return this;
  }
  delete() {
    this.query.action = 'delete';
    return this;
  }
  upsert(values: Record<string, unknown> | Record<string, unknown>[]) {
    return this.insert(values);
  }
  eq(column: string, value: unknown) {
    this.query.filters.push({ kind: 'eq', column, value });
    return this;
  }
  neq(column: string, value: unknown) {
    this.query.filters.push({ kind: 'neq', column, value });
    return this;
  }
  in(column: string, values: unknown[]) {
    this.query.filters.push({ kind: 'in', column, values: (values ?? []).slice() });
    return this;
  }
  is(column: string, value: unknown) {
    this.query.filters.push({ kind: 'is', column, value });
    return this;
  }
  not(column: string, op: string, value: unknown) {
    this.query.filters.push({ kind: 'not', column, op, value });
    return this;
  }
  or(expression: string) {
    this.query.filters.push({ kind: 'or', expression });
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.query.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }
  limit(count: number) {
    this.query.limit = count;
    return this;
  }
  range(from: number, to: number) {
    this.query.range = [from, to];
    return this;
  }
  single() {
    this.query.single = 'single';
    return this;
  }
  maybeSingle() {
    this.query.single = 'maybeSingle';
    return this;
  }
  overrideTypes() {
    return this;
  }
  then<TResult1 = DemoQueryResult, TResult2 = never>(
    onfulfilled?: ((value: DemoQueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
  catch<TResult = never>(onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null) {
    return this.execute().catch(onrejected);
  }
  finally(onfinally?: (() => void) | null) {
    return this.execute().finally(onfinally);
  }
  private execute(): Promise<DemoQueryResult> {
    return demoRequest({ kind: 'query', query: this.query });
  }
}

export function createDemoBrowserClient(): SupabaseClient {
  const client = {
    auth: {
      async getUser() {
        return { data: { user: { id: DEMO_USER_ID, email: DEMO_USER_EMAIL } }, error: null };
      },
      async signOut() {
        return { error: null };
      },
    },
    from(table: string) {
      return new DemoBrowserQueryBuilder(table);
    },
    async rpc(fn: string, args?: Record<string, unknown>) {
      return demoRequest({ kind: 'rpc', fn, args: args ?? {} });
    },
  };
  return client as unknown as SupabaseClient;
}

export type { DemoFilter };
