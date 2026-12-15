import { describe, expect, it } from 'vitest';
import {
  buildPass1Prompt,
  buildPass2Prompt,
  deriveShortTitle,
  isUnderFloor,
  parseEstimatedPriceHigh,
  parsePass1Result,
  parsePass2Result,
} from './research';

describe('prompt builder (verbatim against old app)', () => {
  it('builds exact pass-1 prompt for single and multiple images', () => {
    const single = buildPass1Prompt(1);
    expect(single).toBe(`You are a vintage investigator and authentication expert.
Analyze this image thoroughly to identify:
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
}`);

    const multi = buildPass1Prompt(3);
    expect(multi).toContain(
      'Analyze these 3 provided images (which may include overall item views, close-ups of stamps or maker\'s marks, underside views, and condition or damage details) thoroughly to identify:'
    );
  });

  it('builds exact pass-2 prompt with pass-1 notes and eBay comps', () => {
    const prompt = buildPass2Prompt(
      {
        makerMark: 'Dansk Designs Denmark',
        materialsAndEra: 'Solid Teak, 1960s',
        conditionNotes: 'Minor surface wear',
        visualDetails: 'Cylindrical ice bucket with lid',
      },
      [
        {
          title: 'Dansk Teak Ice Bucket',
          price: 120,
          currency: 'CAD',
          condition: 'Pre-owned',
          itemWebUrl: 'https://www.ebay.ca/itm/123',
        },
      ],
      2,
      { name: 'Maple Finds', sku_prefix: 'MF', currency: 'CAD', ebay_marketplace: 'EBAY_CA', location_label: 'Halifax, NS' }
    );

    expect(prompt).toContain('- Shop: Maple Finds');
    expect(prompt).toContain('- Location: Halifax, NS');
    expect(prompt).toContain('all prices MUST be in CAD');
    expect(prompt).toContain('FROM EBAY.CA');
    expect(prompt).toContain(
      'You are a master antique and vintage appraiser conducting a rigorous multi-source valuation.'
    );
    expect(prompt).toContain('- Identified Maker/Stamp: Dansk Designs Denmark');
    expect(prompt).toContain('- Material & Era: Solid Teak, 1960s');
    expect(prompt).toContain('- Condition Notes: Minor surface wear');
    expect(prompt).toContain('- Key Visual Features: Cylindrical ice bucket with lid');
    expect(prompt).toContain(
      '1. "Dansk Teak Ice Bucket" - Price: 120 CAD (Pre-owned) [Link: https://www.ebay.ca/itm/123]'
    );
    expect(prompt).toContain('Ensure valid JSON output.');
  });

  it('builds pass-2 prompt fallback message when no eBay comps exist', () => {
    const prompt = buildPass2Prompt({}, [], 1);
    expect(prompt).toContain(
      'No active live eBay items found for specific queries.'
    );
    // Default workspace is USD / eBay.com
    expect(prompt).toContain('all prices MUST be in USD');
    expect(prompt).toContain('FROM EBAY.COM');
    expect(prompt).toContain('use the googleSearch tool');
    expect(buildPass2Prompt({}, [], 1, undefined, { grounded: false })).not.toContain('googleSearch');
  });

  it('derives a short title from the first sentence', () => {
    expect(deriveShortTitle('Short bowl. Long details follow.', 'VF-001')).toBe('Short bowl');
    expect(deriveShortTitle('   ', 'VF-001')).toBe('VF-001');
  });
});

describe('result parser and schema validation', () => {
  it('parses valid pass-1 JSON wrapped in markdown fences', () => {
    const parsed = parsePass1Result(`\`\`\`json
{
  "makerMark": "Pyrex",
  "materialsAndEra": "Milk glass, 1960s",
  "conditionNotes": "Mint",
  "visualDetails": "Turquoise bowl",
  "suggestedQueries": ["Pyrex turquoise bowl"]
}
\`\`\``);
    expect(parsed.makerMark).toBe('Pyrex');
    expect(parsed.suggestedQueries).toEqual(['Pyrex turquoise bowl']);
  });

  it('parses valid pass-2 JSON and normalizes aesthetic and rating', () => {
    const parsed = parsePass2Result(
      JSON.stringify({
        description: 'Dansk Teak Ice Bucket',
        assigned_aesthetic: 'mid-century modern',
        background: 'Designed by Jens Quistgaard.',
        estimatedPrice: '$150 - $200',
        timeFrame: '2-4 weeks',
        profitPotential: 'Strong margin — recommended buy.',
        rating: 88.4,
        recommendedPlatform: 'Etsy or eBay',
      })
    );
    expect(parsed.assigned_aesthetic).toBe('Mid-Century Modern');
    expect(parsed.rating).toBe(88);
  });

  it('throws on malformed JSON or missing required fields instead of crashing silently', () => {
    expect(() => parsePass1Result('not json at all')).toThrow();
    expect(() => parsePass2Result('{broken json')).toThrow();
    expect(() =>
      parsePass2Result(JSON.stringify({ rating: 50 }))
    ).toThrow();
    expect(() =>
      parsePass2Result(JSON.stringify({ description: 'Item', rating: 'nope' }))
    ).toThrow();
  });
});

describe('under_floor rule (15 in workspace currency)', () => {
  it('flags 14.99 as under_floor = true and 15 as under_floor = false', () => {
    expect(isUnderFloor('$14.99')).toBe(true);
    expect(isUnderFloor('$15')).toBe(false);
    expect(isUnderFloor('$15.00')).toBe(false);
    expect(isUnderFloor('$10 - $14.99')).toBe(true);
    expect(isUnderFloor('$10 - $15')).toBe(false);
    expect(isUnderFloor('CA$8 – CA$12')).toBe(true);
    expect(isUnderFloor('CA$12 – CA$18')).toBe(false);
    expect(isUnderFloor('')).toBe(false);
    expect(isUnderFloor(null)).toBe(false);
  });

  it('extracts high end of price range', () => {
    expect(parseEstimatedPriceHigh('$120 - $1,250.50')).toBe(1250.5);
    expect(parseEstimatedPriceHigh('Unknown')).toBeNull();
  });
});
