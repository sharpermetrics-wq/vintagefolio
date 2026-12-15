import fs from 'node:fs';
import path from 'node:path';
import {
  DEMO_LEDGER_DEFAULT,
  DEMO_LEDGER_ID,
  DEMO_USER_EMAIL,
  DEMO_USER_ID,
  DEMO_WORKSPACE_DEFAULT,
} from './demo-mode';
import { buildDemoListingDrafts, buildDemoResearchResult } from './demo-ai';
import type {
  CompListing,
  InventoryItem,
  ItemPhoto,
  ListingDrafts,
  ResearchJob,
  StagedPhoto,
} from './types';
import type { WorkspaceContext } from './workspace';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface DemoTableMap {
  items: Record<string, unknown>[];
  item_photos: Record<string, unknown>[];
  staged_photos: Record<string, unknown>[];
  comps: Record<string, unknown>[];
  research_jobs: Record<string, unknown>[];
  ledgers: Record<string, unknown>[];
  ledger_members: Record<string, unknown>[];
  photo_jobs: Record<string, unknown>[];
}

export interface DemoFile {
  buf: Buffer;
  type: string;
}

export interface DemoStore {
  tables: DemoTableMap;
  files: Map<string, DemoFile>;
  seq: number;
}

export const DEMO_STORAGE_PREFIX = `${DEMO_LEDGER_ID}/demo/`;

const GLOBAL_KEY = '__vintagefolioDemoStore__';

export function demoPhotoPath(file: string): string {
  return `${DEMO_STORAGE_PREFIX}${file}`;
}

/** Map a storage key to a browser-loadable URL. */
export function resolveDemoStorageUrl(key: string): string {
  if (key.startsWith(DEMO_STORAGE_PREFIX)) {
    return `/demo/${key.slice(DEMO_STORAGE_PREFIX.length)}`;
  }
  if (key.startsWith('/demo/')) return key;
  return `/api/demo/object?key=${encodeURIComponent(key)}`;
}

export function demoSlugFromPath(storagePath: string): string | null {
  if (!storagePath.startsWith(DEMO_STORAGE_PREFIX)) return null;
  const file = storagePath.slice(DEMO_STORAGE_PREFIX.length);
  return file.replace(/-1\.png$/, '').replace(/-2\.png$/, '');
}

function isoDaysAgo(days: number, hours = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(12 + hours, 15, 0, 0);
  return d.toISOString();
}

function dateDaysAgo(days: number): string {
  return isoDaysAgo(days).slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Seed data                                                           */
/* ------------------------------------------------------------------ */

interface SeedItem {
  n: number;
  item_number: string;
  title: string;
  description: string;
  aesthetic: string;
  purchase: number;
  asking: number;
  daysListed: number;
  storage: string;
  condition: string;
  photos: string[];
  sold?: { price: number; daysAgo: number; platform: 'ebay' | 'marketplace' | 'etsy' };
  listedOn?: { platform: 'ebay' | 'marketplace' | 'etsy'; daysAgo: number }[];
  research?: 'fast' | 'detailed';
  listingTone?: 'warm' | 'collector' | 'short';
  rating?: number;
}

const SEED_ITEMS: SeedItem[] = [
  {
    n: 1014,
    item_number: 'MP-1014',
    title: 'Danish Teak Credenza Sideboard',
    description:
      '1960s Danish modern teak credenza with sliding doors, sculpted pulls, and dovetailed drawers. Warm original oiled finish with honest patina.',
    aesthetic: 'Mid-Century Modern',
    purchase: 620,
    asking: 1450,
    daysListed: 12,
    storage: 'Studio · North wall',
    condition: 'Excellent vintage condition. Light surface wear on top; no cracks, no repairs. All doors slide smoothly.',
    photos: ['teak-sideboard-1.png', 'teak-sideboard-2.png'],
    listedOn: [{ platform: 'marketplace', daysAgo: 10 }],
    research: 'detailed',
    listingTone: 'warm',
    rating: 9,
  },
  {
    n: 1013,
    item_number: 'MP-1013',
    title: 'Pyrex Butterfly Gold 4-Piece Bowl Set',
    description:
      'Complete 1970s Butterfly Gold Cinderella nesting bowl set (441–444) with crisp gold botanical print on white opal glass.',
    aesthetic: 'Rustic Cottage',
    purchase: 42,
    asking: 168,
    daysListed: 9,
    storage: 'Bin B · Shelf 1',
    condition: 'Very good. Glossy print throughout; faint utensil marks inside largest bowl.',
    photos: ['pyrex-butterfly-gold-1.png', 'pyrex-butterfly-gold-2.png'],
    listedOn: [{ platform: 'etsy', daysAgo: 8 }, { platform: 'marketplace', daysAgo: 8 }],
    research: 'fast',
    listingTone: 'warm',
    rating: 8,
  },
  {
    n: 1012,
    item_number: 'MP-1012',
    title: 'Silk Twill Scarf — Equestrian Motif',
    description:
      'Hand-rolled silk twill carré in deep forest, burgundy, and gold with an original equestrian-inspired geometric motif.',
    aesthetic: 'Moody Maximalism',
    purchase: 25,
    asking: 185,
    daysListed: 6,
    storage: 'Flat file · Textiles',
    condition: 'Clean with hand-rolled hems intact. No pulls, stains, or fading. Original box included.',
    photos: ['silk-scarf-1.png'],
    listedOn: [{ platform: 'ebay', daysAgo: 5 }],
    research: 'fast',
    rating: 8,
  },
  {
    n: 1011,
    item_number: 'MP-1011',
    title: 'Art Deco Disk Pitcher — Cobalt Glaze',
    description:
      '1940s American earthenware disk pitcher with rich cobalt glaze, concentric rings, and an ice lip. Iconic silhouette.',
    aesthetic: 'Classic Vintage',
    purchase: 18,
    asking: 128,
    daysListed: 5,
    storage: 'Bin A · Shelf 2',
    condition: 'Excellent. One tiny glaze flake under the handle, photographed; no chips or hairline cracks.',
    photos: ['fiestaware-pitcher-1.png'],
    listedOn: [{ platform: 'marketplace', daysAgo: 4 }],
    research: 'fast',
    rating: 8,
  },
  {
    n: 1010,
    item_number: 'MP-1010',
    title: '1970s Automatic Dress Watch — Sunburst Dial',
    description:
      'Stainless steel automatic dress watch with champagne sunburst dial, day-date complication, and original bracelet. Runs and keeps time.',
    aesthetic: 'Classic Vintage',
    purchase: 60,
    asking: 285,
    daysListed: 18,
    storage: 'Vault · Drawer 1',
    condition: 'Good vintage condition. Dial is crisp; light case wear. Recently serviced, keeps good time.',
    photos: ['seiko-dress-watch-1.png', 'seiko-dress-watch-2.png'],
    listedOn: [{ platform: 'ebay', daysAgo: 16 }],
    research: 'detailed',
    rating: 8,
  },
  {
    n: 1009,
    item_number: 'MP-1009',
    title: 'Mid-Century Brass Mushroom Lamp',
    description:
      'Brushed brass dome table lamp with walnut accent and spun brass base. Warm, diffused glow ideal for a reading corner.',
    aesthetic: 'Mid-Century Modern',
    purchase: 75,
    asking: 340,
    daysListed: 34,
    storage: 'Studio · Shelf C',
    condition: 'Very good working order. Rewired with new cloth cord and LED bulb; original patina preserved.',
    photos: ['mcm-table-lamp-1.png'],
    research: 'fast',
    rating: 8,
  },
  {
    n: 1008,
    item_number: 'MP-1008',
    title: '35mm Rangefinder Camera with Chrome Top Plate',
    description:
      '1950s–60s German-style 35mm folding rangefinder camera in black leatherette with chrome top plate and leather strap.',
    aesthetic: 'Dark Academia',
    purchase: 45,
    asking: 220,
    daysListed: 28,
    storage: 'Shelf D · Camera bin',
    condition: 'Good display condition. Shutter fires; lens clear. Sold as vintage collectible / display piece.',
    photos: ['kodak-camera-1.png'],
    research: 'fast',
    rating: 7,
  },
  {
    n: 1007,
    item_number: 'MP-1007',
    title: 'Selvedge Denim Trucker Jacket — Size L',
    description:
      'Type III denim jacket in deep indigo selvedge denim with copper hardware, chain-stitched seams, and natural whisker fade.',
    aesthetic: 'Classic Vintage',
    purchase: 30,
    asking: 145,
    daysListed: 8,
    storage: 'Rack 2 · Outerwear',
    condition: 'Excellent broken-in condition. No rips or repairs; honest fading at cuffs and placket.',
    photos: ['denim-jacket-1.png'],
    listedOn: [{ platform: 'etsy', daysAgo: 7 }],
    rating: 8,
  },
  {
    n: 1006,
    item_number: 'MP-1006',
    title: 'Pendleton-Style Virgin Wool Cabin Blanket',
    description:
      'Heavy pure wool jacquard camp blanket in heritage stripe, whipstitched binding, and brushed soft nap.',
    aesthetic: 'Rustic Cottage',
    purchase: 35,
    asking: 195,
    daysListed: 42,
    storage: 'Cedar chest',
    condition: 'Very good. Clean, smoke-free, no moth damage; minor surface pilling consistent with use.',
    photos: ['pendleton-blanket-1.png'],
    listedOn: [{ platform: 'marketplace', daysAgo: 40 }],
    rating: 8,
  },
  {
    n: 1005,
    item_number: 'MP-1005',
    title: 'Sommerso Art Glass Vase — Amber & Ruby',
    description:
      '1960s cased art glass vase with amber outer layer over a faceted ruby core. Hand-polished pontil and graceful tapered form.',
    aesthetic: 'Moody Maximalism',
    purchase: 28,
    asking: 165,
    daysListed: 21,
    storage: 'Glass cabinet · Top',
    condition: 'Excellent. No chips, cracks, or flea bites. Bright color saturation.',
    photos: ['murano-vase-1.png'],
    listedOn: [{ platform: 'ebay', daysAgo: 20 }],
    research: 'fast',
    rating: 8,
  },
  {
    n: 1004,
    item_number: 'MP-1004',
    title: 'Danish Turned Brass Candlesticks — Pair',
    description:
      'Matching pair of mid-century turned brass taper candlesticks with wide dish bases and warm aged patina.',
    aesthetic: 'Scandinavian Zen',
    purchase: 12,
    asking: 88,
    daysListed: 15,
    storage: 'Bin A · Shelf 3',
    condition: 'Good with attractive patina. One base has a small ding (shown); both sit level.',
    photos: ['brass-candlesticks-1.png'],
    rating: 7,
  },
  {
    n: 1003,
    item_number: 'MP-1003',
    title: 'Enameled Cast-Iron Dutch Oven — Flame Orange',
    description:
      '1970s flame-orange enameled cast-iron cocotte with self-basting lid and clean cream interior. Heavy and ready to cook.',
    aesthetic: 'Moody Maximalism',
    purchase: 22,
    asking: 118,
    daysListed: 52,
    storage: 'Kitchen overflow · Shelf 1',
    condition: 'Very good. Interior enamel intact; light exterior scuffing and one small chip on lid rim.',
    photos: ['dutch-oven-1.png'],
    listedOn: [{ platform: 'marketplace', daysAgo: 48 }],
    rating: 7,
  },
  {
    n: 1002,
    item_number: 'MP-1002',
    title: 'English Bone China Tea Trio — Gilded Floral',
    description:
      'Delicate bone china cup, saucer, and side plate decorated with hand-applied florals and gold trim.',
    aesthetic: 'Rustic Cottage',
    purchase: 10,
    asking: 68,
    daysListed: 64,
    storage: 'Bin C · China',
    condition: 'Good. No chips or cracks; light gold wear on saucer rim.',
    photos: ['bone-china-trio-1.png'],
    listedOn: [{ platform: 'etsy', daysAgo: 60 }],
    rating: 6,
  },
  {
    n: 1001,
    item_number: 'MP-1001',
    title: 'Walnut Belt-Drive Turntable — Direct Cue',
    description:
      '1970s two-speed belt-drive turntable in walnut plinth with tonearm, dust cover, and new belt and stylus.',
    aesthetic: 'Mid-Century Modern',
    purchase: 90,
    asking: 420,
    daysListed: 11,
    storage: 'Studio · South wall',
    condition: 'Serviced and working. Plinth has minor edge wear; dust cover has hairline scratches.',
    photos: ['vinyl-turntable-1.png'],
    listedOn: [{ platform: 'marketplace', daysAgo: 10 }, { platform: 'ebay', daysAgo: 9 }],
    rating: 9,
  },
  // --- Sold history (feeds the ledger) ---
  {
    n: 999,
    item_number: 'MP-0999',
    title: 'Emerald Glass Banker’s Lamp',
    description: '1930s cast brass banker’s lamp with cased emerald shade and pull chain. Cleaned and rewired.',
    aesthetic: 'Dark Academia',
    purchase: 60,
    asking: 260,
    daysListed: 26,
    storage: 'Sold · Archived',
    condition: 'Excellent restored condition with original emerald glass.',
    photos: ['bankers-lamp-1.png'],
    sold: { price: 245, daysAgo: 27, platform: 'ebay' },
    listedOn: [{ platform: 'ebay', daysAgo: 52 }],
    rating: 9,
  },
  {
    n: 998,
    item_number: 'MP-0998',
    title: 'Minimalist Black Travel Alarm Clock',
    description: '1980s German quartz travel alarm clock with folding brass case and matte black dial.',
    aesthetic: 'Classic Vintage',
    purchase: 18,
    asking: 110,
    daysListed: 14,
    storage: 'Sold · Archived',
    condition: 'Good working order; minor case scratches.',
    photos: ['braun-clock-1.png'],
    sold: { price: 95, daysAgo: 12, platform: 'marketplace' },
    listedOn: [{ platform: 'marketplace', daysAgo: 26 }],
    rating: 7,
  },
  {
    n: 997,
    item_number: 'MP-0997',
    title: 'Vintage Pyrex Cinderella Mixing Bowl Pair',
    description: 'Pair of 1970s Pyrex mixing bowls in Butterfly Gold pattern, glossy and clean.',
    aesthetic: 'Rustic Cottage',
    purchase: 16,
    asking: 90,
    daysListed: 25,
    storage: 'Sold · Archived',
    condition: 'Very good with minimal wear.',
    photos: ['pyrex-butterfly-gold-2.png'],
    sold: { price: 82, daysAgo: 23, platform: 'etsy' },
    listedOn: [{ platform: 'etsy', daysAgo: 38 }],
    rating: 7,
  },
  {
    n: 996,
    item_number: 'MP-0996',
    title: 'Mid-Century Brass Candleholder Pair',
    description: 'Weighted brass taper holders with turned stems and broad drip pans.',
    aesthetic: 'Scandinavian Zen',
    purchase: 14,
    asking: 95,
    daysListed: 20,
    storage: 'Sold · Archived',
    condition: 'Good vintage patina.',
    photos: ['brass-candlesticks-1.png'],
    sold: { price: 74, daysAgo: 33, platform: 'marketplace' },
    listedOn: [{ platform: 'marketplace', daysAgo: 45 }],
    rating: 7,
  },
  {
    n: 995,
    item_number: 'MP-0995',
    title: 'Bone China Teacup & Saucer Duo',
    description: 'Gilded floral bone china teacup and saucer in excellent display condition.',
    aesthetic: 'Rustic Cottage',
    purchase: 9,
    asking: 60,
    daysListed: 30,
    storage: 'Sold · Archived',
    condition: 'Very good; no chips or cracks.',
    photos: ['bone-china-trio-1.png'],
    sold: { price: 58, daysAgo: 50, platform: 'etsy' },
    listedOn: [{ platform: 'etsy', daysAgo: 66 }],
    rating: 6,
  },
  {
    n: 994,
    item_number: 'MP-0994',
    title: 'Murano-Style Sommerso Glass Bud Vase',
    description: 'Cased amber and ruby glass bud vase with faceted sides.',
    aesthetic: 'Moody Maximalism',
    purchase: 24,
    asking: 150,
    daysListed: 24,
    storage: 'Sold · Archived',
    condition: 'Excellent; no chips or cracks.',
    photos: ['murano-vase-1.png'],
    sold: { price: 132, daysAgo: 64, platform: 'ebay' },
    listedOn: [{ platform: 'ebay', daysAgo: 88 }],
    rating: 8,
  },
  {
    n: 993,
    item_number: 'MP-0993',
    title: 'Mid-Century Teak Side Table',
    description: '1950s Danish teak side table with lower shelf and tapered legs. Lovely grain and original finish.',
    aesthetic: 'Mid-Century Modern',
    purchase: 60,
    asking: 420,
    daysListed: 80,
    storage: 'Sold · Archived',
    condition: 'Very good; light ring mark on top.',
    photos: ['teak-sideboard-2.png'],
    sold: { price: 380, daysAgo: 78, platform: 'ebay' },
    listedOn: [{ platform: 'ebay', daysAgo: 105 }],
    rating: 9,
  },
  {
    n: 992,
    item_number: 'MP-0992',
    title: 'Framed Botanical Print — Vintage Reproduction',
    description: 'Mid-century framed botanical study in walnut frame, ready to hang.',
    aesthetic: 'Rustic Cottage',
    purchase: 25,
    asking: 280,
    daysListed: 100,
    storage: 'Sold · Archived',
    condition: 'Excellent; glass clean, frame tight.',
    photos: ['silk-scarf-1.png'],
    sold: { price: 240, daysAgo: 98, platform: 'etsy' },
    listedOn: [{ platform: 'etsy', daysAgo: 124 }],
    rating: 8,
  },
  {
    n: 991,
    item_number: 'MP-0991',
    title: 'Vintage Selvedge Denim Trucker Jacket',
    description: '1970s broken-in indigo denim jacket with copper hardware and honest fading.',
    aesthetic: 'Classic Vintage',
    purchase: 20,
    asking: 160,
    daysListed: 115,
    storage: 'Sold · Archived',
    condition: 'Good vintage condition; natural fade.',
    photos: ['denim-jacket-1.png'],
    sold: { price: 130, daysAgo: 112, platform: 'marketplace' },
    listedOn: [{ platform: 'marketplace', daysAgo: 130 }],
    rating: 8,
  },
];

function buildSeed(): DemoStore {
  const workspace: WorkspaceContext = { ...DEMO_WORKSPACE_DEFAULT };
  const items: Record<string, unknown>[] = [];
  const photos: Record<string, unknown>[] = [];
  const comps: Record<string, unknown>[] = [];
  const jobs: Record<string, unknown>[] = [];
  let photoSeq = 0;
  let jobSeq = 0;

  for (const spec of SEED_ITEMS) {
    const id = `00000000-0000-4000-8000-${String(spec.n).padStart(12, '0')}`;
    const created = isoDaysAgo(spec.daysListed + 2);
    const itemPhotos = spec.photos.map((file, idx) => {
      photoSeq += 1;
      return {
        id: `10000000-0000-4000-8000-${String(photoSeq).padStart(12, '0')}`,
        item_id: id,
        ledger_id: DEMO_LEDGER_ID,
        storage_path: demoPhotoPath(file),
        thumb_path: demoPhotoPath(file),
        sort_order: idx,
        is_cover: idx === 0,
        kind: 'original',
        background: null,
        source_photo_id: null,
        dhash: null,
        enhance_meta: null,
        created_at: created,
        deleted_at: null,
      } satisfies ItemPhoto & { deleted_at: null };
    });
    photos.push(...itemPhotos);

    const listedOn = (spec.listedOn ?? []).map((l) => ({
      platform: l.platform,
      url:
        l.platform === 'ebay'
          ? `https://www.ebay.ca/itm/demo-${spec.n}`
          : l.platform === 'etsy'
            ? `https://www.etsy.com/ca/listing/demo-${spec.n}`
            : undefined,
      listed_at: dateDaysAgo(l.daysAgo),
      delisted_at: null,
    }));

    const soldDate = spec.sold ? dateDaysAgo(spec.sold.daysAgo) : null;
    const item: Record<string, unknown> = {
      id,
      ledger_id: DEMO_LEDGER_ID,
      legacy_id: null,
      item_number: spec.item_number,
      title: spec.title,
      description: spec.description,
      date_listed: dateDaysAgo(spec.daysListed),
      purchase_price: spec.purchase,
      asking_price: spec.asking,
      sold_date: soldDate,
      sold_price: spec.sold?.price ?? null,
      sold_platform: spec.sold?.platform ?? null,
      status: spec.sold ? 'sold' : 'unsold',
      storage_location: spec.storage,
      condition_notes: spec.condition,
      listed_on: listedOn,
      assigned_aesthetic: spec.aesthetic,
      aesthetic_auto: spec.aesthetic,
      analysis_background: null,
      analysis_estimated_price: null,
      analysis_time_frame: null,
      analysis_rating: null,
      analysis_profit_potential: null,
      analysis_recommended_platform: null,
      analysis_under_floor: null,
      analysis_engine: null,
      analysis_model_used: null,
      analysis_mode: null,
      analysis_sources: null,
      analyzed_at: null,
      content_hash: 'demo',
      created_by: DEMO_USER_EMAIL,
      updated_by: DEMO_USER_EMAIL,
      created_at: created,
      updated_at: isoDaysAgo(Math.max(1, Math.floor(spec.daysListed / 3))),
      deleted_at: null,
      staged: false,
      is_draft: false,
      batch_id: null,
      listing_drafts: null,
    };

    if (spec.research) {
      const baseItem = { ...item } as unknown as InventoryItem;
      const result = buildDemoResearchResult(baseItem, spec.research, workspace);
      const finished = isoDaysAgo(Math.max(1, spec.daysListed - 2));
      item.description = result.description.slice(0, 2000);
      item.assigned_aesthetic = result.assigned_aesthetic;
      item.aesthetic_auto = result.assigned_aesthetic;
      item.analysis_background = result.background;
      item.analysis_estimated_price = result.estimatedPrice;
      item.analysis_time_frame = result.timeFrame;
      item.analysis_rating = result.rating;
      item.analysis_profit_potential = result.profitPotential;
      item.analysis_recommended_platform = result.recommendedPlatform;
      item.analysis_under_floor = result.under_floor;
      item.analysis_engine = result.engine;
      item.analysis_model_used = result.model_used;
      item.analysis_mode = result.mode;
      item.analysis_sources = result.groundingSources;
      item.analyzed_at = finished;

      jobSeq += 1;
      jobs.push({
        id: `20000000-0000-4000-8000-${String(jobSeq).padStart(12, '0')}`,
        ledger_id: DEMO_LEDGER_ID,
        item_id: id,
        kind: 'research',
        mode: spec.research,
        status: 'done',
        engine: result.engine,
        payload: null,
        result,
        error: null,
        created_by: DEMO_USER_EMAIL,
        created_at: finished,
        claimed_at: finished,
        finished_at: finished,
        deleted_at: null,
      });

      result.ebayComps.forEach((comp, idx) => {
        comps.push({
          id: `30000000-0000-4000-8000-${String(jobSeq * 10 + idx).padStart(12, '0')}`,
          item_id: id,
          ledger_id: DEMO_LEDGER_ID,
          source: comp.source || 'eBay.ca',
          title: comp.title,
          price: comp.price ?? 0,
          currency: comp.currency === 'USD' ? 'USD' : 'CAD',
          original_price: comp.price ?? null,
          original_currency: comp.currency || null,
          condition: comp.condition || null,
          url: comp.itemWebUrl,
          excluded: false,
          exclude_reason: null,
          captured_at: finished,
          deleted_at: null,
        } satisfies CompListing & { deleted_at: null });
      });
    }

    if (spec.listingTone && !spec.sold) {
      const baseItem = { ...item } as unknown as InventoryItem;
      item.listing_drafts = buildDemoListingDrafts(
        baseItem,
        spec.listingTone,
        ['marketplace', 'ebay', 'etsy'],
        workspace
      ) satisfies ListingDrafts;
    }

    items.push(item);
  }

  const stagedFiles = [
    { file: 'staged-clock-front.png', name: 'IMG_2481.HEIC', daysAgo: 3 },
    { file: 'staged-vase-front.png', name: 'IMG_2490.HEIC', daysAgo: 2 },
    { file: 'staged-lamp-front.png', name: 'IMG_2503.HEIC', daysAgo: 1 },
    { file: 'staged-china-front.png', name: 'IMG_2517.HEIC', daysAgo: 0 },
  ];
  const staged: Record<string, unknown>[] = stagedFiles.map((s, idx) => {
    photoSeq += 1;
    return {
      id: `40000000-0000-4000-8000-${String(photoSeq).padStart(12, '0')}`,
      ledger_id: DEMO_LEDGER_ID,
      storage_path: demoPhotoPath(s.file),
      thumb_path: demoPhotoPath(s.file),
      original_filename: s.name,
      captured_at: isoDaysAgo(s.daysAgo, idx),
      created_by: DEMO_USER_EMAIL,
      created_at: isoDaysAgo(s.daysAgo, idx),
      deleted_at: null,
    } satisfies StagedPhoto & { deleted_at: null };
  });

  return {
    tables: {
      items,
      item_photos: photos,
      staged_photos: staged,
      comps,
      research_jobs: jobs,
      ledgers: [
        {
          ...DEMO_LEDGER_DEFAULT,
          created_at: isoDaysAgo(140),
          updated_at: isoDaysAgo(1),
        },
      ],
      ledger_members: [
        {
          id: '50000000-0000-4000-8000-000000000001',
          ledger_id: DEMO_LEDGER_ID,
          user_id: DEMO_USER_ID,
          role: 'owner',
          created_at: isoDaysAgo(140),
        },
      ],
      photo_jobs: [],
    },
    files: new Map(),
    seq: 1000,
  };
}

/* ------------------------------------------------------------------ */
/* Store access                                                        */
/* ------------------------------------------------------------------ */

export function getDemoStore(): DemoStore {
  const g = globalThis as unknown as Record<string, DemoStore | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = buildSeed();
  }
  return g[GLOBAL_KEY]!;
}

export function resetDemoStore(): DemoStore {
  const store = buildSeed();
  const g = globalThis as unknown as Record<string, DemoStore | undefined>;
  g[GLOBAL_KEY] = store;
  return store;
}

/** Demo ledger row helper (server-side). */
export function getDemoLedgerRow(): Record<string, unknown> | null {
  return getDemoStore().tables.ledgers[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* File storage helpers (demo object store)                            */
/* ------------------------------------------------------------------ */

export function putDemoFile(key: string, buf: Buffer, type: string): void {
  getDemoStore().files.set(key, { buf, type });
}

export function getDemoFile(key: string): DemoFile | null {
  const inMem = getDemoStore().files.get(key);
  if (inMem) return inMem;
  if (key.startsWith(DEMO_STORAGE_PREFIX)) {
    const file = key.slice(DEMO_STORAGE_PREFIX.length);
    const safe = path.basename(file);
    const full = path.join(process.cwd(), 'public', 'demo', safe);
    try {
      const buf = fs.readFileSync(full);
      const type = safe.endsWith('.png')
        ? 'image/png'
        : safe.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';
      return { buf, type };
    } catch {
      return null;
    }
  }
  return null;
}

export function deleteDemoFiles(keys: string[]): void {
  const store = getDemoStore();
  for (const k of keys) store.files.delete(k);
}

/* ------------------------------------------------------------------ */
/* Query engine                                                        */
/* ------------------------------------------------------------------ */

export const DEMO_TABLES: (keyof DemoTableMap)[] = [
  'items',
  'item_photos',
  'staged_photos',
  'comps',
  'research_jobs',
  'ledgers',
  'ledger_members',
  'photo_jobs',
];

export type DemoFilter =
  | { kind: 'eq' | 'neq' | 'is'; column: string; value: unknown }
  | { kind: 'in'; column: string; values: unknown[] }
  | { kind: 'not'; column: string; op: string; value: unknown }
  | { kind: 'or'; expression: string };

export interface DemoQuery {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete';
  filters: DemoFilter[];
  orders: { column: string; ascending: boolean }[];
  limit?: number;
  range?: [number, number];
  select?: string;
  count?: 'exact';
  head?: boolean;
  values?: Record<string, unknown> | Record<string, unknown>[];
  single?: 'single' | 'maybeSingle';
}

function matchClause(row: Record<string, unknown>, clause: string): boolean {
  const trimmed = clause.trim();
  if (!trimmed) return true;
  const dot = trimmed.indexOf('.');
  if (dot < 0) return true;
  const column = trimmed.slice(0, dot);
  const rest = trimmed.slice(dot + 1);
  const value = row[column];

  if (rest.startsWith('eq.')) {
    const target = rest.slice(3);
    return String(value ?? '') === target || String(value) === target;
  }
  if (rest.startsWith('neq.')) {
    const target = rest.slice(4);
    return String(value ?? '') !== target;
  }
  if (rest.startsWith('is.null')) return value === null || value === undefined;
  if (rest.startsWith('is.true')) return value === true;
  if (rest.startsWith('is.false')) return value === false;
  if (rest.startsWith('not.is.null')) return value !== null && value !== undefined;
  if (rest.startsWith('not.eq.')) {
    const target = rest.slice(7);
    return String(value ?? '') !== target;
  }
  if (rest.startsWith('gt.')) return Number(value) > Number(rest.slice(3));
  if (rest.startsWith('gte.')) return Number(value) >= Number(rest.slice(4));
  if (rest.startsWith('lt.')) return Number(value) < Number(rest.slice(3));
  if (rest.startsWith('lte.')) return Number(value) <= Number(rest.slice(4));
  return true;
}

function splitTopLevel(expr: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of expr) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function matchOrExpression(row: Record<string, unknown>, expr: string): boolean {
  const parts = splitTopLevel(expr);
  for (const part of parts) {
    const p = part.trim();
    if (!p) continue;
    if (/^and\(/i.test(p) && p.endsWith(')')) {
      const inner = p.slice(4, -1);
      const subs = splitTopLevel(inner);
      if (subs.every((s) => matchClause(row, s))) return true;
    } else if (matchClause(row, p)) {
      return true;
    }
  }
  return false;
}

function matchesFilters(row: Record<string, unknown>, filters: DemoFilter[]): boolean {
  for (const f of filters) {
    if (f.kind === 'eq') {
      if (row[f.column] !== f.value) return false;
    } else if (f.kind === 'neq') {
      if (row[f.column] === f.value) return false;
    } else if (f.kind === 'is') {
      if (f.value === null) {
        if (row[f.column] !== null && row[f.column] !== undefined) return false;
      } else if (row[f.column] !== f.value) {
        return false;
      }
    } else if (f.kind === 'in') {
      if (!f.values.includes(row[f.column])) return false;
    } else if (f.kind === 'not') {
      if (f.op === 'is' && f.value === null) {
        if (row[f.column] === null || row[f.column] === undefined) return false;
      } else if (f.op === 'eq') {
        if (row[f.column] === f.value) return false;
      } else if (row[f.column] === f.value) {
        return false;
      }
    } else if (f.kind === 'or') {
      if (!matchOrExpression(row, f.expression)) return false;
    }
  }
  return true;
}

function project(row: Record<string, unknown>, select?: string): Record<string, unknown> {
  if (!select || select.trim() === '*' || select.includes('*')) {
    return { ...row };
  }
  const cols = select.split(',').map((c) => c.trim()).filter(Boolean);
  const out: Record<string, unknown> = {};
  for (const col of cols) {
    out[col] = row[col] ?? null;
  }
  return out;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const store = getDemoStore();
  store.seq += 1;
  return `90000000-0000-4000-8000-${String(store.seq).padStart(12, '0')}`;
}

const ITEM_DEFAULTS = {
  ledger_id: DEMO_LEDGER_ID,
  legacy_id: null,
  item_number: '',
  title: '',
  description: '',
  date_listed: dateDaysAgo(0),
  purchase_price: null,
  asking_price: null,
  sold_date: null,
  sold_price: null,
  sold_platform: null,
  status: 'unsold',
  storage_location: '',
  condition_notes: '',
  listed_on: [],
  assigned_aesthetic: null,
  aesthetic_auto: null,
  analysis_background: null,
  analysis_estimated_price: null,
  analysis_time_frame: null,
  analysis_rating: null,
  analysis_profit_potential: null,
  analysis_recommended_platform: null,
  analysis_under_floor: null,
  analysis_engine: null,
  analysis_model_used: null,
  analysis_mode: null,
  analysis_sources: null,
  analyzed_at: null,
  content_hash: null,
  created_by: null,
  updated_by: null,
  created_at: null,
  updated_at: null,
  deleted_at: null,
  staged: false,
  is_draft: false,
  batch_id: null,
  listing_drafts: null,
  listing_rewrite: null,
};

function withDefaults(table: string, raw: Record<string, unknown>): Record<string, unknown> {
  const now = new Date().toISOString();
  const id = typeof raw.id === 'string' && raw.id ? raw.id : newId();
  if (table === 'items') {
    return { ...ITEM_DEFAULTS, created_at: now, updated_at: now, ...raw, id };
  }
  if (table === 'item_photos') {
    return {
      id,
      item_id: '',
      ledger_id: DEMO_LEDGER_ID,
      storage_path: '',
      thumb_path: null,
      sort_order: 0,
      is_cover: false,
      kind: 'original',
      background: null,
      source_photo_id: null,
      dhash: null,
      enhance_meta: null,
      created_at: now,
      deleted_at: null,
      ...raw,
    };
  }
  if (table === 'staged_photos') {
    return {
      id,
      ledger_id: DEMO_LEDGER_ID,
      storage_path: '',
      thumb_path: null,
      original_filename: 'photo.jpg',
      captured_at: now,
      created_by: null,
      created_at: now,
      deleted_at: null,
      ...raw,
    };
  }
  if (table === 'comps') {
    return {
      id,
      item_id: '',
      ledger_id: DEMO_LEDGER_ID,
      source: 'eBay.ca',
      title: '',
      price: 0,
      currency: 'CAD',
      original_price: null,
      original_currency: null,
      condition: null,
      url: null,
      excluded: false,
      exclude_reason: null,
      captured_at: now,
      deleted_at: null,
      ...raw,
    };
  }
  if (table === 'research_jobs') {
    return {
      id,
      ledger_id: DEMO_LEDGER_ID,
      item_id: null,
      kind: 'research',
      mode: 'fast',
      status: 'queued',
      engine: null,
      payload: null,
      result: null,
      error: null,
      created_by: null,
      created_at: now,
      claimed_at: null,
      finished_at: null,
      ...raw,
    };
  }
  if (table === 'photo_jobs') {
    return {
      id,
      ledger_id: DEMO_LEDGER_ID,
      item_id: '',
      job_kind: 'enhance',
      status: 'queued',
      payload: null,
      result: null,
      error: null,
      created_at: now,
      finished_at: null,
      ...raw,
    };
  }
  return { id, ...raw };
}

export interface DemoQueryResult {
  data: unknown;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

export function executeDemoQuery(query: DemoQuery): DemoQueryResult {
  const store = getDemoStore();
  const tableName = query.table as keyof DemoTableMap;
  if (!DEMO_TABLES.includes(tableName)) {
    return { data: null, error: { message: `Unknown demo table: ${query.table}` } };
  }
  const rows = store.tables[tableName];

  if (query.action === 'insert') {
    const input = Array.isArray(query.values) ? query.values : [query.values ?? {}];
    const inserted = input.map((row) => withDefaults(query.table, { ...row }));
    rows.push(...inserted);
    if (query.select) {
      const projected = inserted.map((r) => project(r, query.select));
      if (query.single === 'single') {
        return { data: projected[0] ?? null, error: projected[0] ? null : { message: 'Insert returned no row' } };
      }
      if (query.single === 'maybeSingle') return { data: projected[0] ?? null, error: null };
      return { data: clone(projected), error: null };
    }
    return { data: null, error: null };
  }

  if (query.action === 'update') {
    const patch = (query.values as Record<string, unknown>) ?? {};
    const updated: Record<string, unknown>[] = [];
    const now = new Date().toISOString();
    for (const row of rows) {
      if (!matchesFilters(row, query.filters)) continue;
      Object.assign(row, patch);
      if (tableName === 'items') row.updated_at = now;
      updated.push(row);
    }
    if (query.select) {
      const projected = updated.map((r) => project(r, query.select));
      if (query.single === 'single') {
        return { data: projected[0] ?? null, error: projected[0] ? null : { message: 'No rows updated' } };
      }
      if (query.single === 'maybeSingle') return { data: projected[0] ?? null, error: null };
      return { data: clone(projected), error: null };
    }
    return { data: null, error: null };
  }

  if (query.action === 'delete') {
    const remaining = rows.filter((row) => !matchesFilters(row, query.filters));
    store.tables[tableName] = remaining;
    return { data: null, error: null };
  }

  // select
  let matched = rows.filter((row) => matchesFilters(row, query.filters));
  for (const order of [...query.orders].reverse()) {
    matched = [...matched].sort((a, b) => {
      const av = a[order.column];
      const bv = b[order.column];
      if (av === bv) return 0;
      if (av === null || av === undefined) return order.ascending ? -1 : 1;
      if (bv === null || bv === undefined) return order.ascending ? 1 : -1;
      if (typeof av === 'number' && typeof bv === 'number') {
        return order.ascending ? av - bv : bv - av;
      }
      return order.ascending
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
  }
  const count = matched.length;
  if (query.range) {
    matched = matched.slice(query.range[0], query.range[1] + 1);
  }
  if (typeof query.limit === 'number') {
    matched = matched.slice(0, query.limit);
  }
  if (query.head) return { data: null, error: null, count };
  const projected = matched.map((r) => project(r, query.select));
  if (query.single === 'single') {
    return {
      data: projected[0] ? clone(projected[0]) : null,
      error: projected.length === 1 ? null : { message: 'Row not found', code: 'PGRST116' },
      count,
    };
  }
  if (query.single === 'maybeSingle') {
    return { data: projected[0] ? clone(projected[0]) : null, error: null, count };
  }
  return { data: clone(projected), error: null, count };
}

/* ------------------------------------------------------------------ */
/* RPCs                                                                */
/* ------------------------------------------------------------------ */

export function executeDemoRpc(fn: string, args: Record<string, unknown> = {}): DemoQueryResult {
  const store = getDemoStore();
  const t = store.tables;

  switch (fn) {
    case 'ensure_ledger_membership':
      return { data: DEMO_LEDGER_ID, error: null };

    case 'find_similar_photos':
    case 'find_similar_items':
      return { data: [], error: null };

    case 'save_listing_drafts': {
      const item = t.items.find(
        (i) => i.id === args.p_item_id && i.ledger_id === args.p_ledger_id && !i.deleted_at
      );
      if (!item) return { data: false, error: null };
      item.listing_rewrite = {
        token: newId(),
        before: args.p_expected ?? item.listing_drafts ?? {},
        at: new Date().toISOString(),
      };
      item.listing_drafts = args.p_drafts ?? {};
      item.updated_at = new Date().toISOString();
      return { data: true, error: null };
    }

    case 'undo_listing_rewrite': {
      const item = t.items.find(
        (i) => i.id === args.p_item_id && i.ledger_id === args.p_ledger_id && !i.deleted_at
      );
      if (!item) return { data: false, error: null };
      const rewrite = item.listing_rewrite as { token?: string; before?: ListingDrafts } | null;
      const before = (rewrite?.before ?? {}) as ListingDrafts;
      const platform = String(args.p_platform ?? '') as keyof ListingDrafts;
      const drafts = { ...((item.listing_drafts ?? {}) as ListingDrafts) };
      if (before && platform) {
        (drafts as Record<string, unknown>)[platform as string] =
          (before as Record<string, unknown>)[platform as string] ?? null;
      }
      item.listing_drafts = drafts;
      item.listing_rewrite = null;
      item.updated_at = new Date().toISOString();
      return { data: true, error: null };
    }

    case 'consume_ledger_credit': {
      const ledger = t.ledgers.find((l) => l.id === args.p_ledger_id);
      if (!ledger) return { data: false, error: { message: 'Ledger not found' } };
      const kind = args.p_kind === 'cover' ? 'cover' : 'scan';
      const col = kind === 'cover' ? 'cover_credits' : 'scan_credits';
      const current = Number(ledger[col] ?? 0);
      const amount = Number(args.p_amount ?? 1);
      if (current < amount) return { data: false, error: null };
      ledger[col] = current - amount;
      return { data: true, error: null };
    }

    case 'refund_ledger_credit': {
      const ledger = t.ledgers.find((l) => l.id === args.p_ledger_id);
      if (!ledger) return { data: false, error: { message: 'Ledger not found' } };
      const kind = args.p_kind === 'cover' ? 'cover' : 'scan';
      const col = kind === 'cover' ? 'cover_credits' : 'scan_credits';
      ledger[col] = Number(ledger[col] ?? 0) + 1;
      return { data: true, error: null };
    }

    case 'claim_research_job': {
      const job = t.research_jobs.find((j) => j.id === args.p_job_id);
      if (!job) return { data: [], error: null };
      if (job.status !== 'queued') return { data: [], error: null };
      job.status = 'running';
      job.claimed_at = new Date().toISOString();
      return { data: [{ ...job }], error: null };
    }

    case 'finish_research_job': {
      const job = t.research_jobs.find((j) => j.id === args.p_job_id);
      if (!job) return { data: false, error: null };
      if (job.status === 'done' || job.status === 'failed') return { data: false, error: null };
      const ok = args.p_ok === true;
      job.status = ok ? 'done' : 'failed';
      job.result = ok ? (args.p_result as never) : null;
      job.error = ok ? null : String(args.p_error ?? 'Research failed');
      job.engine = (args.p_engine as never) ?? null;
      job.finished_at = new Date().toISOString();
      return { data: true, error: null };
    }

    case 'claim_cover_job': {
      const job = t.photo_jobs.find((j) => j.id === args.p_job_id && j.job_kind === 'cover');
      if (!job) return { data: [], error: null };
      if (job.status !== 'queued') return { data: [], error: null };
      job.status = 'running';
      return { data: [{ ...job }], error: null };
    }

    case 'finish_cover_job': {
      const job = t.photo_jobs.find((j) => j.id === args.p_job_id && j.job_kind === 'cover');
      if (!job) return { data: false, error: null };
      if (job.status === 'done' || job.status === 'failed') return { data: false, error: null };
      const ok = args.p_ok === true;
      job.status = ok ? 'done' : 'failed';
      job.result = ok ? (args.p_result as never) : null;
      job.error = ok ? null : String(args.p_error ?? 'Cover failed');
      job.finished_at = new Date().toISOString();
      return { data: true, error: null };
    }

    case 'insert_cover_photo': {
      const source = t.item_photos.find((p) => p.id === args.p_source_id);
      if (!source) return { data: null, error: { message: 'Source photo not found' } };
      for (const p of t.item_photos) {
        if (p.item_id === source.item_id) p.is_cover = false;
      }
      const id = newId();
      const minSort = Math.min(0, ...t.item_photos.filter((p) => p.item_id === source.item_id).map((p) => Number(p.sort_order ?? 0)));
      t.item_photos.push(
        withDefaults('item_photos', {
          id,
          item_id: source.item_id,
          ledger_id: source.ledger_id,
          storage_path: args.p_path,
          thumb_path: args.p_thumb_path,
          sort_order: minSort - 1,
          is_cover: true,
          kind: 'enhanced',
          background: args.p_background ?? null,
          source_photo_id: source.id,
          enhance_meta: args.p_meta ?? null,
        })
      );
      return { data: id, error: null };
    }

    case 'undo_cover_photo': {
      const photo = t.item_photos.find(
        (p) => p.id === args.p_photo_id && p.item_id === args.p_item_id
      );
      if (!photo) return { data: null, error: { code: 'P0002', message: 'Photo not found' } };
      photo.deleted_at = new Date().toISOString();
      const remaining = t.item_photos.filter((p) => p.item_id === args.p_item_id && !p.deleted_at);
      const original = remaining.find((p) => p.kind === 'original');
      for (const p of remaining) p.is_cover = original ? p.id === original.id : false;
      return { data: null, error: null };
    }

    case 'undo_post_ready_photos':
      return { data: null, error: null };

    default:
      return { data: null, error: { message: `Demo RPC not implemented: ${fn}` } };
  }
}

/* ------------------------------------------------------------------ */
/* Convenience helpers used by demo routes                             */
/* ------------------------------------------------------------------ */

export function getDemoItem(id: string): Record<string, unknown> | null {
  const store = getDemoStore();
  return store.tables.items.find((i) => i.id === id && !i.deleted_at) ?? null;
}

export function getDemoLedgerSettings(): Record<string, unknown> {
  return getDemoStore().tables.ledgers[0] ?? { ...DEMO_LEDGER_DEFAULT };
}

export function demoWorkspaceFromStore(): WorkspaceContext {
  const row = getDemoLedgerSettings();
  return {
    name: String(row.name ?? DEMO_WORKSPACE_DEFAULT.name),
    sku_prefix: String(row.sku_prefix ?? DEMO_WORKSPACE_DEFAULT.sku_prefix),
    currency: row.currency === 'USD' ? 'USD' : 'CAD',
    ebay_marketplace: row.ebay_marketplace === 'EBAY_US' ? 'EBAY_US' : 'EBAY_CA',
    location_label: String(row.location_label ?? DEMO_WORKSPACE_DEFAULT.location_label),
  };
}

export function nextDemoItemNumber(prefix: string): string {
  const store = getDemoStore();
  let max = 0;
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
  for (const item of store.tables.items) {
    if (item.is_draft || item.deleted_at) continue;
    const m = re.exec(String(item.item_number ?? ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

export function demoUserName(): string {
  return DEMO_USER_EMAIL;
}

export function demoUserId(): string {
  return DEMO_USER_ID;
}

export type { CompListing, ResearchJob };
