import { beforeEach, describe, expect, it, vi } from 'vitest';
import SoldPage from './page';

const mocks = vi.hoisted(() => ({ session: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/auth-server', () => ({ getPageSession: mocks.session }));
vi.mock('@/lib/inventory-server', () => ({ fetchInventoryItems: mocks.fetch }));

const workspace = { name: 'Shop', sku_prefix: 'VF', currency: 'USD', ebay_marketplace: 'EBAY_US', location_label: '' };

describe('/sold authorization', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.fetch.mockResolvedValue([]); });
  it('does not fetch inventory when the session guard redirects', async () => {
    mocks.session.mockRejectedValue(new Error('redirect:/login'));
    await expect(SoldPage()).rejects.toThrow('redirect:/login');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('loads sold-vault inventory scoped to the signed-in workspace', async () => {
    mocks.session.mockResolvedValue({ isConfigured: true, user: { email: 'a@example.com' }, ledgerId: 'ledger-a', workspace });
    const view = await SoldPage();
    expect(mocks.fetch).toHaveBeenCalledWith('ledger-a', { soldVault: true });
    expect(view.props.children.props.mode).toBe('sold-vault');
  });
});
