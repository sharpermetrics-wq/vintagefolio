import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { isItemSold } from '@/lib/ledger';
import { attachSignedUrls } from '@/lib/photo-urls';
import {
  CompListing,
  InventoryItem,
  ItemPhoto,
  ResearchJob,
} from '@/lib/types';

// Keep background: legacy items can qualify for the listings queue on this field alone.
const INVENTORY_LIST_COLUMNS = [
  'id', 'ledger_id', 'item_number', 'title', 'description', 'date_listed',
  'purchase_price', 'asking_price', 'sold_date', 'sold_price', 'sold_platform', 'status',
  'storage_location', 'condition_notes', 'listed_on', 'assigned_aesthetic',
  'analysis_background', 'analysis_estimated_price', 'analysis_rating',
  'created_at', 'updated_at', 'deleted_at', 'staged', 'is_draft',
] as const satisfies readonly (keyof InventoryItem)[];

type InventoryListRow = Pick<InventoryItem, (typeof INVENTORY_LIST_COLUMNS)[number]>;
export type InventoryListItem = InventoryListRow & { photos: ItemPhoto[] };

export function fetchInventoryItems(ledgerId: string, options: { soldVault?: boolean; full: true }): Promise<InventoryItem[]>;
export function fetchInventoryItems(ledgerId: string, options?: { soldVault?: boolean; full?: false }): Promise<InventoryListItem[]>;
export async function fetchInventoryItems(ledgerId: string, options?: { soldVault?: boolean; full?: boolean }): Promise<InventoryListItem[]> {
  if (!isSupabaseConfigured() || !ledgerId) return [];

  const supabase = await createClient();
  const columns = options?.full ? '*' : INVENTORY_LIST_COLUMNS.join(',');
  let query = supabase.from('items').select(columns).eq('ledger_id', ledgerId).is('deleted_at', null);
  // Drafts never count anywhere (Inventory, Sold Vault, Ledger) so revenue totals agree.
  query = query.eq('is_draft', false);
  if (options?.soldVault) {
    query = query.or('status.eq.sold,and(sold_date.not.is.null,sold_price.not.is.null)');
  }
  const ordered = query.order('date_listed', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: true });
  let items: InventoryListRow[] = [];
  if (options?.soldVault) {
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await ordered.range(offset, offset + pageSize - 1)
        .overrideTypes<InventoryListRow[], { merge: false }>();
      if (error || !data) { if (error) console.error('fetchInventoryItems failed:', error.message); return []; }
      items.push(...data);
      if (data.length < pageSize) break;
    }
  } else {
    const { data, error } = await ordered.overrideTypes<InventoryListRow[], { merge: false }>();
    if (error || !data) { if (error) console.error('fetchInventoryItems failed:', error.message); return []; }
    items = data;
  }

  const itemIds = items.map((i) => i.id);
  if (itemIds.length === 0) return [];

  let photos: ItemPhoto[] = [];
  if (options?.soldVault) {
    // Keep PostgREST URLs bounded as the vault grows.
    for (let start = 0; start < itemIds.length; start += 100) {
      const photoQuery = supabase.from('item_photos').select('*').in('item_id', itemIds.slice(start, start + 100))
        .is('deleted_at', null).order('sort_order', { ascending: true }).order('id', { ascending: true });
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await photoQuery.range(offset, offset + 499);
        if (error || !data) break;
        photos.push(...data as ItemPhoto[]);
        if (data.length < 500) break;
      }
    }
  } else {
    const { data } = await supabase.from('item_photos').select('*').in('item_id', itemIds)
      .is('deleted_at', null).order('sort_order', { ascending: true });
    photos = (data ?? []) as ItemPhoto[];
  }

  // Batch sign cover & gallery photo URLs (grids render thumb_url, detail views signed_url).
  const signedPhotos = await attachSignedUrls(supabase, ledgerId, photos);
  const photosByItem = new Map<string, ItemPhoto[]>();
  for (const p of signedPhotos) {
    const list = photosByItem.get(p.item_id) ?? [];
    list.push(p);
    photosByItem.set(p.item_id, list);
  }

  return items.map((item) => ({
    ...item,
    listed_on: Array.isArray(item.listed_on) ? item.listed_on : [],
    photos: photosByItem.get(item.id) ?? [],
  }));
}

export async function fetchInventoryItemById(ledgerId: string, id: string): Promise<InventoryItem | null> {
  if (!isSupabaseConfigured() || !ledgerId) return null;

  const supabase = await createClient();
  const { data: item, error } = await supabase
    .from('items')
    .select('*')
    .eq('id', id)
    .eq('ledger_id', ledgerId)
    .is('deleted_at', null)
    .maybeSingle();

  if (error || !item) return null;
  if (item.is_draft && !isItemSold(item)) return null;

  const [{ data: photos }, { data: comps }, { data: latestResearch }] = await Promise.all([
    supabase
      .from('item_photos')
      .select('*')
      .eq('item_id', id)
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true }),
    supabase
      .from('comps')
      .select('*')
      .eq('item_id', id)
      .eq('ledger_id', ledgerId)
      .is('deleted_at', null)
      .order('captured_at', { ascending: false }),
    supabase
      .from('research_jobs')
      .select('*')
      .eq('item_id', id)
      .eq('ledger_id', ledgerId)
      .eq('status', 'done')
      .order('finished_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const photoRows = await attachSignedUrls(supabase, ledgerId, (photos ?? []) as ItemPhoto[]);

  return {
    ...(item as InventoryItem),
    listed_on: Array.isArray(item.listed_on) ? item.listed_on : [],
    photos: photoRows,
    comps: (comps ?? []) as CompListing[],
    latest_research: (latestResearch as ResearchJob | null) ?? null,
  };
}
