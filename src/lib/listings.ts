import type {
  InventoryItem,
  ListingDraftPlatform,
  ListingPlatformKey,
  ListingTone,
} from './types';

export const LISTING_PLATFORMS: readonly {
  key: ListingPlatformKey;
  label: string;
  titleLimit: number;
}[] = [
  { key: 'marketplace', label: 'Marketplace', titleLimit: 100 },
  { key: 'ebay', label: 'eBay', titleLimit: 80 },
  { key: 'etsy', label: 'Etsy', titleLimit: 140 },
] as const;

export const PLATFORM_LABELS: Record<ListingPlatformKey, string> = {
  marketplace: 'Marketplace',
  ebay: 'eBay',
  etsy: 'Etsy',
};

export const TITLE_LIMITS: Record<ListingPlatformKey, number> = {
  marketplace: 100,
  ebay: 80,
  etsy: 140,
};

export const ETSY_MAX_TAGS = 13;

export const LISTING_TONES: readonly { key: ListingTone; label: string }[] = [
  { key: 'warm', label: 'Warm' },
  { key: 'collector', label: 'Collector' },
  { key: 'short', label: 'Short' },
] as const;

export interface TitleLimitStatus {
  length: number;
  limit: number;
  over: boolean;
}

export function getTitleLimitStatus(
  title: string,
  platform: ListingPlatformKey
): TitleLimitStatus {
  const limit = TITLE_LIMITS[platform];
  const length = title.length;
  return {
    length,
    limit,
    over: length > limit,
  };
}

export function normalizeEtsyTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const cleaned = raw.trim().replace(/^#+/, '').trim().slice(0, 40);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= ETSY_MAX_TAGS) break;
  }
  return out;
}

export const getTitleCountStatus = getTitleLimitStatus;

export const capEtsyTags = normalizeEtsyTags;

export function hasItemResearch(item: InventoryItem): boolean {
  return Boolean(
    item.analyzed_at ||
      item.analysis_estimated_price?.trim() ||
      item.analysis_rating != null ||
      item.analysis_background?.trim()
  );
}

export function isItemListedAnywhere(item: InventoryItem): boolean {
  const entries = Array.isArray(item.listed_on) ? item.listed_on : [];
  return entries.some((entry) => !entry.delisted_at);
}

/**
 * Listings queue filter per spec §2 & brief M1:
 * unsold, not deleted, not staged, research done, not listed on any platform; sorted oldest first.
 */
export function filterListingsQueue(items: InventoryItem[]): InventoryItem[] {
  return items
    .filter((item) => {
      if (item.deleted_at) return false;
      if (item.is_draft) return false;
      if (item.staged) return false;
      if (item.status !== 'unsold') return false;
      if (!hasItemResearch(item)) return false;
      if (isItemListedAnywhere(item)) return false;
      return true;
    })
    .sort((a, b) => {
      const dateA = a.date_listed || a.created_at || '';
      const dateB = b.date_listed || b.created_at || '';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return (a.created_at || '').localeCompare(b.created_at || '');
    });
}

export function formatCopyAllText(
  draft: ListingDraftPlatform,
  platform: ListingPlatformKey
): string {
  const parts: string[] = [];
  if (draft.title.trim()) parts.push(draft.title.trim());
  if (draft.body.trim()) parts.push(draft.body.trim());
  if (platform === 'etsy' && draft.tags && draft.tags.length > 0) {
    parts.push(`Tags: ${normalizeEtsyTags(draft.tags).join(', ')}`);
  }
  return parts.join('\n\n');
}

export function buildCopyAllText(
  platform: ListingPlatformKey,
  draft: ListingDraftPlatform
): string {
  return formatCopyAllText(draft, platform);
}
