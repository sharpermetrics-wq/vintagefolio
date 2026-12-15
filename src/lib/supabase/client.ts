import { createBrowserClient } from '@supabase/ssr';
import { isDemoMode } from '@/lib/demo-mode';
import { createDemoBrowserClient } from '@/lib/demo-client-browser';

export function isSupabaseConfigured(): boolean {
  if (isDemoMode()) return true;
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function createClient() {
  if (isDemoMode()) {
    return createDemoBrowserClient();
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error(
      process.env.NODE_ENV === 'production'
        ? 'Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY in production.'
        : 'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.'
    );
  }

  return createBrowserClient(url, key);
}
