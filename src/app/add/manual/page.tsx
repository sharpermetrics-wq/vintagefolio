import { AppShell } from '@/components/AppShell';
import { AddItemForm } from '@/components/AddItemForm';
import { getPageSession } from '@/lib/auth-server';
import { fetchInventoryItems } from '@/lib/inventory-server';
import { computeNextItemNumber } from '@/lib/staging';

export const dynamic = 'force-dynamic';

export default async function ManualAddItemPage() {
  const session = await getPageSession();
  const items = await fetchInventoryItems(session.ledgerId);
  const suggestedItemNumber = computeNextItemNumber(
    items.map((i) => i.item_number),
    session.workspace.sku_prefix,
  );

  return (
    <AppShell userEmail={session.user?.email} workspaceName={session.workspace.name}>
      <AddItemForm
        suggestedItemNumber={suggestedItemNumber}
        userEmail={session.user?.email}
        ledgerId={session.ledgerId}
        workspace={session.workspace}
      />
    </AppShell>
  );
}
