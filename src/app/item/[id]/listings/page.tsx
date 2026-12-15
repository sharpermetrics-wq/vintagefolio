import { notFound } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { ListingGeneratorClient } from '@/components/ListingGeneratorClient';
import { getPageSession } from '@/lib/auth-server';
import { fetchInventoryItemById } from '@/lib/inventory-server';

export const dynamic = 'force-dynamic';

export default async function ItemListingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getPageSession();
  const item = await fetchInventoryItemById(session.ledgerId, id);
  if (!item) {
    notFound();
  }

  return (
    <AppShell userEmail={session.user?.email} workspaceName={session.workspace.name}>
      <ListingGeneratorClient
        initialItem={item}
        userEmail={session.user?.email}
        ledgerId={session.ledgerId}
        workspace={session.workspace}
        coverCredits={session.ledger?.cover_credits ?? 0}
      />
    </AppShell>
  );
}
