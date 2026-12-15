# Posting with a browser agent

VintageFolio writes the listings. It does not post them for you. This guide shows one way to close that gap with any browser-automation agent (the author uses Hermes with a headless browser), and what to watch out for.

## What VintageFolio hands off

For each item, `items.listing_drafts` holds one draft per channel, keyed `marketplace`, `ebay` and `etsy` (see `ListingDrafts` in `src/lib/types.ts`). Each draft has a `title`, a `body`, optional `tags` (Etsy) and a list of labelled `fields`. Cover and post-ready 4:5 photos live in the `item-photos` storage bucket and are listed in `item_photos`.

After a draft is copied or posted, the app records it in `listing_drafts.copied` (set by the Copy button), so you can see what has already gone out.

Read the data with your own Supabase credentials (the app's row-level security applies), or open the item's Listings page and copy from the UI.

## A generic agent recipe

1. Pick an item that has drafts for the channel you want and is not yet marked as copied.
2. Download its post-ready photos (signed URLs from `/api/photos/signed-urls`, or from storage).
3. Open the platform in a browser that is already signed in to your own account.
4. Fill in the title, description, price and photos from the draft, then review the preview.
5. Publish, then set the channel flag in `copied` so you can see what has gone out.

Give the agent a short prompt per channel, for example: "Open Facebook Marketplace, create a new item listing using this title, description, price and these photos. Stop at the preview and show me before publishing." Keeping a human approval at the publish step is the safest default.

## Practical notes

- Use your own accounts and your own logged-in browser session. Never put credentials in the repo or in prompts.
- Post at a human pace. Bursts of listings look like abuse and can get accounts limited.
- Marketplace and Etsy change their forms often. Expect to adjust your agent's instructions now and then.
- Automated posting may be against a platform's terms of service. Check them for each channel and use this at your own risk. eBay and Etsy also offer official listing APIs, which are the sturdier route if you are building something long-term.
