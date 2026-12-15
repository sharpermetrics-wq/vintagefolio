import 'server-only';
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { isDemoMode } from '@/lib/demo-mode';
import { createDemoServerClient } from '@/lib/demo-client-server';

/**
 * Service-role Supabase client for server routes ONLY.
 *
 * Job lifecycle RPCs (claim/finish research + cover jobs, refund_ledger_credit,
 * insert_cover_photo) are executable by service_role alone, so a signed-in user
 * cannot fail their own in-flight job and self-refund. service_role bypasses RLS and
 * membership checks: every caller MUST first verify, with the user's session client,
 * that the job/item/photo belongs to session.ledgerId.
 */
export function createAdminClient(): SupabaseClient {
  if (typeof window !== 'undefined') {
    throw new Error('createAdminClient() must never run in the browser');
  }
  if (isDemoMode()) {
    return createDemoServerClient();
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('Server is missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  }
  return createSupabaseClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
