// Embedded-Postgres harness that emulates the Supabase pieces the VintageFolio
// migration depends on (roles, auth.*, storage.*), so tenancy/RLS can be tested offline.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const MIGRATIONS_DIR = path.join(__dirname, '../../supabase/migrations');
export const MIGRATION = path.join(MIGRATIONS_DIR, '20261201000001_vintagefolio_v1.sql');
export const MIGRATION_S2 = path.join(MIGRATIONS_DIR, '20261202000001_vintagefolio_s2.sql');

const SUPABASE_STUBS = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
grant create on schema public to service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$
  select auth.jwt() ->> 'role' $$;

create schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id), name text not null, owner uuid
);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

export type Claims = { sub: string; email: string; role?: string };

export async function startDb(migrations: string[] = [MIGRATION]) {
  const dir = mkdtempSync(path.join('/var/tmp', 'vf-pg-'));
  const port = 55000 + Math.floor(Math.random() * 1000);
  const pg = new EmbeddedPostgres({
    databaseDir: dir, user: 'postgres', password: 'postgres', port,
    persistent: false, onLog: () => {}, onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('vf');
  const client = pg.getPgClient('vf');
  await client.connect();
  await client.query(SUPABASE_STUBS);
  // Supabase-style default privileges must exist before tables are created so the
  // migration's explicit revokes (ledgers, photo_jobs, credit_events) take effect.
  await client.query(`alter default privileges in schema public
    grant select, insert, update, delete on tables to authenticated;
    alter default privileges in schema public grant all on tables to service_role;`);
  for (const file of migrations) await client.query(readFileSync(file, 'utf8'));

  /** Run `fn` inside a transaction impersonating a JWT (rolled back unless commit). */
  async function as<T>(claims: Claims | 'service', fn: () => Promise<T>, commit = true): Promise<T> {
    await client.query('begin');
    try {
      if (claims === 'service') {
        await client.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
        await client.query('set local role service_role');
      } else {
        const c = { role: 'authenticated', ...claims };
        await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(c)]);
        await client.query('set local role authenticated');
      }
      const out = await fn();
      await client.query(commit ? 'commit' : 'rollback');
      return out;
    } catch (e) {
      await client.query('rollback');
      throw e;
    }
  }

  async function stop() {
    await client.end().catch(() => {});
    await pg.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }

  return { client, as, stop };
}
