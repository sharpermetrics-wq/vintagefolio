import { z } from 'zod';
import { extractJsonObject } from '../research';
import { DEFAULT_WORKSPACE, currencySymbol, describeLocation, type WorkspaceContext } from '../workspace';
import type {
  ListingDraftPlatform,
  ListingPlatformKey,
  ListingTone,
} from '../types';

export interface ListingPromptInput {
  title: string;
  description: string;
  conditionNotes: string;
  aesthetic: string;
  estimatedPrice: string;
  background: string;
  recommendedPlatform: string;
  askingPrice: number | null;
  platforms: ListingPlatformKey[];
  tone: ListingTone;
}

const TITLE_LIMITS: Record<ListingPlatformKey, number> = {
  marketplace: 100,
  ebay: 80,
  etsy: 140,
};

const TONE_INSTRUCTIONS: Record<ListingTone, string> = {
  warm: 'Tone: Warm — friendly, approachable vintage storytelling that feels personal and inviting.',
  collector:
    'Tone: Collector — knowledgeable, precise, emphasizing maker provenance, era, materials, and condition grading.',
  short:
    'Tone: Short — crisp, scannable bullet points and concise sentences for fast shoppers.',
};

export function buildListingPrompt(
  input: ListingPromptInput,
  imageCount: number,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE
): string {
  const toneLine = TONE_INSTRUCTIONS[input.tone] ?? TONE_INSTRUCTIONS.warm;
  const currency = workspace.currency;
  const location = describeLocation(workspace);
  const ebaySite = workspace.ebay_marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com';
  const priceText =
    input.askingPrice != null && Number.isFinite(input.askingPrice)
      ? `${currencySymbol(currency)}${input.askingPrice} ${currency}`
      : 'Not set yet';

  const platform =
    input.platforms.length === 1 ? input.platforms[0] : 'all';

  let platformSchema: string;
  if (platform === 'all') {
    platformSchema = `Return ONLY a JSON object with keys "marketplace", "ebay", and "etsy":
{
  "marketplace": {
    "title": "Max ${TITLE_LIMITS.marketplace} chars",
    "body": "Local pickup / Facebook Marketplace listing description (${currency})",
    "fields": [{"label": "Price", "value": "..."}, {"label": "Condition", "value": "..."}, {"label": "Category", "value": "..."}, {"label": "Location", "value": "${location}"}]
  },
  "ebay": {
    "title": "Max ${TITLE_LIMITS.ebay} chars keyword-rich SEO title",
    "body": "Structured eBay description with CONDITION, MEASUREMENTS, and shipping note",
    "fields": [{"label": "Item specifics", "value": "..."}, {"label": "Price", "value": "..."}, {"label": "Shipping", "value": "..."}, {"label": "Condition", "value": "..."}]
  },
  "etsy": {
    "title": "Max ${TITLE_LIMITS.etsy} chars vintage descriptive title",
    "body": "Editorial Etsy listing description with bulleted specs",
    "tags": ["up to 13 concise Etsy search tags"],
    "fields": [{"label": "Price", "value": "..."}, {"label": "Who made it", "value": "..."}, {"label": "When", "value": "..."}, {"label": "Shipping", "value": "..."}]
  }
}`;
  } else {
    const tagsLine =
      platform === 'etsy' ? '"tags": ["up to 13 concise Etsy search tags"],\n    ' : '';
    platformSchema = `Return ONLY a JSON object with a single key "${platform}":
{
  "${platform}": {
    "title": "Max ${TITLE_LIMITS[platform]} chars",
    "body": "Platform-tailored listing description",
    ${tagsLine}"fields": [{"label": "...", "value": "..."}]
  }
}`;
  }

  return `You are an expert vintage reseller copywriter for the shop "${workspace.name}" (based in ${location}; prices in ${currency}; primary eBay site ${ebaySite}).
Examine the ${imageCount} provided item photo(s) and the item record below, then write ready-to-paste listing copy.

ITEM RECORD:
- Title: ${input.title || 'Untitled'}
- Description: ${input.description || 'N/A'}
- Aesthetic: ${input.aesthetic || 'Classic Vintage'}
- Asking price: ${priceText}
- Private condition notes (DO NOT quote verbatim if they mention purchase cost or internal pricing; use them only to ensure honest condition disclosure): ${input.conditionNotes || 'None'}
- Research price range: ${input.estimatedPrice || 'Unknown'}
- Research background: ${input.background || 'None'}
- Research platform advice: ${input.recommendedPlatform || 'None'}

RULES:
1. ${toneLine}
2. Never invent measurements, maker marks, dates, or materials not supported by the research or photos. If an exact measurement is unknown, leave a [measure] style placeholder (e.g., [measure]" tall).
3. Respect platform title limits strictly: Marketplace <= ${TITLE_LIMITS.marketplace} chars, eBay <= ${TITLE_LIMITS.ebay} chars, Etsy <= ${TITLE_LIMITS.etsy} chars.
4. Etsy tags must be <= 13 tags, relevant to vintage search.
5. All prices are ${currency}.

${platformSchema}

Ensure valid JSON output.`;
}

const fieldPairSchema = z.object({
  label: z.string().min(1),
  value: z.string(),
});

const platformDraftSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  tags: z.array(z.string()).optional(),
  fields: z.array(fieldPairSchema).optional().default([]),
});

export function parseListingResult(
  rawText: string,
  requestedPlatforms: ListingPlatformKey[]
): Partial<Record<ListingPlatformKey, ListingDraftPlatform>> {
  const parsed = extractJsonObject(rawText) as Record<string, unknown>;
  const out: Partial<Record<ListingPlatformKey, ListingDraftPlatform>> = {};

  for (const platform of requestedPlatforms) {
    const rawPlatform = parsed?.[platform];
    if (!rawPlatform) continue;
    const validated = platformDraftSchema.parse(rawPlatform);
    const entry: ListingDraftPlatform = {
      title: validated.title.trim(),
      body: validated.body.trim(),
      fields: validated.fields.map((f) => ({
        label: f.label.trim(),
        value: f.value.trim(),
      })),
    };
    if (platform === 'etsy') {
      const seen = new Set<string>();
      const cleanTags: string[] = [];
      for (const t of validated.tags ?? []) {
        const clean = t.replace(/^#/, '').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cleanTags.push(clean);
        if (cleanTags.length >= 13) break;
      }
      entry.tags = cleanTags;
    }
    out[platform] = entry;
  }

  if (Object.keys(out).length === 0) {
    throw new Error('Listing generation returned no valid platform drafts');
  }

  return out;
}
