import { signedUrlCache } from './signed-url-cache';
import {
  PHOTO_DUPLICATE_MAX_DISTANCE,
  hammingDistance,
  isValidDhash,
} from './dhash';
import type { ResearchResult } from './types';

/** pg_trgm similarity at or above which a scanned title is reported as a possible duplicate. */
export const TEXT_DUPLICATE_MIN_SCORE = 0.45;
export const TEXT_DUPLICATE_LIMIT = 3;

export type DupeKind = 'photo' | 'text';

export interface DupeMatch {
  /** Stable key for dismissal: `${kind}:${itemId}`. */
  key: string;
  kind: DupeKind;
  itemId: string;
  itemNumber: string;
  title: string;
  status: 'unsold' | 'sold';
  thumbPath: string | null;
  /** Hamming distance for photo matches. */
  distance?: number;
  /** pg_trgm similarity for text matches. */
  score?: number;
}

export interface PhotoRpcRow {
  probe_hash: string;
  photo_id: string;
  item_id: string;
  item_number: string;
  title: string;
  status: string;
  thumb_path: string | null;
  distance: number;
}

export interface TextRpcRow {
  item_id: string;
  item_number: string;
  title: string;
  status: string;
  thumb_path: string | null;
  score: number;
}

function normStatus(status: string): 'unsold' | 'sold' {
  return status === 'sold' ? 'sold' : 'unsold';
}

export function matchKey(kind: DupeKind, itemId: string): string {
  return `${kind}:${itemId}`;
}

/** Group visual matches by the probe hash that produced them; one entry per inventory item, closest first. */
export function groupPhotoMatches(rows: PhotoRpcRow[]): Map<string, DupeMatch[]> {
  const byHash = new Map<string, Map<string, DupeMatch>>();
  for (const r of rows) {
    const perItem = byHash.get(r.probe_hash) ?? new Map<string, DupeMatch>();
    const existing = perItem.get(r.item_id);
    if (!existing || (existing.distance ?? 64) > r.distance) {
      perItem.set(r.item_id, {
        key: matchKey('photo', r.item_id),
        kind: 'photo',
        itemId: r.item_id,
        itemNumber: r.item_number,
        title: r.title,
        status: normStatus(r.status),
        thumbPath: r.thumb_path,
        distance: r.distance,
      });
    }
    byHash.set(r.probe_hash, perItem);
  }
  const out = new Map<string, DupeMatch[]>();
  for (const [hash, perItem] of byHash) {
    out.set(
      hash,
      [...perItem.values()].sort(
        (a, b) => (a.distance ?? 64) - (b.distance ?? 64) || a.itemNumber.localeCompare(b.itemNumber)
      )
    );
  }
  return out;
}

/** Merge several hash-match lists (all photos of one item) into one deduped list, closest first. */
export function mergeMatches(lists: DupeMatch[][]): DupeMatch[] {
  const best = new Map<string, DupeMatch>();
  for (const list of lists) {
    for (const m of list) {
      const cur = best.get(m.key);
      const curRank = cur ? (cur.distance ?? 64) - (cur.score ?? 0) : Infinity;
      const rank = (m.distance ?? 64) - (m.score ?? 0);
      if (!cur || rank < curRank) best.set(m.key, m);
    }
  }
  return [...best.values()].sort(
    (a, b) =>
      ((a.distance ?? 64) - (a.score ?? 0)) - ((b.distance ?? 64) - (b.score ?? 0)) ||
      a.itemNumber.localeCompare(b.itemNumber)
  );
}

export function textRowsToMatches(rows: TextRpcRow[]): DupeMatch[] {
  return rows
    .filter((r) => r.score >= TEXT_DUPLICATE_MIN_SCORE)
    .map<DupeMatch>((r) => ({
      key: matchKey('text', r.item_id),
      kind: 'text',
      itemId: r.item_id,
      itemNumber: r.item_number,
      title: r.title,
      status: normStatus(r.status),
      thumbPath: r.thumb_path,
      score: r.score,
    }))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, TEXT_DUPLICATE_LIMIT);
}

export function visibleMatches(matches: DupeMatch[], dismissed: readonly string[]): DupeMatch[] {
  if (dismissed.length === 0) return matches;
  const skip = new Set(dismissed);
  return matches.filter((m) => !skip.has(m.key));
}

export function matchLabel(m: Pick<DupeMatch, 'itemNumber' | 'status'>): string {
  return m.status === 'sold' ? `${m.itemNumber} (sold)` : m.itemNumber;
}

export function matchHeadline(m: DupeMatch): string {
  return m.kind === 'photo'
    ? `Looks like ${matchLabel(m)}`
    : `Possible duplicate: ${matchLabel(m)}`;
}

const UNKNOWN_MAKER = /^(unknown|none|n\/a|unmarked|unidentified|not (visible|identified))\b/i;

export interface TextProbe {
  title: string;
  maker: string | null;
  category: string | null;
}

/** Build the RPC probe from a finished scan. Title falls back to the first 80 chars of the description. */
export function buildTextProbe(
  result: Pick<ResearchResult, 'description' | 'assigned_aesthetic' | 'investigationNotes'> | null,
  itemTitle: string
): TextProbe | null {
  const description = result?.description && result.description !== 'UNKNOWN' ? result.description : '';
  const title = (itemTitle.trim() || description.slice(0, 80)).trim();
  if (!title) return null;
  const makerRaw = result?.investigationNotes?.makerMark?.trim() ?? '';
  const maker = makerRaw && !UNKNOWN_MAKER.test(makerRaw) ? makerRaw.slice(0, 80) : null;
  const category = result?.assigned_aesthetic?.trim() || null;
  return { title: title.slice(0, 120), maker, category };
}

export interface CardHashes {
  id: string;
  hashes: (string | null | undefined)[];
}

export interface LocalDupe {
  otherId: string;
  distance: number;
}

/**
 * Within-batch duplicates: for every card, the other cards owning a photo within `maxDistance`
 * of one of its photos. Symmetric. Cards that are the same entity are never compared.
 */
export function findCardDuplicates(
  cards: CardHashes[],
  maxDistance: number = PHOTO_DUPLICATE_MAX_DISTANCE
): Record<string, LocalDupe[]> {
  const out: Record<string, LocalDupe[]> = {};
  for (let i = 0; i < cards.length; i += 1) {
    for (let j = i + 1; j < cards.length; j += 1) {
      let best = Infinity;
      for (const a of cards[i].hashes) {
        if (!isValidDhash(a)) continue;
        for (const b of cards[j].hashes) {
          if (!isValidDhash(b)) continue;
          best = Math.min(best, hammingDistance(a, b));
        }
      }
      if (best <= maxDistance) {
        (out[cards[i].id] ??= []).push({ otherId: cards[j].id, distance: best });
        (out[cards[j].id] ??= []).push({ otherId: cards[i].id, distance: best });
      }
    }
  }
  return out;
}

// ---- RPC wrappers (thin; the logic worth testing lives above and in the SQL) ----

interface RpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export async function fetchPhotoMatches(
  client: RpcClient,
  hashes: string[],
  maxDistance: number = PHOTO_DUPLICATE_MAX_DISTANCE
): Promise<Map<string, DupeMatch[]>> {
  const unique = [...new Set(hashes.filter(isValidDhash))];
  if (unique.length === 0) return new Map();
  const { data, error } = await client.rpc('find_similar_photos', {
    p_hashes: unique,
    p_max_distance: maxDistance,
  });
  if (error) throw new Error(error.message);
  return groupPhotoMatches((data ?? []) as PhotoRpcRow[]);
}

export async function fetchTextMatches(
  client: RpcClient,
  probe: TextProbe,
  excludeItemId: string | null
): Promise<DupeMatch[]> {
  const { data, error } = await client.rpc('find_similar_items', {
    p_title: probe.title,
    p_maker: probe.maker,
    p_category: probe.category,
    p_exclude_item_id: excludeItemId,
    p_limit: TEXT_DUPLICATE_LIMIT,
    p_min_score: TEXT_DUPLICATE_MIN_SCORE,
  });
  if (error) throw new Error(error.message);
  return textRowsToMatches((data ?? []) as TextRpcRow[]);
}

/** Signed thumbnail URLs for match thumbnails (cached in memory until ~5 min before expiry). */
export async function signThumbPaths(paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))].slice(0, 100);
  if (unique.length === 0) return {};
  try {
    return await signedUrlCache.get(unique);
  } catch {
    return {};
  }
}

// ---- "Not a duplicate" dismissals persist per browser so a reviewed batch does not re-nag. ----

const DISMISS_STORAGE_KEY = 'tr-dupe-dismissed-v1';

export function loadDismissed(storage: Pick<Storage, 'getItem'> | undefined): Record<string, string[]> {
  try {
    const raw = storage?.getItem(DISMISS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string');
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDismissed(
  storage: Pick<Storage, 'setItem'> | undefined,
  value: Record<string, string[]>
): void {
  try {
    storage?.setItem(DISMISS_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private mode / quota: dismissals just won't persist.
  }
}
