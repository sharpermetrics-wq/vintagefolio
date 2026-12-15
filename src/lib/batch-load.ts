import type { SupabaseClient } from '@supabase/supabase-js';
import type { InventoryItem, ResearchJob } from './types';

export interface DraftPhotoRow {
  id: string;
  item_id: string;
  storage_path: string;
  thumb_path?: string | null;
  sort_order: number;
  is_cover: boolean;
  dhash: string | null;
  // Needed to apply the visible-photo rule (see lib/visible-photos.ts).
  kind?: string | null;
  background?: string | null;
  source_photo_id?: string | null;
  deleted_at?: string | null;
}

export interface BatchLoad {
  items: InventoryItem[];
  photosByItem: Record<string, DraftPhotoRow[]>;
  jobs: ResearchJob[];
}

/** Count of batch drafts still waiting for review. */
export async function countWaitingBatchDrafts(supabase: SupabaseClient, ledgerId: string): Promise<number> {
  const { count } = await supabase
    .from('items')
    .select('id', { count: 'exact', head: true })
    .eq('ledger_id', ledgerId)
    .eq('is_draft', true)
    .not('batch_id', 'is', null)
    .is('deleted_at', null);
  return count ?? 0;
}

/** All batch drafts (oldest first), their photos, and every research job for them. */
export async function loadBatchDrafts(supabase: SupabaseClient, ledgerId: string): Promise<BatchLoad> {
  const { data: itemRows, error } = await supabase
    .from('items')
    .select('*')
    .eq('ledger_id', ledgerId)
    .eq('is_draft', true)
    .not('batch_id', 'is', null)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw new Error(error.message);
  const items = (itemRows ?? []) as InventoryItem[];
  if (items.length === 0) return { items, photosByItem: {}, jobs: [] };

  const ids = items.map((i) => i.id);
  const [{ data: photoRows, error: photoErr }, { data: jobRows, error: jobErr }] = await Promise.all([
    supabase
      .from('item_photos')
      .select('id,item_id,storage_path,thumb_path,sort_order,is_cover,dhash,kind,background,source_photo_id,deleted_at')
      .in('item_id', ids)
      .eq('ledger_id', ledgerId)
      .order('sort_order', { ascending: true }),
    supabase
      .from('research_jobs')
      .select('*')
      .in('item_id', ids)
      .eq('ledger_id', ledgerId)
      .eq('kind', 'research')
      .order('created_at', { ascending: false }),
  ]);
  if (photoErr) throw new Error(photoErr.message);
  if (jobErr) throw new Error(jobErr.message);

  const photosByItem: Record<string, DraftPhotoRow[]> = {};
  for (const p of (photoRows ?? []) as DraftPhotoRow[]) {
    (photosByItem[p.item_id] ??= []).push(p);
  }
  return { items, photosByItem, jobs: (jobRows ?? []) as ResearchJob[] };
}

/** Newest job per item id. */
export function latestJobByItem(jobs: ResearchJob[]): Record<string, ResearchJob> {
  const out: Record<string, ResearchJob> = {};
  for (const j of jobs) {
    if (!j.item_id) continue;
    const cur = out[j.item_id];
    if (!cur || new Date(j.created_at).getTime() > new Date(cur.created_at).getTime()) {
      out[j.item_id] = j;
    }
  }
  return out;
}
