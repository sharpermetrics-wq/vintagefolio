
export const PREDEFINED_AESTHETICS = [
  'Dark Academia',
  'Mid-Century Modern',
  'Moody Maximalism',
  'Rustic Cottage',
  'Scandinavian Zen',
  'Classic Vintage',
] as const;

export type AestheticName = (typeof PREDEFINED_AESTHETICS)[number];

export const AESTHETIC_SWATCHES: Record<
  AestheticName,
  { ink: string; tint: string; slug: string }
> = {
  'Dark Academia': { ink: '#4A3220', tint: '#EDE4DA', slug: 'academia' },
  'Mid-Century Modern': { ink: '#8E4512', tint: '#F6E5D6', slug: 'mcm' },
  'Moody Maximalism': { ink: '#6A2445', tint: '#F2E0E8', slug: 'moody' },
  'Rustic Cottage': { ink: '#7C4733', tint: '#F4E4DC', slug: 'rustic' },
  'Scandinavian Zen': { ink: '#3F5544', tint: '#E3EBE4', slug: 'scandi' },
  'Classic Vintage': { ink: '#755A22', tint: '#F3EAD5', slug: 'classic' },
};

export type ListingPlatform = 'marketplace' | 'ebay' | 'etsy' | 'other';

export interface ListedOnEntry {
  platform: ListingPlatform;
  url?: string;
  listed_at?: string;
  delisted_at?: string | null;
  other_name?: string;
}

export interface ItemPhoto {
  id: string;
  item_id: string;
  ledger_id: string;
  storage_path: string;
  /** 400px WebP thumbnail (null for legacy rows); grids use thumb_path ?? storage_path. */
  thumb_path?: string | null;
  sort_order: number;
  is_cover: boolean;
  kind: 'original' | 'enhanced';
  background?: string | null;
  source_photo_id?: string | null;
  dhash?: string | null;
  enhance_meta?: Record<string, unknown> | null;
  created_at: string;
  /** Signed full-res URL (detail, lightbox, share pack). */
  signed_url?: string;
  /** Signed grid URL: thumbnail when present, else full-res. */
  thumb_url?: string;
}

export interface StagedPhoto {
  id: string;
  ledger_id: string;
  storage_path: string;
  thumb_path?: string | null;
  original_filename: string;
  captured_at: string;
  created_by?: string | null;
  created_at: string;
  signed_url?: string;
  thumb_url?: string;
}

export interface CompListing {
  id: string;
  item_id: string;
  ledger_id: string;
  source: string;
  title: string;
  /** Comparable price in `currency` (the workspace currency or the listing's own CAD/USD). */
  price: number;
  currency: CurrencyCode;
  original_price?: number | null;
  original_currency?: string | null;
  condition?: string | null;
  url?: string | null;
  excluded: boolean;
  exclude_reason?: string | null;
  captured_at: string;
}

export interface SoldMarketResult {
  status: 'ok' | 'empty' | 'needs_login' | 'timeout' | 'error';
  avg: number | null;
  low: number | null;
  high: number | null;
  currency: string | null;
  sold_count: number | null;
  sellers: number | null;
  sell_through: number | null;
  recent: {title:string;price:number;currency:string|null;sold_date:string|null;url:string|null;image:string|null}[];
  query: string;
  marketplace: string;
  fetched_at: string;
}
export interface SoldComps {
  us: SoldMarketResult;
  ca: SoldMarketResult;
  fetched_at: string;
}

export interface InventoryItem {
  id: string;
  ledger_id: string;
  legacy_id?: string | null;
  item_number: string;
  title: string;
  description: string;
  date_listed: string;
  purchase_price: number | null;
  asking_price: number | null;
  sold_date?: string | null;
  sold_price?: number | null;
  sold_platform?: string | null;
  status: 'unsold' | 'sold';
  storage_location: string;
  condition_notes: string;
  listed_on: ListedOnEntry[];
  assigned_aesthetic?: string | null;
  aesthetic_auto?: string | null;
  analysis_background?: string | null;
  analysis_estimated_price?: string | null;
  analysis_time_frame?: string | null;
  analysis_rating?: number | null;
  analysis_profit_potential?: string | null;
  analysis_recommended_platform?: string | null;
  analysis_under_floor?: boolean | null;
  analysis_engine?: ResearchEngine | null;
  analysis_model_used?: string | null;
  analysis_mode?: ResearchMode | null;
  analysis_sources?: ResearchGroundingSource[] | null;
  analyzed_at?: string | null;
  content_hash?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  staged?: boolean;
  is_draft?: boolean;
  batch_id?: string | null;
  listing_drafts?: ListingDrafts | null;
  photos?: ItemPhoto[];
  comps?: CompListing[];
  latest_research?: ResearchJob | null;
}

export type JobKind = 'research' | 'listing' | 'sourcing';
export type ResearchMode = 'fast' | 'detailed' | 'lightning';
/** AI provider that produced a result: Gemini primary, DeepSeek silent fallback. */
export type ResearchEngine = 'gemini' | 'deepseek';
export type CurrencyCode = 'CAD' | 'USD';
export type ResearchJobStatus = 'queued' | 'running' | 'done' | 'failed';

export type ListingPlatformKey = 'marketplace' | 'ebay' | 'etsy';
export type ListingTone = 'warm' | 'collector' | 'short';

export interface ListingFieldPair {
  label: string;
  value: string;
}

export interface ListingDraftPlatform {
  title: string;
  body: string;
  tags?: string[];
  fields: ListingFieldPair[];
}

export interface ListingDrafts {
  marketplace?: ListingDraftPlatform;
  ebay?: ListingDraftPlatform;
  etsy?: ListingDraftPlatform;
  copied?: Partial<Record<ListingPlatformKey, boolean>>;
  tone?: ListingTone;
  generated_at?: string;
  engine?: ResearchEngine;
  model_used?: string;
}

export interface SourcingResult {
  title: string;
  summary: string;
  estimatedLow: number | null;
  estimatedHigh: number | null;
  estimatedLikely: number | null;
  sellTime: string;
  confidence: number;
  compsCount: number;
  recommendedPlatform: ListingPlatformKey;
  ebayComps: ResearchEbayComp[];
  under_floor: boolean;
  model_used: string;
  mode: 'lightning';
  engine: ResearchEngine;
  started_at: string;
  finished_at: string;
}

export interface ResearchEbayComp {
  title: string;
  /** Numeric listing price (null when eBay omitted it). */
  price: number | null;
  /** ISO currency eBay reported for `price` (usually CAD on EBAY_CA, USD on EBAY_US). */
  currency: string;
  /** Marketplace label the comp came from, e.g. "eBay.ca" or "eBay.com". */
  source?: string;
  condition?: string;
  itemWebUrl: string;
}

export interface ResearchGroundingSource {
  title: string;
  url: string;
}

export interface ResearchInvestigationNotes {
  makerMark?: string;
  materialsAndEra?: string;
  conditionNotes?: string;
  visualDetails?: string;
  suggestedQueries?: string[];
}

export interface ResearchResult {
  description: string;
  assigned_aesthetic: string;
  background: string;
  estimatedPrice: string;
  timeFrame: string;
  profitPotential: string;
  rating: number;
  recommendedPlatform: string;
  under_floor: boolean;
  ebayComps: ResearchEbayComp[];
  groundingSources: ResearchGroundingSource[];
  investigationNotes?: ResearchInvestigationNotes;
  model_used: string;
  mode: ResearchMode;
  engine: ResearchEngine;
  started_at: string;
  finished_at: string;
}

export interface ResearchJob {
  id: string;
  ledger_id: string;
  item_id: string | null;
  kind?: JobKind;
  mode: ResearchMode;
  status: ResearchJobStatus;
  engine: ResearchEngine | null;
  payload?: Record<string, unknown>;
  result: ResearchResult | ListingDrafts | SourcingResult | null;
  error: string | null;
  created_by?: string | null;
  created_at: string;
  claimed_at?: string | null;
  finished_at?: string | null;
}

export function isResearchResult(
  result: ResearchJob['result'] | undefined
): result is ResearchResult {
  return Boolean(
    result &&
      typeof result === 'object' &&
      'estimatedPrice' in result &&
      'ebayComps' in result
  );
}

export function isSourcingResult(
  result: ResearchJob['result'] | undefined
): result is SourcingResult {
  return Boolean(
    result &&
      typeof result === 'object' &&
      'estimatedLikely' in result &&
      'compsCount' in result
  );
}
