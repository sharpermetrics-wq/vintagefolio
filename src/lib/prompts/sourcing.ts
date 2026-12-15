import { z } from 'zod';
import { extractJsonObject, formatEbayCompsForPrompt } from '../research';
import type { ListingPlatformKey, ResearchEbayComp } from '../types';
import { DEFAULT_WORKSPACE, describeLocation, type WorkspaceContext } from '../workspace';

function ebaySiteLabel(ws: WorkspaceContext): string {
  return ws.ebay_marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com';
}

export interface SourcingIdentifyOutput {
  title: string;
  subtitle: string;
  makerMark: string;
  materialsAndEra: string;
  conditionNotes: string;
  suggestedQueries: string[];
}

export interface SourcingPricingOutput {
  title: string;
  summary: string;
  estimatedLow: number;
  estimatedHigh: number;
  estimatedLikely: number;
  sellTime: string;
  confidence: number;
  recommendedPlatform: ListingPlatformKey;
}

export function buildSourcingIdentifyPrompt(
  imageCount: number,
  queryText?: string,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
): string {
  const hasImages = imageCount > 0;
  const hasQuery = Boolean(queryText?.trim());
  const sourceDesc = hasImages
    ? hasQuery
      ? `these ${imageCount} photo(s) and the shopper's note "${queryText?.trim()}"`
      : `these ${imageCount} photo(s)`
    : `the shopper's description "${queryText?.trim() || ''}"`;

  return `You are a fast thrift-store sourcing assistant for a vintage reseller based in ${describeLocation(workspace)}.
Identify ${sourceDesc} quickly so we can look up ${ebaySiteLabel(workspace)} comps.

Return ONLY a JSON object:
{
  "title": "Short item name with maker/model if known (<= 80 chars)",
  "subtitle": "Origin, era, or material (e.g., Denmark, 1960s-70s)",
  "makerMark": "Visible stamp/mark or 'Unmarked'",
  "materialsAndEra": "Brief material and era estimate",
  "conditionNotes": "Any visible damage or wear",
  "suggestedQueries": ["short eBay search query 1", "short eBay search query 2"]
}`;
}

export function buildSourcingPricingPrompt(
  identifyData: SourcingIdentifyOutput,
  ebayComps: ResearchEbayComp[],
  imageCount: number,
  queryText?: string,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
): string {
  const currency = workspace.currency;
  const site = ebaySiteLabel(workspace);
  const formattedComps = formatEbayCompsForPrompt(ebayComps);
  const noteLine = queryText?.trim() ? `\n- Shopper Note: ${queryText.trim()}` : '';
  const photoNote = imageCount > 0 ? `and ${imageCount} photo(s) ` : '';

  return `You are a fast vintage resale pricing assistant for a seller in ${describeLocation(workspace)}. All prices MUST be in ${currency}.
Based on the identification ${photoNote}and ${site} comps below, estimate realistic resale value.

IDENTIFICATION:
- Item: ${identifyData.title}
- Origin/Era: ${identifyData.subtitle}
- Maker Mark: ${identifyData.makerMark}
- Condition: ${identifyData.conditionNotes}${noteLine}

${site.toUpperCase()} COMPS:
${formattedComps}

Return ONLY a JSON object:
{
  "title": "Concise item title (<= 80 chars)",
  "summary": "1-sentence origin/era/condition summary",
  "estimatedLow": 50,
  "estimatedHigh": 85,
  "estimatedLikely": 68,
  "sellTime": "e.g., 1-3 weeks",
  "confidence": 3,
  "recommendedPlatform": "marketplace"
}
Rules:
- estimatedLow, estimatedHigh, estimatedLikely must be numeric ${currency} values (no $ signs).
- confidence is an integer 1 to 5 (1 = guess, 5 = exact comps match).
- recommendedPlatform must be one of: "marketplace", "ebay", "etsy".`;
}

const identifySchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional().default(''),
  makerMark: z.string().optional().default('Unmarked'),
  materialsAndEra: z.string().optional().default('Unknown'),
  conditionNotes: z.string().optional().default('Not specified'),
  suggestedQueries: z.array(z.string()).optional().default([]),
});

const pricingSchema = z.object({
  title: z.string().min(1),
  summary: z.string().optional().default(''),
  estimatedLow: z.coerce.number().min(0),
  estimatedHigh: z.coerce.number().min(0),
  estimatedLikely: z.coerce.number().min(0),
  sellTime: z.string().optional().default('2-4 weeks'),
  confidence: z.coerce.number().min(1).max(5),
  recommendedPlatform: z.string().optional().default('marketplace'),
});

export function parseSourcingIdentifyResult(rawText: string): SourcingIdentifyOutput {
  const parsed = extractJsonObject(rawText);
  const v = identifySchema.parse(parsed);
  return {
    ...v,
    suggestedQueries: v.suggestedQueries.map((q) => q.trim()).filter(Boolean).slice(0, 3),
  };
}

export function normalizeListingPlatformKey(raw?: string | null): ListingPlatformKey {
  const clean = (raw || '').trim().toLowerCase();
  if (clean.includes('ebay')) return 'ebay';
  if (clean.includes('etsy')) return 'etsy';
  return 'marketplace';
}

export function parseSourcingPricingResult(rawText: string): SourcingPricingOutput {
  const parsed = extractJsonObject(rawText);
  const v = pricingSchema.parse(parsed);
  const low = Math.round(v.estimatedLow);
  const high = Math.max(low, Math.round(v.estimatedHigh));
  const likely = Math.round(v.estimatedLikely);
  return {
    title: v.title.trim(),
    summary: v.summary.trim(),
    estimatedLow: low,
    estimatedHigh: high,
    estimatedLikely: likely,
    sellTime: v.sellTime.trim() || '2-4 weeks',
    confidence: Math.round(Math.max(1, Math.min(5, v.confidence))),
    recommendedPlatform: normalizeListingPlatformKey(v.recommendedPlatform),
  };
}
