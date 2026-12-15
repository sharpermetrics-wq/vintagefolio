import { SourcingClient } from '@/components/SourcingClient';
import { getPageSession } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';

export default async function SourcingPage() {
  const session = await getPageSession();

  return (
    <SourcingClient
      ledgerId={session.ledgerId}
      workspace={session.workspace}
      scanCredits={session.ledger?.scan_credits ?? null}
      userEmail={session.user?.email}
    />
  );
}
