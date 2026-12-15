"""Supabase REST (PostgREST RPCs) for job state + a pluggable object storage backend."""
import json
import os
from datetime import datetime, timezone
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .storage import storage_from_env


class SupabaseStore:
    def __init__(self, base_url, key, storage, opener=urlopen):
        self.base = base_url.rstrip('/')
        self.headers = {'apikey': key, 'Authorization': f'Bearer {key}'}
        self.storage = storage
        self._open = opener

    @classmethod
    def load(cls, env=None):
        """Configuration comes from the process environment only (no local secret files)."""
        env = os.environ if env is None else env
        url, key = (env.get(name) for name in ('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'))
        if not url or not key:
            raise RuntimeError('Missing Supabase worker configuration')
        return cls(url, key, storage_from_env(env, supabase_url=url, supabase_key=key))

    def request(self, method, path, *, params=None, body=None):
        url = self.base + path + ('?' + urlencode(params) if params else '')
        headers = {**self.headers, 'Content-Type': 'application/json'}
        data = json.dumps(body).encode() if body is not None else None
        with self._open(Request(url, method=method, data=data, headers=headers), timeout=30) as response:
            return response.read()

    def claim(self):
        """claim_next_photo_job() only hands out job_kind = 'enhance' jobs."""
        jobs = json.loads(self.request('POST', '/rest/v1/rpc/claim_next_photo_job', body={}) or b'null')
        if isinstance(jobs, list):
            return jobs[0] if jobs else None
        return jobs or None

    def photos(self, job):
        rows = []
        while True:
            batch = json.loads(self.request('GET', '/rest/v1/item_photos', params={
                'select': 'id,storage_path,thumb_path,kind,background,source_photo_id,'
                          'enhance_meta,sort_order,is_cover',
                'item_id': f"eq.{job['item_id']}", 'ledger_id': f"eq.{job['ledger_id']}",
                'deleted_at': 'is.null', 'order': 'sort_order.asc,created_at.asc,id.asc',
                'offset': len(rows), 'limit': 200,
            }))
            rows.extend(batch)
            if len(batch) < 200:
                return rows

    # --- object storage (R2 or Supabase); keys are ledger-confined by process_job
    def download(self, path):
        return self.storage.get(path)

    def upload(self, path, data, content_type):
        self.storage.put(path, data, content_type)

    def remove(self, path):
        """Delete an object this worker uploaded but could not record."""
        self.storage.delete(path)

    def insert(self, job, source, path, meta, thumb_path=None):
        return json.loads(self.request('POST', '/rest/v1/rpc/insert_post_ready_photo', body={
            'p_job_id': job['id'], 'p_claimed_at': job['claimed_at'], 'p_source_id': source['id'],
            'p_path': path, 'p_meta': meta, 'p_thumb_path': thumb_path,
        }))

    def finish(self, job, status, result, error=None):
        self.request('PATCH', '/rest/v1/photo_jobs', params={
            'id': f"eq.{job['id']}", 'status': 'eq.running', 'claimed_at': f"eq.{job['claimed_at']}",
        }, body={'status': status, 'result': result, 'error': error,
                 'finished_at': datetime.now(timezone.utc).isoformat()})
