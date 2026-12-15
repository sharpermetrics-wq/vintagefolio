export type InventoryReturn = {
  origin: '/' | '/sold';
  itemId: string;
  query: string;
  status: 'unsold' | 'sold' | 'stale' | 'all';
  group: 'aesthetic' | 'newest' | 'oldest';
  sort: 'newest' | 'fastest' | 'highest';
  scrollY: number;
  entered: boolean;
};

const key = 'vintagefolio:inventory-return';
export function readInventoryReturn(): InventoryReturn | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (!value || !['/', '/sold'].includes(value.origin) || typeof value.itemId !== 'string' || typeof value.query !== 'string' || !['unsold', 'sold', 'stale', 'all'].includes(value.status) || !['aesthetic', 'newest', 'oldest'].includes(value.group) || !['newest', 'fastest', 'highest'].includes(value.sort) || typeof value.scrollY !== 'number' || !Number.isFinite(value.scrollY) || value.scrollY < 0 || typeof value.entered !== 'boolean') return null;
    return value;
  } catch { return null; }
}
export function writeInventoryReturn(value: InventoryReturn | null) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* Storage may be unavailable; navigation still works. */ }
}
