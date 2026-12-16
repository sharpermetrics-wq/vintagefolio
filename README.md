# VintageFolio

**The photo-first workspace for vintage resellers.** Snap your finds, get price research grounded in live eBay listings and web-searched sold prices, and turn one set of photos into platform-ready listings for Facebook Marketplace, eBay and Etsy. A full cash-basis ledger tracks every dollar.

Open source, self-hostable, MIT licensed.

![Walkthrough](docs/media/walkthrough.gif)

[Watch the short demo video](docs/walkthrough.mp4)

## Why it's different

- **Honest AI.** Research is grounded in live eBay listings (Browse API) plus sold prices found by web search, not invented numbers. eBay does not offer sold data through an open API, so treat sold figures as a guide. Listings use a collector's voice instead of hype, and nothing is claimed that the photos and comps don't support.
- **Photo-first.** Drop a pile of photos and they auto-group by capture time. One tap turns a group into an item.
- **Three depths of research.** Fast, Lightning and Detailed, so you spend tokens only when an item is worth it.
- **One set of photos, three listings.** Each channel gets its own title length, tags and tone (warm, collector or short): Marketplace (100 characters), eBay (80), Etsy (140 plus 13 tags).
- **AI Cover Studio.** Swap a messy background for a clean one and get post-ready 4:5 photos.
- **Real ledger.** Cost, sale, fees and profit per item on a cash basis, with per-workspace currency (CAD or USD).
- **Multi-tenant by design.** Row-level security keeps every workspace isolated, with SQL tests that prove it.
- **Posting is up to you.** VintageFolio produces copy-ready listings. See [docs/agent-posting.md](docs/agent-posting.md) for pairing it with a browser agent.

| Research | Listings | Ledger |
|---|---|---|
| ![](docs/screenshots/03-research-comps.png) | ![](docs/screenshots/05-listings-drafts.png) | ![](docs/screenshots/06-ledger.png) |

## How it compares

Most resale tools are built around posting to many marketplaces. VintageFolio is built around deciding what to list, at what price, and what you actually made. A few things we have not seen together elsewhere:

- Prices grounded in live listings and web-searched sold prices, shown next to the item, instead of a guess.
- Research depth you choose per item, so you only spend on the pieces worth it.
- A cash-basis ledger in the same workspace as your inventory.
- Open source and self-hostable, with your data in your own database.

It is young and does not try to do everything. There is no built-in cross-posting; see [docs/agent-posting.md](docs/agent-posting.md) for one way to add it.

## Try it in 60 seconds (demo mode)

No Supabase, API keys or accounts needed. Demo mode loads a sample shop, "Maple & Pine Vintage", with realistic inventory.

```bash
git clone https://github.com/sharpermetrics-wq/vintagefolio.git
cd vintagefolio
npm install
DEMO_MODE=1 NEXT_PUBLIC_DEMO_MODE=1 npm run dev   # http://localhost:3000
```

In demo mode, AI results are canned samples. Nothing leaves your machine.

## Run it for real

### Prerequisites

- Node.js 20.9+
- A Supabase project with Google OAuth and/or Email Magic Link enabled, and `<APP_URL>/auth/callback` as a redirect URL
- A Gemini API key
- Optional: eBay developer keys (live listing comps), Cloudflare R2 (photo storage), DeepSeek key (fallback model)

### Environment variables

Copy `.env.example` to `.env.local` and fill it in:

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Supabase project API
- `SUPABASE_SERVICE_ROLE_KEY`: server-side only, never in the browser
- `GEMINI_API_KEY`: research, sourcing and listing generation
- `GEMINI_FAST_MODEL` / `GEMINI_DETAILED_MODEL`: optional model overrides
- `DEEPSEEK_API_KEY`: silent fallback if Gemini fails
- `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`: eBay Browse API comps

## Database

One migration creates the whole schema: `supabase/migrations/20261201000001_vintagefolio_v1.sql`. Apply it to a fresh project with the Supabase CLI or SQL Editor:

```bash
supabase db push
```

It creates the tenant tables (ledgers, ledger_members, items, item_photos, comps, staged_photos, research_jobs, photo_jobs, listings, credit_events), per-ledger RLS, the private `item-photos` bucket with strict `{ledgerId}/...` object policies, and the RPCs the app uses (`ensure_ledger_membership`, `consume_ledger_credit`, `refund_ledger_credit`, `claim_research_job`, `finish_research_job`, `claim_next_photo_job`, `insert_post_ready_photo`, `save_listing_drafts`, `undo_listing_rewrite`, duplicate finders).

A workspace is provisioned automatically on first sign-in (`ensure_ledger_membership`). New workspaces start with 5 scan and 2 cover credits as a cost guard for your own API keys. Raise them in the `ledgers` table or the migration defaults. Owners edit shop settings at `/settings`.

## Development & verification

```bash
npm install
npm run dev        # http://localhost:3000
npm run typecheck  # tsc --noEmit
npm run lint       # ESLint
npm test           # Vitest: unit suite + embedded-Postgres schema/RLS/credit tests
npm run build      # Production Next.js build
```

The SQL tests (`src/lib/vintagefolio-sql.test.ts`) start a throwaway embedded Postgres, stub the Supabase `auth`/`storage` schemas, apply the migration and assert tenant isolation, storage confinement, credit metering/refunds, and optimistic listing saves.

## Photo worker

`photo-worker/` (Python) turns queued item photos into post-ready 4:5 copies and writes them to `{ledger_id}/{item_id}/postready-{uuid}.jpg`. Configured from environment variables only (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). 

## Contributing

Issues and PRs are welcome. Run `npm run typecheck && npm run lint && npm test` before opening a PR.

## License

MIT. See [LICENSE](LICENSE).

eBay, Etsy and Facebook are trademarks of their respective owners. This project is not affiliated with them. Check each platform's terms before automating posting or using their data commercially.
