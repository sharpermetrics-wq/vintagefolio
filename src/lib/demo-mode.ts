import type { LedgerSettings, WorkspaceContext } from './workspace';

/**
 * Self-contained local demo mode flag.
 * Set `DEMO_MODE=1` (and `NEXT_PUBLIC_DEMO_MODE=1` for client bundles) to run
 * VintageFolio without Supabase, Gemini, eBay, or R2.
 */
export function isDemoMode(): boolean {
  return (
    process.env.DEMO_MODE === '1' ||
    process.env.NEXT_PUBLIC_DEMO_MODE === '1'
  );
}

export const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
export const DEMO_USER_EMAIL = 'demo@mapleandpine.ca';
export const DEMO_LEDGER_ID = '00000000-0000-4000-8000-000000000010';

export const DEMO_USER = {
  id: DEMO_USER_ID,
  email: DEMO_USER_EMAIL,
} as const;

export const DEMO_LEDGER_DEFAULT: LedgerSettings = {
  id: DEMO_LEDGER_ID,
  name: 'Maple & Pine Vintage',
  sku_prefix: 'MP',
  currency: 'CAD',
  ebay_marketplace: 'EBAY_CA',
  location_label: 'Kitchener, ON',
  plan: 'pro',
  scan_credits: 48,
  cover_credits: 12,
};

export const DEMO_WORKSPACE_DEFAULT: WorkspaceContext = {
  name: DEMO_LEDGER_DEFAULT.name,
  sku_prefix: DEMO_LEDGER_DEFAULT.sku_prefix,
  currency: DEMO_LEDGER_DEFAULT.currency,
  ebay_marketplace: DEMO_LEDGER_DEFAULT.ebay_marketplace,
  location_label: DEMO_LEDGER_DEFAULT.location_label,
};

/** Resolve a demo photo storage path to a browser-loadable URL. */
export function resolveDemoPhotoUrl(storagePath: string): string {
  if (storagePath.startsWith('/demo/')) return storagePath;
  if (storagePath.startsWith('demo/')) return `/${storagePath}`;
  if (storagePath.startsWith('http://') || storagePath.startsWith('https://')) return storagePath;
  // Uploaded demo files are stored under `{ledgerId}/...` and served by /api/demo/upload.
  return `/api/demo/upload?key=${encodeURIComponent(storagePath)}`;
}
