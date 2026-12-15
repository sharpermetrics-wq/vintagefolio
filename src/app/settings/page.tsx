import type { Metadata } from 'next';
import { AppShell } from '@/components/AppShell';
import { SettingsClient } from '@/components/SettingsClient';
import { getPageSession } from '@/lib/auth-server';
import { fetchInventoryItems } from '@/lib/inventory-server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const session = await getPageSession();
  const items = await fetchInventoryItems(session.ledgerId, { full: true });

  let isOwner = false;
  if (session.isConfigured && session.user && session.ledgerId) {
    const supabase = await createClient();
    const { data } = await supabase
      .from('ledger_members')
      .select('role')
      .eq('ledger_id', session.ledgerId)
      .eq('user_id', session.user.id)
      .maybeSingle();
    isOwner = data?.role === 'owner';
  }

  return (
    <AppShell userEmail={session.user?.email} workspaceName={session.workspace.name}>
      <SettingsClient
        items={items}
        userEmail={session.user?.email}
        isConfigured={session.isConfigured}
        isOwner={isOwner}
        workspace={session.workspace}
        plan={session.ledger?.plan ?? 'free'}
        scanCredits={session.ledger?.scan_credits ?? 0}
        coverCredits={session.ledger?.cover_credits ?? 0}
      />
    </AppShell>
  );
}
