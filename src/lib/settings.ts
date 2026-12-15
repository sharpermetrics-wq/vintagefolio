import { z } from 'zod';
import { CURRENCIES, EBAY_MARKETPLACES, SKU_PREFIX_PATTERN, type WorkspaceContext } from './workspace';

/** Validation for the owner-editable workspace fields (matches the ledgers CHECK constraints). */
export const workspaceSettingsSchema = z.object({
  name: z.string().trim().min(1, 'Shop name is required').max(80, 'Shop name is too long'),
  location_label: z.string().trim().max(80, 'Location is too long'),
  currency: z.enum(CURRENCIES as [string, ...string[]]),
  ebay_marketplace: z.enum(EBAY_MARKETPLACES as [string, ...string[]]),
  sku_prefix: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(SKU_PREFIX_PATTERN, 'SKU prefix must be 1–8 letters or numbers')),
});

export type WorkspaceSettingsInput = z.input<typeof workspaceSettingsSchema>;

export type SettingsParseResult =
  | { ok: true; value: WorkspaceContext }
  | { ok: false; error: string };

export function parseWorkspaceSettings(input: unknown): SettingsParseResult {
  const parsed = workspaceSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid settings' };
  }
  return { ok: true, value: parsed.data as WorkspaceContext };
}
