"""Post-ready photo job processing, independent of the transport."""
import logging
from uuid import uuid4

from .storage import confine_key

log = logging.getLogger(__name__)


def _default_thumbnail(data):
    from .thumbs import make_thumbnail
    return make_thumbnail(data)


def _discard_upload(store, path):
    """The photo row was never written, so the object must not stay in the bucket."""
    remove = getattr(store, 'remove', None)
    if remove is None:
        return
    try:
        remove(path)
    except Exception as exc:  # noqa: BLE001 - best effort, never mask the real failure
        log.warning('could not remove orphaned upload: %s', type(exc).__name__)


def _make_child(store, job, source, enhance, thumbnail):
    """Enhance one original; returns (inserted, meta). Uploads are removed on any failure."""
    ledger = str(job['ledger_id'])
    # Read the full-resolution original; never follow a path outside this ledger.
    jpeg, meta = enhance(store.download(confine_key(ledger, source['storage_path'])), '4:5', pad_frac=0.12)
    meta = meta or {}
    thumb = thumbnail(jpeg)
    name = uuid4()
    # Storage RLS + insert_post_ready_photo require a {ledger_id}/ prefix on both paths.
    path = confine_key(ledger, f"{ledger}/{job['item_id']}/postready-{name}.jpg")
    thumb_path = confine_key(ledger, f"{ledger}/{job['item_id']}/thumb-postready-{name}.webp")
    uploaded = []
    try:
        store.upload(path, jpeg, 'image/jpeg')
        uploaded.append(path)
        store.upload(thumb_path, thumb, 'image/webp')
        uploaded.append(thumb_path)
        inserted = store.insert(job, source, path, meta, thumb_path)
    except BaseException:
        for key in uploaded:
            _discard_upload(store, key)
        raise
    if not inserted:
        # Someone else already inserted the child: drop our copies.
        for key in uploaded:
            _discard_upload(store, key)
    return bool(inserted), meta


def process_job(store, job, enhance, engine_version, thumbnail=None):
    thumbnail = thumbnail or _default_thumbnail
    rows = store.photos(job)
    existing = {
        row.get('source_photo_id'): row for row in rows
        if row['kind'] == 'enhanced' and row.get('background') is None
        and (row.get('enhance_meta') or {}).get('engine') == engine_version
    }
    results = []
    for source in rows:
        if source['kind'] != 'original':
            continue
        source_id = source['id']
        entry = {'source_photo_id': source_id, 'status': 'ok'}
        try:
            if source_id in existing:
                # enhance_meta is a JSON column: an explicit null is possible.
                meta = existing[source_id].get('enhance_meta') or {}
                entry['skipped'] = True
            else:
                inserted, meta = _make_child(store, job, source, enhance, thumbnail)
                if not inserted:
                    entry['skipped'] = True
            if meta.get('fallbacks'):
                entry.update(status='fallback', fallbacks=meta['fallbacks'])
        except Exception as exc:
            # Exception messages may contain URLs or remote response bodies.
            entry.update(status='error', error=type(exc).__name__)
        results.append(entry)
    return {'photos': results}


def run_once(store, enhance, engine_version, thumbnail=None):
    job = store.claim()
    if job is None:
        return False
    try:
        result = process_job(store, job, enhance, engine_version, thumbnail)
    except Exception as exc:
        store.finish(job, 'failed', None, type(exc).__name__)
    else:
        if not result['photos'] or all(p['status'] == 'error' for p in result['photos']):
            store.finish(job, 'failed', result, 'No photos could be made post-ready')
        else:
            store.finish(job, 'done', result)
    return True
