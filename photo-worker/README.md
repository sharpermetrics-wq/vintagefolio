# VintageFolio photo worker

One small Python service that turns queued `enhance` photo jobs into post-ready 4:5 copies.

- Claims jobs with `claim_next_photo_job()` (only `job_kind = 'enhance'`).
- Reads each original from `item_photos.storage_path` (full resolution).
- Runs the in-repo engine (`vintagefolio_photo_worker/engine/enhance.py`).
- Writes `{ledger_id}/{item_id}/postready-{uuid}.jpg` plus a 400px max-dimension WebP thumbnail `{ledger_id}/{item_id}/thumb-postready-{uuid}.webp`.
- Records both with `insert_post_ready_photo(..., p_thumb_path => ...)`.

Uploads carry `Cache-Control: private, max-age=3600`. Every object key must start with `{ledger_id}/` and may not contain `..`. Anything else is refused before any I/O.

## Runtime model

A single process runs two things:

- **HTTP** (FastAPI + uvicorn on `$PORT`, default `8080`):
  - `GET /health` needs no auth. It returns `{"status":"ok"}`, or `503` while the job loop is not running (for example, when configuration is missing).
  - `POST /wake` needs `Authorization: Bearer $PHOTO_WORKER_SECRET`, checked in constant time.
    - Returns `202` after waking the loop.
    - Returns `401` for a missing or wrong token.
    - Returns `503` when `PHOTO_WORKER_SECRET` is unset, so wake is disabled.
- **Job loop** (background thread started on app startup):
  - On every wake it drains the queue until no `enhance` job is left.
  - Otherwise it sleeps `PHOTO_POLL_FALLBACK_SECONDS` (default `120`) between safety sweeps.
  - Idle sweeps log nothing. It logs only when jobs were processed, or as a warning with the exception type when a sweep fails.
  - HTTP access logs are off, so Railway health probes stay quiet too.

## Environment variables (names only; set values in Railway)

| Name | Required | Notes |
|---|---|---|
| `SUPABASE_URL` | yes | Project URL (job RPCs + `item_photos`) |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Service-role key; server-side only |
| `STORAGE_PROVIDER` | no | `r2` or `supabase`. If unset: `r2` when `R2_BUCKET_NAME` is set, else `supabase` |
| `R2_ACCOUNT_ID` | r2 | Used to build `https://<account>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` | r2 | |
| `R2_SECRET_ACCESS_KEY` | r2 | |
| `R2_BUCKET_NAME` | r2 | |
| `R2_ENDPOINT` | no | Overrides the account-derived endpoint |
| `PHOTO_WORKER_SECRET` | yes for wake | Shared bearer secret with the Next.js app |
| `PHOTO_POLL_FALLBACK_SECONDS` | no | Default `120` |
| `PORT` | no | Railway injects it; default `8080` |

With `supabase` storage the bucket is `item-photos`.

## Deploy on Railway

1. In the Railway project, choose **New → GitHub Repo** and select the VintageFolio repository.
2. Open the service's **Settings → Source** and set **Root Directory** to `photo-worker`.
3. In **Settings → Build**, set the builder to **Dockerfile** (Dockerfile path `Dockerfile`, which is relative to the root directory). Railway also detects it automatically.
4. In **Settings → Deploy**:
   - Set **Healthcheck Path** to `/health`.
   - Leave the start command empty; the image `CMD` runs `python -m vintagefolio_photo_worker`, which binds `0.0.0.0:$PORT`.
   - Keep **Replicas = 1**. Claims are atomic, so more replicas are safe, but they are not needed.
5. In **Variables**, add the names from the table above. Generate `PHOTO_WORKER_SECRET` with a long random value, for example `openssl rand -hex 32`, and store the same value in Vercel.
6. In **Settings → Networking**, choose **Generate Domain** to get a public HTTPS URL. `/wake` is bearer-protected, and `/health` reveals nothing beyond up or down.
7. Deploy, then check:
   - `curl -s https://<domain>/health` → `{"status":"ok"}`
   - `curl -s -o /dev/null -w '%{http_code}' -X POST https://<domain>/wake` → `401`

## How the Next.js app wakes the worker

Set two variables in Vercel:

- `PHOTO_WORKER_URL`: the Railway domain, for example `https://photo-worker-production.up.railway.app`.
- `PHOTO_WORKER_SECRET`: the same value as on Railway.

Right after the enhance route inserts its `photo_jobs` row, it sends a fire-and-forget request:

```ts
void fetch(`${process.env.PHOTO_WORKER_URL}/wake`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.PHOTO_WORKER_SECRET}` },
  signal: AbortSignal.timeout(3000),
}).catch(() => {}); // the 120s fallback sweep picks the job up if the wake is lost
```

A failed or slow wake never fails the user's request. The job simply waits for the next fallback sweep.

## Local development

```bash
cd photo-worker
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e '.[test]'
.venv/bin/python -m pytest -q -p no:cacheprovider          # worker + engine tests, no network
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... PHOTO_WORKER_SECRET=... .venv/bin/python -m vintagefolio_photo_worker
```

Tests mock boto3 and HTTP; they never touch the network.
