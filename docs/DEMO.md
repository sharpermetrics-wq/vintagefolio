# VintageFolio Demo Mode

Demo Mode runs the full VintageFolio workspace locally with **no external services**:
no Supabase project, no Gemini key, no eBay API and no R2 bucket.

## Run it

```bash
npm install
npm run demo:seed   # regenerate the local placeholder product photos in public/demo/
npm run demo        # build + start on http://localhost:3100 (override with PORT=...)
# or hot-reload development:
npm run demo:dev
```

`npm run demo` sets both flags for you:

```bash
DEMO_MODE=1 NEXT_PUBLIC_DEMO_MODE=1
```

Open `http://localhost:3100` or `http://127.0.0.1:3100`. `next.config.ts` allowlists
loopback and current LAN addresses for Next 16 dev resources so the client hydrates
from either host.

With both flags unset, behaviour is unchanged: the app uses Supabase, Gemini, eBay and
R2 exactly as before.

## What demo mode provides

- **Fixed identity & workspace** — user `demo@mapleandpine.ca` owns **Maple & Pine
  Vintage** (`MP` SKU prefix, CAD currency, `EBAY_CA` marketplace, Kitchener, ON).
- **In-memory seeded data** (`src/lib/demo-store.ts`) behind the existing server
  helpers and a Supabase-compatible client shim:
  - 23 vintage items with mixed statuses (14 unsold, 9 sold), prices, aesthetics,
    comps, research results, listing drafts and stale/listed states.
  - 4 photos waiting in the Photo Inbox (staging).
  - 10+ cover credits and 48 scan credits; metering RPCs are simulated in memory.
- **Persistence during a server session** — the seed lives on `globalThis`, so
  research, listing rewrites, photo uploads, covers and settings changes are shared
  across pages. Restarting the server resets the demo to its seed.
- **Canned AI with a short delay** (`src/lib/demo-ai.ts`) — research, sourcing,
  listing drafts (Warm / Collector / Short across Marketplace / eBay / Etsy) and
  Cover Studio return realistic local results instead of calling Gemini or eBay.
- **Local storage** — seeded photos are generated PNGs in `public/demo/`; uploads go
  through `/api/demo/object` and are kept in memory for the session.
- **Demo endpoints** — `/api/demo/db` (query/RPC shim) and `/api/demo/object`
  (local object store). Both return 404 when demo mode is off.

## Seeded showcase flow

1. `/add?staging=1` — Photo Inbox with staged photos.
2. `/item/00000000-0000-4000-8000-000000001001` — Walnut Belt-Drive Turntable.
   Click **Fast** or **Detailed** under Research to populate the price range,
   buy rating and eBay.ca comps (live demo job).
3. Click **Write listings** — the listing generator auto-generates Marketplace,
   eBay and Etsy drafts (Warm / Collector / Short tones).
4. On any researched item, use **Cover Studio** → pick a background → **Generate
   cover** to see Before/After tiles and Undo cover.
5. `/ledger` shows sold history and profit/cash figures derived from the seeded sold
   items; `/source` runs canned sourcing research.

## Screenshots

Documentation screenshots live in `docs/screenshots/` (1440×900):

- `01-inventory.png` — inventory board
- `02-item.png` — item detail
- `03-research-comps.png` — research panel with price range and comps populated
- `04-listings.png` — listings queue
- `05-listings-drafts.png` — listing generator with Marketplace/eBay/Etsy drafts
- `06-ledger.png` — ledger
- `07-sourcing.png` — sourcing mode
- `08-cover-studio.png` — Cover Studio with generated Before/After

## Tests

`src/lib/demo-mode.test.ts` covers the demo flag, seed data, query/RPC shim and
canned AI. `src/lib/next-config.test.ts` guards the dev-origin allowlist. Normal-mode
tests remain unchanged.
