'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from './auth-server';
import { createClient } from './supabase/server';
import { parseWorkspaceSettings } from './settings';

export interface SaveSettingsState {
  ok: boolean;
  error?: string;
  savedAt?: string;
}

/**
 * Updates the caller's workspace (ledgers row). RLS only lets owners update, and the
 * column grant limits writes to name, location_label, currency, ebay_marketplace and
 * sku_prefix — billing/credit columns can never be changed from here.
 */
export async function saveWorkspaceSettings(
  _prev: SaveSettingsState,
  formData: FormData
): Promise<SaveSettingsState> {
  const { ledgerId } = await requireSession();
  const parsed = parseWorkspaceSettings({
    name: formData.get('name'),
    location_label: formData.get('location_label') ?? '',
    currency: formData.get('currency'),
    ebay_marketplace: formData.get('ebay_marketplace'),
    sku_prefix: formData.get('sku_prefix'),
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('ledgers')
    .update(parsed.value)
    .eq('id', ledgerId)
    .select('id');
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: 'Only the workspace owner can change these settings.' };
  }

  revalidatePath('/', 'layout');
  return { ok: true, savedAt: new Date().toISOString() };
}
