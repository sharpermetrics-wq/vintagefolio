import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { computeNextItemNumber } from '@/lib/staging';
import { attachSignedUrls } from '@/lib/photo-urls';
import {
  InventoryItem,
  ItemPhoto,
  StagedPhoto,
} from '@/lib/types';

export interface StagingPageData {
  stagedPhotos: StagedPhoto[];
  stagedItems: InventoryItem[];
  nextItemNumber: string;
}

export async function fetchStagingData(ledgerId: string, skuPrefix: string): Promise<StagingPageData> {
  if (!isSupabaseConfigured() || !ledgerId) {
    return {
      stagedPhotos: [],
      stagedItems: [],
      nextItemNumber: computeNextItemNumber([], skuPrefix),
    };
  }

  const supabase = await createClient();

  const [
    { data: stagedRows },
    { data: stagedItemRows },
    { data: allItemNumbers },
  ] = await Promise.all([
    supabase
      .from('staged_photos')
      .select('*')
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null)
      .order('captured_at', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('items')
      .select('*')
      .eq('ledger_id', ledgerId)
      .eq('staged', true)
      .eq('is_draft', false)
      .is('deleted_at', null)
      .order('created_at', { ascending: true }),
    supabase
      .from('items')
      .select('item_number')
      .eq('ledger_id', ledgerId)
      .eq('is_draft', false)
      .is('deleted_at', null),
  ]);

  const stagedPhotosList = (stagedRows ?? []) as StagedPhoto[];
  const itemsList = (stagedItemRows ?? []) as InventoryItem[];
  const itemIds = itemsList.map((i) => i.id);

  let itemPhotosList: ItemPhoto[] = [];
  if (itemIds.length > 0) {
    const { data: photoRows } = await supabase
      .from('item_photos')
      .select('*')
      .in('item_id', itemIds)
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true });
    itemPhotosList = (photoRows ?? []) as ItemPhoto[];
  }

  const [signedStaged, signedItemPhotos] = await Promise.all([
    attachSignedUrls(supabase, ledgerId, stagedPhotosList),
    attachSignedUrls(supabase, ledgerId, itemPhotosList),
  ]);

  const photosByItem = new Map<string, ItemPhoto[]>();
  for (const p of signedItemPhotos) {
    const list = photosByItem.get(p.item_id) ?? [];
    list.push(p);
    photosByItem.set(p.item_id, list);
  }

  const nextItemNumber = computeNextItemNumber(
    (allItemNumbers ?? []).map((r) => r.item_number),
    skuPrefix
  );

  return {
    stagedPhotos: signedStaged,
    stagedItems: itemsList.map((item) => ({
      ...item,
      listed_on: Array.isArray(item.listed_on) ? item.listed_on : [],
      photos: photosByItem.get(item.id) ?? [],
    })),
    nextItemNumber,
  };
}
