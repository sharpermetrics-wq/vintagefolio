import type {
  InventoryItem,
  ListingDraftPlatform,
  ListingDrafts,
  ListingPlatformKey,
  ListingTone,
  ResearchMode,
  ResearchResult,
  SourcingResult,
} from './types';
import type { WorkspaceContext } from './workspace';
import { currencySymbol, describeLocation, ebayDomain } from './workspace';

export function demoDelay(ms = 320): Promise<void> {
  if (process.env.NODE_ENV === 'test') return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampTitle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).trimEnd()}…`;
}

function priceStr(item: InventoryItem, ws: WorkspaceContext): string {
  const sym = currencySymbol(ws.currency);
  if (item.asking_price != null && item.asking_price > 0) {
    return `${sym}${Math.round(item.asking_price)} ${ws.currency}`;
  }
  return item.analysis_estimated_price || `${sym}140–${sym}185 ${ws.currency}`;
}

/** Generate realistic, distinct Warm / Collector / Short copy for any item across platforms. */
export function buildDemoListingDrafts(
  item: InventoryItem,
  tone: ListingTone,
  platforms: ListingPlatformKey[],
  ws: WorkspaceContext
): ListingDrafts {
  const title = item.title || 'Vintage Collectible Piece';
  const aesthetic = item.assigned_aesthetic || 'Classic Vintage';
  const condition = item.condition_notes || 'Clean vintage condition with light age-appropriate wear.';
  const background = item.analysis_background || item.description || title;
  const location = describeLocation(ws);
  const price = priceStr(item, ws);

  const out: ListingDrafts = {
    tone,
    generated_at: new Date().toISOString(),
    engine: 'gemini',
    model_used: 'demo-gemini-2.5-flash',
  };

  if (platforms.includes('marketplace')) {
    let mpTitle = title;
    let mpBody = '';
    if (tone === 'warm') {
      mpTitle = clampTitle(`${title} — ${aesthetic} Find`, 100);
      mpBody = [
        `A lovely vintage piece from our ${ws.name} curation: ${title}.`,
        '',
        background,
        '',
        `Condition: ${condition}`,
        `Pickup in ${location} (local porch pickup or meet-up). Cash or e-transfer welcome. Happy to send extra photos or measurements!`,
      ].join('\n');
    } else if (tone === 'collector') {
      mpTitle = clampTitle(`Authentic ${title} | Collector Grade`, 100);
      mpBody = [
        `${title}`,
        '',
        `Provenance & Details: ${background}`,
        '',
        `Condition Report: ${condition}`,
        `Aesthetic / Period: ${aesthetic}. Priced at ${price} based on recent comparable sales.`,
        `Available for inspection and local pickup in ${location}. Serious inquiries welcome.`,
      ].join('\n');
    } else {
      mpTitle = clampTitle(title, 100);
      mpBody = [
        `${title} — ${price}.`,
        condition,
        `Pickup in ${location}. Smoke-free home. Message if interested.`,
      ].join('\n');
    }
    const mpDraft: ListingDraftPlatform = {
      title: mpTitle,
      body: mpBody,
      fields: [
        { label: 'Category', value: 'Home & Vintage Décor' },
        { label: 'Condition', value: 'Used — Good' },
        { label: 'Pickup', value: location },
        { label: 'Price', value: price },
      ],
    };
    out.marketplace = mpDraft;
  }

  if (platforms.includes('ebay')) {
    let ebayTitle = title;
    let ebayBody = '';
    if (tone === 'warm') {
      ebayTitle = clampTitle(`Vintage ${title} ${aesthetic}`, 80);
      ebayBody = [
        `Up for sale is a wonderful ${title}.`,
        '',
        background,
        '',
        `Condition Notes:`,
        condition,
        '',
        `Carefully packed and shipped from ${location} via tracked parcel. Combined shipping available on multiple items from ${ws.name}.`,
      ].join('\n');
    } else if (tone === 'collector') {
      ebayTitle = clampTitle(`${title} Vintage Collectible Original`, 80);
      ebayBody = [
        `ITEM: ${title}`,
        `STYLE / ERA: ${aesthetic}`,
        '',
        `HISTORICAL NOTES:`,
        background,
        '',
        `CONDITION:`,
        condition,
        '',
        `SHIPPING: Professionally double-boxed with archival tissue and bubble wrap from ${location}. Tracked shipping across Canada and the US.`,
      ].join('\n');
    } else {
      ebayTitle = clampTitle(title, 80);
      ebayBody = [
        `${title}.`,
        `Condition: ${condition}`,
        `Ships tracked from ${location}. See all photos for exact details.`,
      ].join('\n');
    }
    out.ebay = {
      title: ebayTitle,
      body: ebayBody,
      fields: [
        { label: 'Site', value: ebayDomain(ws.ebay_marketplace) },
        { label: 'Condition', value: 'Pre-owned' },
        { label: 'Style', value: aesthetic },
        { label: 'Ships From', value: location },
      ],
    };
  }

  if (platforms.includes('etsy')) {
    let etsyTitle = title;
    let etsyBody = '';
    if (tone === 'warm') {
      etsyTitle = clampTitle(`${title} | ${aesthetic} Vintage Home Decor | Curated by ${ws.name}`, 140);
      etsyBody = [
        `Bring warm vintage character home with this ${title}.`,
        '',
        background,
        '',
        `Condition:`,
        condition,
        '',
        `Every piece at ${ws.name} is hand-picked in ${location}, gently cleaned, and packed with care so it arrives ready to display.`,
      ].join('\n');
    } else if (tone === 'collector') {
      etsyTitle = clampTitle(`Authentic Vintage ${title} | ${aesthetic} Collector Piece`, 140);
      etsyBody = [
        `Collector-grade ${title}, sourced and documented by ${ws.name}.`,
        '',
        `Notes & Provenance:`,
        background,
        '',
        `Condition Assessment:`,
        condition,
        '',
        `Packed to museum-transit standards and shipped tracked from ${location}.`,
      ].join('\n');
    } else {
      etsyTitle = clampTitle(`Vintage ${title} | ${aesthetic}`, 140);
      etsyBody = [
        `${title}.`,
        '',
        `Condition: ${condition}`,
        `Ships tracked from ${location}.`,
      ].join('\n');
    }
    const baseTags = [
      'vintage decor',
      aesthetic.toLowerCase(),
      'mid century',
      'collectible gift',
      'heirloom find',
      'canadian vintage',
      'curated home',
      'retro style',
      'antique shop',
      'studio find',
    ];
    out.etsy = {
      title: etsyTitle,
      body: etsyBody,
      tags: baseTags,
      fields: [
        { label: 'Who made it', value: 'Another company or person' },
        { label: 'When was it made', value: '1960s–1970s' },
        { label: 'Style', value: aesthetic },
        { label: 'Ships From', value: location },
      ],
    };
  }

  return out;
}

/** Generate a realistic ResearchResult in demo mode. */
export function buildDemoResearchResult(
  item: InventoryItem,
  mode: ResearchMode,
  ws: WorkspaceContext
): ResearchResult {
  const now = new Date();
  const started = new Date(now.getTime() - 1800).toISOString();
  const finished = now.toISOString();
  const sym = currencySymbol(ws.currency);
  const site = ebayDomain(ws.ebay_marketplace);
  const basePrice = item.asking_price ?? 165;
  const low = Math.max(25, Math.round(basePrice * 0.82));
  const high = Math.round(basePrice * 1.18);
  const title = item.title?.trim() || 'Mid-Century Vintage Brass & Ceramic Accent Piece';
  const aesthetic = item.assigned_aesthetic || 'Mid-Century Modern';

  return {
    description: item.description?.trim() || `${title} — authentic period craftsmanship with strong collector appeal.`,
    assigned_aesthetic: aesthetic,
    background:
      item.analysis_background?.trim() ||
      `Identified as a genuine mid-century period example consistent with ${aesthetic} design. Comparable examples on ${site} and regional vintage galleries show steady demand from Canadian and North American collectors.`,
    estimatedPrice: `${sym}${low}–${sym}${high} ${ws.currency}`,
    timeFrame: mode === 'detailed' ? '2–4 weeks' : '2–5 weeks',
    profitPotential:
      item.purchase_price != null && item.purchase_price > 0
        ? `${(basePrice / item.purchase_price).toFixed(1)}× cost (${sym}${Math.round(basePrice - item.purchase_price)} gross margin)`
        : 'Strong 3×+ resale potential',
    rating: Math.min(96, Math.max(74, Math.round(84 + (basePrice >= 250 ? 8 : basePrice >= 80 ? 4 : 0)))),
    recommendedPlatform: basePrice >= 250 ? 'Marketplace / eBay' : 'eBay / Etsy',
    under_floor: basePrice < 35,
    ebayComps: [
      {
        title: `${title} — Vintage Original`,
        price: Math.round(basePrice * 0.94),
        currency: ws.currency,
        source: site,
        condition: 'Pre-Owned',
        itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(title)}`,
      },
      {
        title: `Mid-Century ${title} (Collector Condition)`,
        price: Math.round(basePrice * 1.12),
        currency: ws.currency,
        source: site,
        condition: 'Pre-Owned — Excellent',
        itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(title)}`,
      },
      {
        title: `Vintage ${title} — Estate Find`,
        price: Math.round(basePrice * 0.85),
        currency: ws.currency,
        source: site,
        condition: 'Pre-Owned — Good',
        itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(title)}`,
      },
    ],
    groundingSources: [
      {
        title: `${site} Completed & Active Comparables`,
        url: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(title)}`,
      },
      {
        title: 'Vintage Collector Price Reference Archive',
        url: 'https://www.chairish.com/',
      },
    ],
    investigationNotes: {
      makerMark: 'Stamped base mark consistent with period production.',
      materialsAndEra: 'Circa 1965–1975 · authentic period materials and finish.',
      conditionNotes: item.condition_notes || 'Clean vintage condition; light patina consistent with age.',
      visualDetails: 'Clean silhouette, original hardware/glaze intact, no structural repairs observed.',
      suggestedQueries: [`${title} vintage`, `${title} ${ws.currency} sold comps`],
    },
    model_used: 'demo-gemini-2.5-flash',
    mode,
    engine: 'gemini',
    started_at: started,
    finished_at: finished,
  };
}

/** Generate a realistic SourcingResult for Quick Check in demo mode. */
export function buildDemoSourcingResult(
  query: string | undefined,
  ws: WorkspaceContext
): SourcingResult {
  const now = new Date();
  const started = new Date(now.getTime() - 1400).toISOString();
  const finished = now.toISOString();
  const site = ebayDomain(ws.ebay_marketplace);
  const q = (query || '').trim().toLowerCase();

  if (q.includes('pyrex') || q.includes('bowl')) {
    return {
      title: 'Pyrex Butterfly Gold 441–444 Cinderella Mixing Bowl Set',
      summary: 'Complete 4-piece 1970s Pyrex Cinderella set in Butterfly Gold. High sell-through in Ontario when gloss is intact and no dishwasher fade.',
      estimatedLow: 130,
      estimatedHigh: 185,
      estimatedLikely: 160,
      sellTime: '1–3 weeks',
      confidence: 88,
      compsCount: 4,
      recommendedPlatform: 'marketplace',
      ebayComps: [
        { title: 'Vintage Pyrex Butterfly Gold 4pc Cinderella Bowls', price: 165, currency: ws.currency, source: site, condition: 'Pre-Owned', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=pyrex+butterfly+gold+cinderella+set` },
        { title: 'Pyrex 441 442 443 444 Butterfly Gold Nesting Set', price: 178, currency: ws.currency, source: site, condition: 'Excellent', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=pyrex+butterfly+gold+441+444` },
        { title: 'Pyrex Butterfly Gold Mixing Bowls Complete Set', price: 142, currency: ws.currency, source: site, condition: 'Good', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=pyrex+butterfly+gold+bowls` },
        { title: '1970s Pyrex Cinderella Bowls Butterfly Gold', price: 155, currency: ws.currency, source: site, condition: 'Pre-Owned', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=1970s+pyrex+cinderella` },
      ],
      under_floor: false,
      model_used: 'demo-gemini-2.5-flash',
      mode: 'lightning',
      engine: 'gemini',
      started_at: started,
      finished_at: finished,
    };
  }

  if (q.includes('seiko') || q.includes('watch')) {
    return {
      title: '1974 Seiko 5 Automatic Day-Date 6119 Silver Sunburst',
      summary: 'Classic 1970s mechanical Seiko 5 with 21-jewel automatic movement and faceted crystal. Strong collector demand on eBay Canada.',
      estimatedLow: 240,
      estimatedHigh: 330,
      estimatedLikely: 285,
      sellTime: '2–3 weeks',
      confidence: 84,
      compsCount: 4,
      recommendedPlatform: 'ebay',
      ebayComps: [
        { title: 'Vintage Seiko 5 6119 Automatic Silver Dial 1974', price: 295, currency: ws.currency, source: site, condition: 'Running', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=seiko+5+6119+automatic` },
        { title: '1970s Seiko 5 Day-Date Dress Watch Stainless', price: 265, currency: ws.currency, source: site, condition: 'Pre-Owned', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=1970s+seiko+5+dress+watch` },
        { title: 'Seiko 5 Automatic 21J Sunburst Dial Vintage', price: 315, currency: ws.currency, source: site, condition: 'Serviced', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=seiko+5+sunburst+vintage` },
      ],
      under_floor: false,
      model_used: 'demo-gemini-2.5-flash',
      mode: 'lightning',
      engine: 'gemini',
      started_at: started,
      finished_at: finished,
    };
  }

  if (q.includes('teak') || q.includes('sideboard') || q.includes('credenza') || q.includes('danish')) {
    return {
      title: 'Mid-Century Danish Teak Credenza Sideboard (1960s)',
      summary: '1960s Danish modern teak sideboard with sliding doors and sculpted pulls. Strong local Kitchener-Waterloo / GTA demand with zero platform fees on Marketplace.',
      estimatedLow: 1150,
      estimatedHigh: 1650,
      estimatedLikely: 1400,
      sellTime: '2–4 weeks',
      confidence: 86,
      compsCount: 4,
      recommendedPlatform: 'marketplace',
      ebayComps: [
        { title: 'Danish Modern Teak Sideboard Credenza 1960s', price: 1450, currency: ws.currency, source: site, condition: 'Restored', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=danish+teak+sideboard+credenza` },
        { title: 'Mid Century Teak Sliding Door Credenza Denmark', price: 1325, currency: ws.currency, source: site, condition: 'Pre-Owned', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=mid+century+teak+credenza` },
        { title: 'Vintage Scandinavian Teak Sideboard Cabinet', price: 1580, currency: ws.currency, source: site, condition: 'Excellent', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=scandinavian+teak+sideboard` },
      ],
      under_floor: false,
      model_used: 'demo-gemini-2.5-flash',
      mode: 'lightning',
      engine: 'gemini',
      started_at: started,
      finished_at: finished,
    };
  }

  const label = query?.trim()
    ? `Vintage ${query.trim().slice(0, 56)}`
    : '1960s Cathrineholm Lotus Enamelware Dutch Oven (Avocado)';
  return {
    title: label,
    summary:
      query?.trim()
        ? `Solid mid-century vintage piece with consistent resale demand on ${site} and local Ontario marketplaces. Inspect for chips, hairline cracks, or missing hardware before buying.`
        : 'Norwegian mid-century enamelware designed by Grete Prytz Kittelsen. High collector liquidity when interior enamel is clean and lid fits flush.',
    estimatedLow: 145,
    estimatedHigh: 225,
    estimatedLikely: 185,
    sellTime: '1–3 weeks',
    confidence: 85,
    compsCount: 4,
    recommendedPlatform: 'ebay',
    ebayComps: [
      { title: `${label} — Clean Vintage Condition`, price: 190, currency: ws.currency, source: site, condition: 'Pre-Owned', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(label)}` },
      { title: `${label} — Original Mid-Century`, price: 215, currency: ws.currency, source: site, condition: 'Excellent', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(label)}` },
      { title: `${label} — Light Wear`, price: 155, currency: ws.currency, source: site, condition: 'Good', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(label)}` },
      { title: `${label} — Estate Sale Find`, price: 175, currency: ws.currency, source: site, condition: 'Pre-Owned', itemWebUrl: `https://www.${site}/sch/i.html?_nkw=${encodeURIComponent(label)}` },
    ],
    under_floor: false,
    model_used: 'demo-gemini-2.5-flash',
    mode: 'lightning',
    engine: 'gemini',
    started_at: started,
    finished_at: finished,
  };
}
