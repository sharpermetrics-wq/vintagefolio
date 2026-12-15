import { after, type NextRequest } from 'next/server';
import { isDemoMode } from '@/lib/demo-mode';
import { wakePhotoWorker } from '@/lib/photo-worker-wake';
import { photoJobId, photoJson, postReadyContext, postReadyGallery } from '@/lib/post-ready-server';

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const ctx = await postReadyContext(searchParams.get('itemId'));
  if (ctx.response) return ctx.response;
  const { db, item } = ctx;
  if (searchParams.get('photos') === '1') {
    try {
      return photoJson({ photos: await postReadyGallery(db, item) });
    } catch {
      return photoJson({ error: 'Photos unavailable' }, 500);
    }
  }
  const jobId = searchParams.get('jobId');
  if (jobId !== null && !photoJobId.safeParse(jobId).success) {
    return photoJson({ error: 'Invalid photo job ID' }, 400);
  }
  let query = db.from('photo_jobs').select('id,status,result').eq('item_id', item.id).eq('ledger_id', item.ledger_id)
    .eq('job_kind', 'enhance');
  if (jobId) query = query.eq('id', jobId);
  const { data: job, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return photoJson({ error: 'Photo status unavailable' }, 500);
  if (jobId && !job) return photoJson({ error: 'Photo job not found' }, 404);
  return photoJson({ job });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const ctx = await postReadyContext(body?.itemId);
  if (ctx.response) return ctx.response;
  const { db, item } = ctx;
  const { data, error } = await db.from('photo_jobs').insert({
    ledger_id: item.ledger_id,
    item_id: item.id,
    ...(isDemoMode()
      ? { status: 'done', result: { photos: [] }, finished_at: new Date().toISOString() }
      : {}),
  }).select('id').single();
  if (!error && data) {
    scheduleWake();
    return photoJson({ jobId: data.id }, 202);
  }
  if (error?.code === '23505') {
    const { data: active } = await db.from('photo_jobs').select('id').eq('item_id', item.id)
      .eq('ledger_id', item.ledger_id).in('status', ['queued', 'running']).maybeSingle();
    if (active) return photoJson({ jobId: active.id }, 202);
    return photoJson({ error: 'A photo job just finished. Try again.' }, 409);
  }
  return photoJson({ error: 'Could not queue photos' }, 500);
}

/** Wake the Railway worker after the response is sent (3s timeout, failures only logged). */
function scheduleWake() {
  try {
    after(() => wakePhotoWorker());
  } catch {
    // Outside a request scope (tests/scripts): still fire-and-forget.
    void wakePhotoWorker();
  }
}
