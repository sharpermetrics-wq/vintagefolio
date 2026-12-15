/** Per-workspace (ledger) settings shared by server and client code. */

export type WorkspaceCurrency = 'CAD' | 'USD';
export type EbayMarketplace = 'EBAY_CA' | 'EBAY_US';
export type WorkspacePlan = 'free' | 'starter' | 'pro';

export interface LedgerSettings {
  id: string;
  name: string;
  sku_prefix: string;
  currency: WorkspaceCurrency;
  ebay_marketplace: EbayMarketplace;
  location_label: string;
  plan: WorkspacePlan;
  scan_credits: number;
  cover_credits: number;
}

/** Subset handed to prompts / client components (no billing fields). */
export type WorkspaceContext = Pick<
  LedgerSettings,
  'name' | 'sku_prefix' | 'currency' | 'ebay_marketplace' | 'location_label'
>;

export const LEDGER_SETTINGS_COLUMNS =
  'id,name,sku_prefix,currency,ebay_marketplace,location_label,plan,scan_credits,cover_credits';

export const DEFAULT_WORKSPACE: WorkspaceContext = {
  name: 'My VintageFolio',
  sku_prefix: 'VF',
  currency: 'USD',
  ebay_marketplace: 'EBAY_US',
  location_label: '',
};

export const CURRENCIES: readonly WorkspaceCurrency[] = ['CAD', 'USD'];
export const EBAY_MARKETPLACES: readonly EbayMarketplace[] = ['EBAY_CA', 'EBAY_US'];
export const SKU_PREFIX_PATTERN = /^[A-Za-z0-9]{1,8}$/;

export function normalizeCurrency(value: unknown): WorkspaceCurrency {
  return String(value ?? '').toUpperCase() === 'CAD' ? 'CAD' : 'USD';
}

export function normalizeMarketplace(value: unknown): EbayMarketplace {
  return String(value ?? '').toUpperCase() === 'EBAY_CA' ? 'EBAY_CA' : 'EBAY_US';
}

function normalizePlan(value: unknown): WorkspacePlan {
  return value === 'starter' || value === 'pro' ? value : 'free';
}

function toCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function normalizeLedger(row: Record<string, unknown>): LedgerSettings {
  const prefix = typeof row.sku_prefix === 'string' && SKU_PREFIX_PATTERN.test(row.sku_prefix)
    ? row.sku_prefix
    : DEFAULT_WORKSPACE.sku_prefix;
  return {
    id: String(row.id ?? ''),
    name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : DEFAULT_WORKSPACE.name,
    sku_prefix: prefix,
    currency: normalizeCurrency(row.currency),
    ebay_marketplace: normalizeMarketplace(row.ebay_marketplace),
    location_label: typeof row.location_label === 'string' ? row.location_label.trim() : '',
    plan: normalizePlan(row.plan),
    scan_credits: toCount(row.scan_credits),
    cover_credits: toCount(row.cover_credits),
  };
}

export function toWorkspaceContext(ledger: WorkspaceContext): WorkspaceContext {
  return {
    name: ledger.name,
    sku_prefix: ledger.sku_prefix,
    currency: ledger.currency,
    ebay_marketplace: ledger.ebay_marketplace,
    location_label: ledger.location_label,
  };
}

/** "C$" for CAD, "$" for USD — compact symbol used in money labels. */
export function currencySymbol(currency: WorkspaceCurrency): string {
  return currency === 'CAD' ? 'C$' : '$';
}

/** eBay site domain matching the workspace marketplace. */
export function ebayDomain(marketplace: EbayMarketplace): string {
  return marketplace === 'EBAY_CA' ? 'ebay.ca' : 'ebay.com';
}

/** Human description of where the seller ships from, for prompts. */
export function describeLocation(ws: WorkspaceContext): string {
  if (ws.location_label.trim()) return ws.location_label.trim();
  return ws.ebay_marketplace === 'EBAY_CA' ? 'Canada' : 'the United States';
}
