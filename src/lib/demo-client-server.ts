import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEMO_USER_EMAIL, DEMO_USER_ID } from './demo-mode';
import {
  deleteDemoFiles,
  executeDemoQuery,
  executeDemoRpc,
  getDemoFile,
  putDemoFile,
  resolveDemoStorageUrl,
  type DemoQuery,
  type DemoQueryResult,
} from './demo-store';

/** Server-side Supabase-compatible client backed by the in-memory demo store. */
class DemoServerQueryBuilder implements PromiseLike<DemoQueryResult> {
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
    return Promise.resolve(executeDemoQuery(this.query)).then(onfulfilled, onrejected);
  }
  catch<TResult = never>(onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null) {
    return Promise.resolve(executeDemoQuery(this.query)).catch(onrejected);
  }
  finally(onfinally?: (() => void) | null) {
    return Promise.resolve(executeDemoQuery(this.query)).finally(onfinally);
  }
}

export function createDemoServerClient(): SupabaseClient {
  const client = {
    auth: {
      async getUser() {
        return { data: { user: { id: DEMO_USER_ID, email: DEMO_USER_EMAIL } }, error: null };
      },
      async getSession() {
        return {
          data: { session: { user: { id: DEMO_USER_ID, email: DEMO_USER_EMAIL } } },
          error: null,
        };
      },
      async signOut() {
        return { error: null };
      },
    },
    from(table: string) {
      return new DemoServerQueryBuilder(table);
    },
    async rpc(fn: string, args?: Record<string, unknown>) {
      return executeDemoRpc(fn, args ?? {});
    },
    storage: {
      from() {
        return {
          async createSignedUploadUrl(path: string) {
            return {
              data: {
                signedUrl: `/api/demo/object?key=${encodeURIComponent(path)}`,
                path,
                token: 'demo',
              },
              error: null,
            };
          },
          async createSignedUrls(paths: string[]) {
            return {
              data: paths.map((path) => ({ path, signedUrl: resolveDemoStorageUrl(path), error: null })),
              error: null,
            };
          },
          async upload(path: string, body: Buffer | Uint8Array, opts: { contentType: string }) {
            putDemoFile(path, Buffer.from(body), opts.contentType);
            return { data: { path }, error: null };
          },
          async download(path: string) {
            const file = getDemoFile(path);
            if (!file) return { data: null, error: { message: 'Object not found' } };
            return { data: new Blob([new Uint8Array(file.buf)], { type: file.type }), error: null };
          },
          async remove(paths: string[]) {
            deleteDemoFiles(paths);
            return { data: null, error: null };
          },
        };
      },
    },
  };
  return client as unknown as SupabaseClient;
}
