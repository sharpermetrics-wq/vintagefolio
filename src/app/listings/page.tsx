import { AppShell } from '@/components/AppShell';
import { ListingsQueueClient } from '@/components/ListingsQueueClient';
import { getPageSession } from '@/lib/auth-server';
import { fetchInventoryItems } from '@/lib/inventory-server';

export const dynamic = 'force-dynamic';

export default async function ListingsQueuePage() {
  const session = await getPageSession();
  const items = await fetchInventoryItems(session.ledgerId);

  return (
    <AppShell userEmail={session.user?.email} workspaceName={session.workspace.name}>
      <ListingsQueueClient items={items} />
    </AppShell>
  );
}
