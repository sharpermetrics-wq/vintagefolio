import { z } from 'zod';
import {
  PREDEFINED_AESTHETICS,
  ResearchEbayComp,
  ResearchInvestigationNotes,
  ResearchJob,
  ResearchResult,
} from './types';
import { DEFAULT_WORKSPACE, describeLocation, type WorkspaceContext } from './workspace';

export function isResearchResult(
  result: ResearchJob['result'] | undefined
): result is ResearchResult {
  return Boolean(
    result &&
      typeof result === 'object' &&
      'estimatedPrice' in result &&
      'description' in result
  );
}

/** Items whose high-end estimate is below this (in the workspace currency) are flagged. */
export const UNDER_FLOOR_PRICE = 15;

export function buildMultiImagePhrase(imageCount: number): string {
  return imageCount > 1
    ? `these ${imageCount} provided images (which may include overall item views, close-ups of stamps or maker's marks, underside views, and condition or damage details)`
    : 'this image';
}

export function buildPass1Prompt(imageCount: number): string {
  const multiImagePhrase = buildMultiImagePhrase(imageCount);
  return `You are a vintage investigator and authentication expert.
Analyze ${multiImagePhrase} thoroughly to identify:
1. Maker's marks, stamps, signatures, logos, hallmarks, labels, or patent numbers.
2. Era, decade, origin, materials, glazes, woods, or metals used (and whether it appears vintage vs. contemporary).
3. Design style, model name, condition issues (chips, cracks, crazing, discoloration, wear), or distinctive visual characteristics.
4. Generate 2 to 3 hyper-specific search queries that would find exact or closely matching sold items on eBay or antique market databases.

Return ONLY a JSON object:
{
  "makerMark": "Name or description of stamp/mark or 'Unmarked'",
  "materialsAndEra": "e.g., Solid Teak, Denmark, 1960s or Contemporary Speckled Stoneware",
  "conditionNotes": "Summary of any visible wear, chips, crazing, or mint condition",
  "visualDetails": "Detailed visual summary of item shape, color, handles, texture, function",
  "suggestedQueries": ["query 1", "query 2", "query 3"]
}`;
}

export function formatEbayCompsForPrompt(comps: ResearchEbayComp[]): string {
  if (comps.length === 0) {
    return 'No active live eBay items found for specific queries. Cross-reference with your own market knowledge (and web search when available).';
  }
  return comps
    .map((c, i) => {
      const price = typeof c.price === 'number' ? `${c.price} ${c.currency}` : 'N/A';
      return `${i + 1}. "${c.title}" - Price: ${price} (${c.condition || 'Pre-owned'}) [Link: ${c.itemWebUrl}]`;
    })
    .join('\n');
}

export function buildPass2Prompt(
  pass1Data: ResearchInvestigationNotes,
  ebayComps: ResearchEbayComp[],
  imageCount: number,
  workspace: WorkspaceContext = DEFAULT_WORKSPACE,
  options: { grounded?: boolean } = {}
): string {
  const multiImagePhrase = buildMultiImagePhrase(imageCount);
  const formattedEbayData = formatEbayCompsForPrompt(ebayComps);
  const currency = workspace.currency;
  const site = workspace.ebay_marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com';
  const crossReference = options.grounded === false
    ? 'Cross-reference the visual features with the provided live eBay comps and your knowledge of resale sites, Etsy, 1stDibs, auction archives, and recent sold prices.'
    : 'Cross-reference the visual features with the provided live eBay comps AND use the googleSearch tool to perform live web grounding across resale sites, Etsy, 1stDibs, auction archives, and recent sold prices for maximum valuation accuracy.';

  return `You are a master antique and vintage appraiser conducting a rigorous multi-source valuation.

VISUAL INVESTIGATION NOTES FROM PASS 1:
- Identified Maker/Stamp: ${pass1Data.makerMark || 'Unknown'}
- Material & Era: ${pass1Data.materialsAndEra || 'Unknown'}
- Condition Notes: ${pass1Data.conditionNotes || 'Not specified'}
- Key Visual Features: ${pass1Data.visualDetails || 'N/A'}

SELLER CONTEXT:
- Shop: ${workspace.name}
- Location: ${describeLocation(workspace)}
- Currency: ${currency} (all prices MUST be in ${currency})
- Primary eBay site: ${site}

LIVE EBAY MARKET DATA (REAL-TIME COMP LISTINGS FROM ${site.toUpperCase()}):
${formattedEbayData}

INSTRUCTIONS:
1. Examine ${multiImagePhrase} again carefully.
2. ${crossReference}
3. Determine the exact brand/maker, whether it is vintage original or contemporary, its exact condition (factoring any chips, crazing, or wear into pricing), current market demand, and realistic resale pricing.

STRICT INSTRUCTIONS FOR COMPREHENSIVE BALANCED APPRAISAL:
- **Brand & Maker Identification**: Always state the exact brand, manufacturer, publisher, or maker's mark if visible or identifiable (e.g., Cypress Home / Evergreen Enterprises, Otagiri, Taylor & Ng, Pyrex, etc.). If no mark is present, note the design style and likelihood of contemporary vs. vintage production.
- **Historical & Market Context**: Combine the specific brand attribution with rich background info about the era, artistic influence, materials, collectible popularity, and typical retail origins.

STRICT RULES FOR AESTHETIC CLASSIFICATION:
Select EXACTLY ONE primary aesthetic from this pre-defined list for "assigned_aesthetic":
1. "Dark Academia"
2. "Mid-Century Modern"
3. "Moody Maximalism"
4. "Rustic Cottage"
5. "Scandinavian Zen"
6. "Classic Vintage" (Fallback only)

Provide a JSON response with the following fields:
- "description": A concise, accurate title/description including the brand or maker if known (e.g., 'Cypress Home Farmhouse Pig Stoneware Mug' or 'Dansk Mid-Century Teak Ice Bucket by Jens Quistgaard'). If completely unidentifiable, return "UNKNOWN".
- "assigned_aesthetic": EXACTLY ONE of the 6 options listed above.
- "background": A balanced, informative overview synthesizing both exact brand/manufacturer attribution (from logos/stamps/marks across all provided photos) AND the historical era, style movement, material details, and market status (vintage original vs. contemporary reproduction).
- "estimatedPrice": Realistic resale price range in ${currency} based on verified comps and condition (e.g., "$15 - $25" or "$175 - $225").
- "timeFrame": Estimated days/weeks to sell (e.g., "1-2 weeks", "2-4 weeks").
- "profitPotential": Profit assessment detailing expected margin and whether it's a recommended buy, explicitly accounting for any chips, wear, discoloration, or maker signatures visible across the photos.
- "rating": Overall score from 0 to 100 based on desirability, profitability, and demand.
- "recommendedPlatform": Recommended sales channel (e.g., eBay, Etsy, Poshmark, Local Vintage Shop) with brief justification.

Ensure valid JSON output.`;
}

export function extractJsonObject(rawText: string): unknown {
  let cleaned = rawText.trim();
  const codeBlockMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch && codeBlockMatch[1]) {
    cleaned = codeBlockMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned);
}

export const pass1Schema = z.object({
  makerMark: z.string().optional().default('Unknown'),
  materialsAndEra: z.string().optional().default('Unknown'),
  conditionNotes: z.string().optional().default('Not specified'),
  visualDetails: z.string().optional().default('N/A'),
  suggestedQueries: z.array(z.string()).optional().default([]),
});

export type Pass1Output = z.infer<typeof pass1Schema>;

export const pass2Schema = z.object({
  description: z.string().min(1),
  assigned_aesthetic: z.string().optional().default('Classic Vintage'),
  background: z.string().optional().default(''),
  estimatedPrice: z.string().optional().default(''),
  timeFrame: z.string().optional().default(''),
  profitPotential: z.string().optional().default(''),
  rating: z.coerce.number().min(0).max(100),
  recommendedPlatform: z.string().optional().default(''),
});

export type Pass2Output = z.infer<typeof pass2Schema>;

export function normalizeAestheticName(raw?: string | null): string {
  if (!raw) return 'Classic Vintage';
  const trimmed = raw.trim().toLowerCase();
  const matched = PREDEFINED_AESTHETICS.find((a) => a.toLowerCase() === trimmed);
  return matched ?? 'Classic Vintage';
}

export function parsePass1Result(rawText: string): Pass1Output {
  const parsed = extractJsonObject(rawText);
  return pass1Schema.parse(parsed);
}

export function parsePass2Result(rawText: string): Pass2Output {
  const parsed = extractJsonObject(rawText);
  const validated = pass2Schema.parse(parsed);
  return {
    ...validated,
    assigned_aesthetic: normalizeAestheticName(validated.assigned_aesthetic),
    rating: Math.round(Math.max(0, Math.min(100, validated.rating))),
  };
}

/**
 * Extracts the high end of an estimated price string (e.g. "$10 - $14.99" -> 14.99, "$15" -> 15).
 * Returns null if no numeric price can be parsed.
 */
export function parseEstimatedPriceHigh(estimatedPrice?: string | null): number | null {
  if (!estimatedPrice) return null;
  const matches = estimatedPrice.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!matches || matches.length === 0) return null;
  const nums = matches
    .map((m) => Number(m.replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return null;
  return Math.max(...nums);
}

/**
 * True when the estimated sale price (high end of range) is strictly below the floor
 * (15 in the workspace currency).
 */
export function isUnderFloor(estimatedPrice?: string | null): boolean {
  const high = parseEstimatedPriceHigh(estimatedPrice);
  if (high === null) return false;
  return high < UNDER_FLOOR_PRICE;
}

/** First sentence of a research description, capped at 80 chars; falls back to the SKU. */
export function deriveShortTitle(description: string, itemNumber: string): string {
  const clean = description.replace(/\s+/g, ' ').trim();
  if (!clean) return itemNumber;
  const firstSentence = clean.split(/[.\n]/)[0].trim();
  if (firstSentence.length <= 80) return firstSentence;
  return `${firstSentence.slice(0, 77).trimEnd()}...`;
}
