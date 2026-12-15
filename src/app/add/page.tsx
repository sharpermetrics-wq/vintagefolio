import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { AddTabs } from '@/components/AddTabs';
import { PhotoStagingClient } from '@/components/PhotoStagingClient';
import { getPageSession } from '@/lib/auth-server';
import { fetchStagingData } from '@/lib/staging-server';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { countWaitingBatchDrafts } from '@/lib/batch-load';

export const dynamic = 'force-dynamic';

interface AddItemPageProps {
  searchParams: Promise<{ staging?: string; manual?: string; tab?: string }>;
}

export default async function AddItemPage({ searchParams }: AddItemPageProps) {
  const session = await getPageSession();

  const [{ staging, tab }, stagingData] = await Promise.all([
    searchParams,
    fetchStagingData(session.ledgerId, session.workspace.sku_prefix),
  ]);
  const waitingBatch = isSupabaseConfigured() && session.ledgerId
    ? await countWaitingBatchDrafts(await createClient(), session.ledgerId)
    : 0;

  const isStaging = staging === '1';

  return (
    <AppShell
      userEmail={session.user?.email}
      workspaceName={session.workspace.name}
      initialStagedCount={stagingData.stagedPhotos.length}
    >
      {isStaging ? (
        <div>
          <div className="pt-4 lg:pt-6 flex justify-end">
            <Link
              href="/add"
              className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken px-3.5 inline-flex items-center text-[14px] font-medium text-ink"
            >
              Back to Add item
            </Link>
          </div>
          <PhotoStagingClient
            initialStagedPhotos={stagingData.stagedPhotos}
            initialStagedItems={stagingData.stagedItems}
            initialNextItemNumber={stagingData.nextItemNumber}
            userEmail={session.user?.email}
            isConfigured={session.isConfigured}
            ledgerId={session.ledgerId}
            workspace={session.workspace}
          />
        </div>
      ) : (
        <AddTabs
          suggestedItemNumber={stagingData.nextItemNumber}
          userEmail={session.user?.email}
          stagedCount={stagingData.stagedPhotos.length}
          showStagingLink
          initialTab={tab === 'batch' ? 'batch' : 'single'}
          initialWaitingCount={waitingBatch}
          ledgerId={session.ledgerId}
          workspace={session.workspace}
        />
      )}
    </AppShell>
  );
}
