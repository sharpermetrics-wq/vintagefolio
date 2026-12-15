import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';
import {
  DEFAULT_WORKSPACE,
  LEDGER_SETTINGS_COLUMNS,
  normalizeLedger,
  toWorkspaceContext,
  type LedgerSettings,
  type WorkspaceContext,
} from '@/lib/workspace';

export interface SessionUser {
  id: string;
  email: string;
}

export interface WorkspaceSession {
  isConfigured: boolean;
  user: SessionUser | null;
  ledgerId: string | null;
  ledger: LedgerSettings | null;
}

export interface RequiredSession {
  user: SessionUser;
  ledgerId: string;
  ledger: LedgerSettings;
}

/**
 * Resolves the signed-in user and their private workspace. `ensure_ledger_membership()`
 * auto-provisions a ledger on first login (or claims a pending invite), so every
 * authenticated user always lands in exactly one tenant.
 */
export const getWorkspaceSession = cache(async (): Promise<WorkspaceSession> => {
  if (!isSupabaseConfigured()) {
    return { isConfigured: false, user: null, ledgerId: null, ledger: null };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !user.email) {
    return { isConfigured: true, user: null, ledgerId: null, ledger: null };
  }

  const sessionUser = { id: user.id, email: user.email.toLowerCase() };
  const { data: ledgerId, error: membershipError } = await supabase.rpc('ensure_ledger_membership');
  if (membershipError || typeof ledgerId !== 'string') {
    console.error('ensure_ledger_membership failed:', membershipError?.message ?? 'no ledger id');
    return { isConfigured: true, user: sessionUser, ledgerId: null, ledger: null };
  }

  const { data: ledgerRow, error: ledgerError } = await supabase
    .from('ledgers')
    .select(LEDGER_SETTINGS_COLUMNS)
    .eq('id', ledgerId)
    .maybeSingle();
  if (ledgerError || !ledgerRow) {
    console.error('Workspace lookup failed:', ledgerError?.message ?? 'not found');
    return { isConfigured: true, user: sessionUser, ledgerId: null, ledger: null };
  }

  return {
    isConfigured: true,
    user: sessionUser,
    ledgerId,
    ledger: normalizeLedger(ledgerRow as Record<string, unknown>),
  };
});

/** Pages & server actions: guarantees a user + workspace or redirects to /login. */
export async function requireSession(): Promise<RequiredSession> {
  const session = await getWorkspaceSession();
  if (!session.user) redirect('/login');
  if (!session.ledgerId || !session.ledger) {
    throw new Error('Your VintageFolio workspace could not be loaded. Please refresh and try again.');
  }
  return { user: session.user, ledgerId: session.ledgerId, ledger: session.ledger };
}

/** Route handlers: same as requireSession() but returns null instead of redirecting. */
export async function getRouteSession(): Promise<RequiredSession | null> {
  const session = await getWorkspaceSession();
  if (!session.user || !session.ledgerId || !session.ledger) return null;
  return { user: session.user, ledgerId: session.ledgerId, ledger: session.ledger };
}

export interface PageSession {
  isConfigured: boolean;
  user: SessionUser | null;
  /** Empty string only in unconfigured local/demo mode. */
  ledgerId: string;
  ledger: LedgerSettings | null;
  workspace: WorkspaceContext;
}

/**
 * Server Components: redirects signed-out visitors to /login and resolves the
 * workspace. Unconfigured local/demo mode renders with an empty ledger.
 */
export async function getPageSession(): Promise<PageSession> {
  const session = await getWorkspaceSession();
  if (!session.isConfigured) {
    return { isConfigured: false, user: null, ledgerId: '', ledger: null, workspace: DEFAULT_WORKSPACE };
  }
  if (!session.user) redirect('/login');
  if (!session.ledgerId || !session.ledger) {
    throw new Error('Your VintageFolio workspace could not be loaded. Please refresh and try again.');
  }
  return {
    isConfigured: true,
    user: session.user,
    ledgerId: session.ledgerId,
    ledger: session.ledger,
    workspace: toWorkspaceContext(session.ledger),
  };
}
