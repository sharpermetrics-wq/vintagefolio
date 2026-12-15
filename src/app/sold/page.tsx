import { AppShell } from '@/components/AppShell';
import { InventoryBoard } from '@/components/InventoryBoard';
import { getPageSession } from '@/lib/auth-server';
import { fetchInventoryItems } from '@/lib/inventory-server';

export const dynamic = 'force-dynamic';

export default async function SoldPage() {
  const session = await getPageSession();
  const items = await fetchInventoryItems(session.ledgerId, { soldVault: true });
  return (
    <AppShell userEmail={session.user?.email} workspaceName={session.workspace.name}>
      <InventoryBoard
        initialItems={items}
        isConfigured={session.isConfigured}
        currency={session.workspace.currency}
        mode="sold-vault"
      />
    </AppShell>
  );
}
