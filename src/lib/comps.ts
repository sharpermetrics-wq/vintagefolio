import type { CompListing, CurrencyCode, ResearchEbayComp } from './types';
import type { WorkspaceContext } from './workspace';

/** Client-side mirror of research-server toCompRows: eBay comps -> CompListing (price + currency). */
export function ebayCompsToListings(
  comps: readonly ResearchEbayComp[] | undefined,
  ctx: {
    idPrefix: string;
    itemId: string;
    ledgerId: string;
    capturedAt: string;
    workspace: Pick<WorkspaceContext, 'currency' | 'ebay_marketplace'>;
  }
): CompListing[] {
  return (comps ?? []).map((c, idx) => {
    const reported = String(c.currency || '').toUpperCase();
    const currency: CurrencyCode =
      reported === 'CAD' || reported === 'USD' ? reported : ctx.workspace.currency;
    const price = typeof c.price === 'number' && Number.isFinite(c.price) ? c.price : 0;
    return {
      id: `${ctx.idPrefix}-comp-${idx}`,
      item_id: ctx.itemId,
      ledger_id: ctx.ledgerId,
      source: c.source || (ctx.workspace.ebay_marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com'),
      title: c.title,
      price,
      currency,
      original_price: price,
      original_currency: reported || currency,
      condition: c.condition ?? null,
      url: c.itemWebUrl,
      excluded: false,
      exclude_reason: null,
      captured_at: ctx.capturedAt,
    };
  });
}
