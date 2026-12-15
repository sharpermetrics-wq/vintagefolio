import type { SupabaseClient } from '@supabase/supabase-js';
import type { LedgerStorage } from '@/lib/storage';
import type { CoverPreset } from '@/lib/cover-presets';
import { OUT_OF_COVER_CREDITS } from '@/lib/cover-presets';
import type { GeneratedCover, NormalizedCover } from '@/lib/cover-ai';

/**
 * AI cover job orchestration (POST /api/photos/cover). Order is the contract:
 *   ownership (session) -> admin insert photo_jobs(job_kind 'cover') -> consume_ledger_credit
 *   (session; false => admin finish(false) + 402) -> admin claim_cover_job -> download full-res
 *   -> Gemini edit -> sharp normalise -> upload cover + thumb -> admin insert_cover_photo
 *   -> admin finish_cover_job(true) (false => undo + delete objects + error).
 *   Any throw after the debit: admin finish_cover_job(false) FIRST, then admin
 *   refund_ledger_credit, then delete uploaded objects.
 * `admin` is service-role: every id it receives was verified against `ledgerId` first.
 */

export interface CoverDeps {
  supabase: SupabaseClient;
  admin: SupabaseClient;
  storage: LedgerStorage;
  ledgerId: string;
  generate: (source: Buffer, preset: CoverPreset) => Promise<GeneratedCover>;
  normalize: (image: Buffer) => Promise<NormalizedCover>;
  newId?: () => string;
}

export interface CoverInput {
  itemId: string;
  sourcePhotoId: string;
  preset: CoverPreset;
}

export type CoverOutcome =
  | { status: 200; body: { photoId: string; preset: CoverPreset; jobId: string; coverPath: string; thumbPath: string } }
  | { status: 400 | 402 | 404 | 409 | 500 | 502; body: { error: string; refunded?: boolean } };

class CoverError extends Error {
  constructor(message: string, readonly status: 404 | 409 | 500 | 502 = 500) {
    super(message);
  }
}

const SAFE_ERRORS = new Set([
  'The AI did not return a cover image. Try again.',
  'GEMINI_API_KEY is not configured on the server',
]);

function publicMessage(err: unknown): string {
  if (err instanceof CoverError) return err.message;
  const msg = err instanceof Error ? err.message : '';
  return SAFE_ERRORS.has(msg) ? msg : 'Cover generation failed. Try again.';
}

async function finishCover(admin: SupabaseClient, jobId: string, ok: boolean, result: unknown, error: string | null) {
  const { data, error: rpcErr } = await admin.rpc('finish_cover_job', {
    p_job_id: jobId,
    p_ok: ok,
    p_result: result,
    p_error: error,
  });
  if (rpcErr) throw new Error(`finish_cover_job failed: ${rpcErr.message}`);
  return data === true;
}

export async function runCoverJob(deps: CoverDeps, input: CoverInput): Promise<CoverOutcome> {
  const { supabase, admin, storage, ledgerId } = deps;
  const newId = deps.newId ?? (() => crypto.randomUUID());

  // 1. Ownership (session client: RLS + explicit ledger filters).
  const [{ data: item, error: itemErr }, { data: source, error: sourceErr }] = await Promise.all([
    supabase.from('items').select('id, ledger_id').eq('id', input.itemId).eq('ledger_id', ledgerId)
      .is('deleted_at', null).maybeSingle(),
    supabase.from('item_photos').select('id, item_id, ledger_id, storage_path').eq('id', input.sourcePhotoId)
      .eq('item_id', input.itemId).eq('ledger_id', ledgerId).is('deleted_at', null).maybeSingle(),
  ]);
  if (itemErr || sourceErr) return { status: 500, body: { error: 'Could not load the item' } };
  if (!item || item.ledger_id !== ledgerId) return { status: 404, body: { error: 'Item not found' } };
  if (!source || source.ledger_id !== ledgerId || source.item_id !== item.id) {
    return { status: 404, body: { error: 'Photo not found' } };
  }
  const sourcePath = String(source.storage_path ?? '');
  if (!sourcePath.startsWith(`${ledgerId}/`)) return { status: 404, body: { error: 'Photo not found' } };

  // 2. Cover job row (admin: job_kind is not client-writable).
  const { data: jobRow, error: insertErr } = await admin
    .from('photo_jobs')
    .insert({
      ledger_id: ledgerId,
      item_id: item.id,
      job_kind: 'cover',
      payload: { sourcePhotoId: source.id, preset: input.preset },
    })
    .select('id, ledger_id, item_id')
    .single();
  if (insertErr?.code === '23505') {
    return { status: 409, body: { error: 'A cover is already being made for this item' } };
  }
  if (insertErr || !jobRow || jobRow.ledger_id !== ledgerId) {
    return { status: 500, body: { error: 'Could not start the cover job' } };
  }
  const jobId = String(jobRow.id);

  // 3. Debit BEFORE any AI call (session client: member-checked in SQL).
  const { data: consumed, error: consumeErr } = await supabase.rpc('consume_ledger_credit', {
    p_ledger_id: ledgerId,
    p_kind: 'cover',
    p_ref_id: jobId,
    p_amount: 1,
  });
  if (consumeErr || consumed !== true) {
    const reason = consumeErr ? 'Credit check failed' : OUT_OF_COVER_CREDITS;
    await finishCover(admin, jobId, false, null, reason).catch((e) => console.error(e instanceof Error ? e.message : e));
    return consumeErr
      ? { status: 500, body: { error: reason } }
      : { status: 402, body: { error: OUT_OF_COVER_CREDITS } };
  }

  const uploaded: string[] = [];
  let photoId: string | null = null;
  try {
    // 4. Claim.
    const { data: claimed, error: claimErr } = await admin.rpc('claim_cover_job', { p_job_id: jobId });
    const claimedRow = Array.isArray(claimed) ? claimed[0] : null;
    if (claimErr || !claimedRow || claimedRow.ledger_id !== ledgerId) {
      throw new CoverError('This cover job is already running', 409);
    }

    // 5. Full-res source -> Gemini -> sharp.
    const original = await storage.downloadBuffer(sourcePath);
    const generated = await deps.generate(original, input.preset);
    const normalized = await deps.normalize(generated.image);

    // 6. Upload both objects under {ledgerId}/{itemId}/.
    const uid = newId();
    const coverPath = `${ledgerId}/${item.id}/cover-${uid}.jpg`;
    const thumbPath = `${ledgerId}/${item.id}/thumb-cover-${uid}.webp`;
    await Promise.all([
      storage.uploadBuffer(coverPath, normalized.jpeg, 'image/jpeg').then(() => uploaded.push(coverPath)),
      storage.uploadBuffer(thumbPath, normalized.thumb, 'image/webp').then(() => uploaded.push(thumbPath)),
    ]);

    // 7. Register the non-destructive cover photo.
    const { data: insertedId, error: coverErr } = await admin.rpc('insert_cover_photo', {
      p_job_id: jobId,
      p_source_id: source.id,
      p_path: coverPath,
      p_thumb_path: thumbPath,
      p_background: input.preset,
      p_meta: {
        engine: 'gemini',
        model: generated.model,
        preset: input.preset,
        width: normalized.width,
        height: normalized.height,
        generated_at: new Date().toISOString(),
      },
    });
    if (coverErr || typeof insertedId !== 'string') {
      throw new Error(`insert_cover_photo failed: ${coverErr?.message ?? 'no id'}`);
    }
    photoId = insertedId;

    // 8. Finish; only a real transition may return the result.
    const finished = await finishCover(admin, jobId, true, { photoId, preset: input.preset }, null);
    if (!finished) throw new CoverError('This cover job was already closed.', 409);

    return { status: 200, body: { photoId, preset: input.preset, jobId, coverPath, thumbPath } };
  } catch (err) {
    const internal = (err instanceof Error ? err.message : String(err)).slice(0, 900) || 'Cover failed';
    console.error('Cover job failed:', internal);
    // ORDER MATTERS: mark failed first (refund requires status 'failed'), then refund.
    await finishCover(admin, jobId, false, null, internal).catch((e) =>
      console.error('Marking cover job failed did not save:', e instanceof Error ? e.message : e)
    );
    const { data: refunded, error: refundErr } = await admin.rpc('refund_ledger_credit', {
      p_ledger_id: ledgerId,
      p_kind: 'cover',
      p_ref_id: jobId,
      p_note: internal,
    });
    if (refundErr) console.error('Cover credit refund failed:', refundErr.message);
    if (photoId) {
      // The row was inserted but the job did not complete: retire it (restores the old cover).
      const { error: undoErr } = await supabase.rpc('undo_cover_photo', { p_item_id: item.id, p_photo_id: photoId });
      if (undoErr) console.error('Retiring orphan cover failed:', undoErr.message);
    }
    if (uploaded.length > 0) {
      await storage.deleteObjects(uploaded).catch((e) =>
        console.error('Cover object cleanup failed:', e instanceof Error ? e.message : e)
      );
    }
    const status = err instanceof CoverError ? err.status : 502;
    return { status, body: { error: publicMessage(err), refunded: refunded === true } };
  }
}
