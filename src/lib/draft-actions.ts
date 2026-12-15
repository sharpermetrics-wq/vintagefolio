import type { SupabaseClient } from '@supabase/supabase-js';
import { computeNextItemNumber } from './staging';
import { computeContentHash } from './utils';
import { deletePhotoObjects } from './photo-upload';
import type { WorkspaceContext } from './workspace';

export interface FinalizeValues {
  title: string;
  description: string;
  askingPrice: string;
  purchasePrice: string;
  storageLocation: string;
  conditionNotes: string;
  aesthetic: string;
  dateListed: string;
}

/** Promote a draft to a real inventory item with the next free SKU number. Returns that number. */
export async function addDraftToInventory(
  supabase: SupabaseClient,
  ledgerId: string,
  workspace: Pick<WorkspaceContext, 'sku_prefix'>,
  draftId: string,
  values: FinalizeValues,
  userEmail: string | null | undefined
): Promise<string> {
  const { data: existingNums, error: numsErr } = await supabase
    .from('items')
    .select('item_number')
    .eq('ledger_id', ledgerId)
    .eq('is_draft', false)
    .is('deleted_at', null);
  if (numsErr) throw new Error(numsErr.message);

  const finalItemNumber = computeNextItemNumber(
    (existingNums ?? []).map((r) => String(r.item_number || '')),
    workspace.sku_prefix
  );
  const payloadBase = {
    ledger_id: ledgerId,
    item_number: finalItemNumber,
    title: values.title.trim() || finalItemNumber,
    description: values.description.trim(),
    date_listed: values.dateListed,
    purchase_price: values.purchasePrice !== '' ? Number(values.purchasePrice) : null,
    asking_price: values.askingPrice !== '' ? Number(values.askingPrice) : null,
    storage_location: values.storageLocation.trim(),
    condition_notes: values.conditionNotes.trim(),
    assigned_aesthetic: values.aesthetic,
    is_draft: false,
    batch_id: null,
    updated_by: userEmail ?? null,
  };
  const content_hash = await computeContentHash(payloadBase);
  const { error } = await supabase
    .from('items')
    .update({ ...payloadBase, content_hash })
    .eq('id', draftId)
    .eq('ledger_id', ledgerId)
    .eq('is_draft', true);
  if (error) throw new Error(error.message);
  return finalItemNumber;
}

/** Hard-delete drafts and their stored photos (drafts only; real items are never touched). */
export async function discardDrafts(supabase: SupabaseClient, ledgerId: string, draftIds: string[]): Promise<void> {
  if (draftIds.length === 0) return;
  const { data: photoRows } = await supabase
    .from('item_photos')
    .select('storage_path, thumb_path')
    .eq('ledger_id', ledgerId)
    .in('item_id', draftIds);
  const paths = (photoRows ?? [])
    .flatMap((p) => [p.storage_path, p.thumb_path])
    .filter((path): path is string => typeof path === 'string' && path.startsWith(`${ledgerId}/`));
  const { error } = await supabase
    .from('items')
    .delete()
    .eq('ledger_id', ledgerId)
    .in('id', draftIds)
    .eq('is_draft', true);
  if (error) throw new Error(error.message);
  // Rows are gone (cascade), so the delete route no longer sees the objects as in use.
  if (paths.length > 0) await deletePhotoObjects(paths);
}

/** Persist edits made in the batch detail view without promoting the draft. */
export async function saveDraftFields(
  supabase: SupabaseClient,
  ledgerId: string,
  draftId: string,
  values: FinalizeValues,
  userEmail: string | null | undefined
): Promise<void> {
  const { error } = await supabase
    .from('items')
    .update({
      title: values.title.trim(),
      description: values.description.trim(),
      date_listed: values.dateListed,
      purchase_price: values.purchasePrice !== '' ? Number(values.purchasePrice) : null,
      asking_price: values.askingPrice !== '' ? Number(values.askingPrice) : null,
      storage_location: values.storageLocation.trim(),
      condition_notes: values.conditionNotes.trim(),
      assigned_aesthetic: values.aesthetic,
      updated_by: userEmail ?? null,
    })
    .eq('id', draftId)
    .eq('ledger_id', ledgerId)
    .eq('is_draft', true);
  if (error) throw new Error(error.message);
}
