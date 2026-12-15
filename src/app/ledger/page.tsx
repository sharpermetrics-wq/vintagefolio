import { AppShell } from '@/components/AppShell';
import { LedgerClient } from '@/components/LedgerClient';
import { getPageSession } from '@/lib/auth-server';
import { fetchInventoryItems } from '@/lib/inventory-server';

export const dynamic = 'force-dynamic';

export default async function LedgerPage() {
  const session = await getPageSession();
  const items = await fetchInventoryItems(session.ledgerId, { full: true });

  return (
    <AppShell userEmail={session.user?.email} workspaceName={session.workspace.name}>
      <LedgerClient items={items} currency={session.workspace.currency} />
    </AppShell>
  );
}
