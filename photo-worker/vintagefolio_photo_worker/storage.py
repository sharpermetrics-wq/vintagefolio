"""Object storage backends (Cloudflare R2 or Supabase Storage) behind one small interface.

Every backend exposes ``get(key)``, ``put(key, data, content_type)`` and ``delete(key)``.
Keys are object paths inside the item-photos bucket and are always tenant-scoped:
``{ledger_id}/{item_id}/...``. ``confine_key`` enforces that before any I/O happens.

Selection (``select_provider``):
    STORAGE_PROVIDER=r2|supabase   explicit choice wins
    unset                          r2 when R2_BUCKET_NAME is set, otherwise supabase
"""
from __future__ import annotations

import os
from typing import Mapping
from urllib.parse import quote
from urllib.request import Request, urlopen

BUCKET = 'item-photos'
CACHE_CONTROL = 'private, max-age=3600'


class UnsafeKeyError(ValueError):
    """An object key fell outside the tenant prefix or was malformed."""


def check_key(key: str) -> str:
    """Reject keys that could escape the bucket layout, whatever the tenant."""
    if not isinstance(key, str) or not key:
        raise UnsafeKeyError('empty object key')
    if key.startswith('/') or '\\' in key or '\x00' in key:
        raise UnsafeKeyError('malformed object key')
    if any(part in ('', '.', '..') for part in key.split('/')) or '..' in key:
        raise UnsafeKeyError('malformed object key')
    return key


def confine_key(ledger_id: str, key: str) -> str:
    """The key must live under ``{ledger_id}/`` and contain no traversal."""
    if not ledger_id or '/' in str(ledger_id) or '..' in str(ledger_id):
        raise UnsafeKeyError('invalid ledger id')
    check_key(key)
    if not key.startswith(f'{ledger_id}/'):
        raise UnsafeKeyError('object key outside the ledger prefix')
    return key


class SupabaseStorage:
    """Supabase Storage over its REST API (service-role key, stdlib HTTP only)."""

    name = 'supabase'

    def __init__(self, base_url: str, key: str, bucket: str = BUCKET, opener=urlopen):
        self.base = base_url.rstrip('/')
        self.headers = {'apikey': key, 'Authorization': f'Bearer {key}'}
        self.bucket = bucket
        self._open = opener

    def _url(self, prefix: str, key: str) -> str:
        return f'{self.base}/storage/v1/object/{prefix}{self.bucket}/' + quote(check_key(key), safe='/')

    def _send(self, method, url, data=None, headers=None):
        req = Request(url, method=method, data=data, headers={**self.headers, **(headers or {})})
        with self._open(req, timeout=60) as response:
            return response.read()

    def get(self, key: str) -> bytes:
        return self._send('GET', self._url('authenticated/', key))

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self._send('POST', self._url('', key), data=data,
                   headers={'Content-Type': content_type, 'Cache-Control': CACHE_CONTROL,
                            'x-upsert': 'false'})

    def delete(self, key: str) -> None:
        self._send('DELETE', self._url('', key))


class R2Storage:
    """Cloudflare R2 through the S3-compatible API (boto3)."""

    name = 'r2'

    def __init__(self, client, bucket: str):
        self.client = client
        self.bucket = bucket

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> 'R2Storage':
        bucket = env.get('R2_BUCKET_NAME')
        key_id = env.get('R2_ACCESS_KEY_ID')
        secret = env.get('R2_SECRET_ACCESS_KEY')
        endpoint = env.get('R2_ENDPOINT') or (
            f"https://{env['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com" if env.get('R2_ACCOUNT_ID') else None)
        if not (bucket and key_id and secret and endpoint):
            raise RuntimeError('Missing R2 storage configuration')
        import boto3  # imported lazily so the Supabase-only path never needs it
        from botocore.config import Config

        client = boto3.client(
            's3', endpoint_url=endpoint, region_name='auto',
            aws_access_key_id=key_id, aws_secret_access_key=secret,
            config=Config(signature_version='s3v4', retries={'max_attempts': 3, 'mode': 'standard'},
                          connect_timeout=10, read_timeout=60),
        )
        return cls(client, bucket)

    def get(self, key: str) -> bytes:
        obj = self.client.get_object(Bucket=self.bucket, Key=check_key(key))
        return obj['Body'].read()

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self.client.put_object(Bucket=self.bucket, Key=check_key(key), Body=data,
                               ContentType=content_type, CacheControl=CACHE_CONTROL)

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=check_key(key))


def select_provider(env: Mapping[str, str]) -> str:
    raw = (env.get('STORAGE_PROVIDER') or '').strip().lower()
    if raw in ('r2', 'supabase'):
        return raw
    if raw:
        raise RuntimeError('STORAGE_PROVIDER must be r2 or supabase')
    return 'r2' if env.get('R2_BUCKET_NAME') else 'supabase'


def storage_from_env(env: Mapping[str, str] | None = None, *, supabase_url=None, supabase_key=None):
    env = os.environ if env is None else env
    if select_provider(env) == 'r2':
        return R2Storage.from_env(env)
    url = supabase_url or env.get('SUPABASE_URL')
    key = supabase_key or env.get('SUPABASE_SERVICE_ROLE_KEY')
    if not url or not key:
        raise RuntimeError('Missing Supabase storage configuration')
    return SupabaseStorage(url, key)
