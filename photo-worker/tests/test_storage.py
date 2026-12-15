"""Storage backend selection, R2 (mocked boto3 client), Supabase transport, key confinement."""
import io
import sys
import types

import pytest

from vintagefolio_photo_worker import storage
from vintagefolio_photo_worker.storage import (
    CACHE_CONTROL, R2Storage, SupabaseStorage, UnsafeKeyError, confine_key, select_provider, storage_from_env,
)
from vintagefolio_photo_worker.store import SupabaseStore

R2_ENV = {'R2_ACCOUNT_ID': 'acct', 'R2_ACCESS_KEY_ID': 'kid', 'R2_SECRET_ACCESS_KEY': 'sk',
          'R2_BUCKET_NAME': 'photos'}
SB_ENV = {'SUPABASE_URL': 'https://example.supabase.co', 'SUPABASE_SERVICE_ROLE_KEY': 'srk'}


@pytest.mark.parametrize('env, expected', [
    ({}, 'supabase'),
    ({'R2_BUCKET_NAME': 'b'}, 'r2'),
    ({'STORAGE_PROVIDER': 'supabase', 'R2_BUCKET_NAME': 'b'}, 'supabase'),
    ({'STORAGE_PROVIDER': 'R2'}, 'r2'),
    ({'STORAGE_PROVIDER': ' supabase '}, 'supabase'),
])
def test_provider_selection(env, expected):
    assert select_provider(env) == expected


def test_unknown_provider_is_rejected():
    with pytest.raises(RuntimeError):
        select_provider({'STORAGE_PROVIDER': 's3'})


class FakeS3:
    def __init__(self):
        self.calls = []

    def put_object(self, **kw):
        self.calls.append(('put', kw))

    def get_object(self, **kw):
        self.calls.append(('get', kw))
        return {'Body': io.BytesIO(b'bytes')}

    def delete_object(self, **kw):
        self.calls.append(('delete', kw))


@pytest.fixture
def fake_boto3(monkeypatch):
    made = {}

    def client(service, **kw):
        made.update(service=service, **kw)
        return FakeS3()

    boto3 = types.SimpleNamespace(client=client)
    config_mod = types.ModuleType('botocore.config')
    config_mod.Config = lambda **kw: ('Config', kw)
    monkeypatch.setitem(sys.modules, 'boto3', boto3)
    monkeypatch.setitem(sys.modules, 'botocore', types.ModuleType('botocore'))
    monkeypatch.setitem(sys.modules, 'botocore.config', config_mod)
    return made


def test_r2_backend_from_env_uses_account_endpoint(fake_boto3):
    backend = storage_from_env({**SB_ENV, **R2_ENV})
    assert isinstance(backend, R2Storage) and backend.bucket == 'photos'
    assert fake_boto3['service'] == 's3'
    assert fake_boto3['endpoint_url'] == 'https://acct.r2.cloudflarestorage.com'
    assert fake_boto3['region_name'] == 'auto'


def test_r2_endpoint_override(fake_boto3):
    storage_from_env({**R2_ENV, 'R2_ENDPOINT': 'https://custom.example'})
    assert fake_boto3['endpoint_url'] == 'https://custom.example'


def test_r2_missing_config_fails_closed(fake_boto3):
    with pytest.raises(RuntimeError):
        storage_from_env({'STORAGE_PROVIDER': 'r2', 'R2_BUCKET_NAME': 'b'})


def test_r2_put_sets_cache_control_and_type():
    s3 = FakeS3()
    backend = R2Storage(s3, 'photos')
    backend.put('L/i/postready-x.jpg', b'j', 'image/jpeg')
    assert backend.get('L/i/a.jpg') == b'bytes'
    backend.delete('L/i/postready-x.jpg')
    op, kw = s3.calls[0]
    assert op == 'put' and kw == {'Bucket': 'photos', 'Key': 'L/i/postready-x.jpg', 'Body': b'j',
                                  'ContentType': 'image/jpeg', 'CacheControl': 'private, max-age=3600'}
    assert [c[0] for c in s3.calls] == ['put', 'get', 'delete']


@pytest.mark.parametrize('key', ['../x', 'L/../x', '/L/x', 'L//x', 'L/./x', 'L\\x', '', 'L/x/..'])
def test_backends_refuse_unsafe_keys(key):
    with pytest.raises(UnsafeKeyError):
        R2Storage(FakeS3(), 'b').put(key, b'', 'image/jpeg')


def test_confine_key():
    assert confine_key('L', 'L/i/a.jpg') == 'L/i/a.jpg'
    for bad in ('M/i/a.jpg', 'Lx/i/a.jpg', 'L', 'L/../M/a.jpg'):
        with pytest.raises(UnsafeKeyError):
            confine_key('L', bad)
    with pytest.raises(UnsafeKeyError):
        confine_key('', 'x/a')


class Recorder:
    def __init__(self, body=b'ok'):
        self.requests = []
        self.body = body

    def __call__(self, req, timeout):
        self.requests.append(req)
        body = self.body

        class Resp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False
        return Resp(body)


def test_supabase_backend_urls_and_cache_control():
    rec = Recorder()
    backend = SupabaseStorage('https://example.supabase.co/', 'srk', opener=rec)
    backend.put('L/i/thumb-postready-x.webp', b'w', 'image/webp')
    backend.get('L/i/a b.jpg')
    put, get = rec.requests
    assert put.full_url == 'https://example.supabase.co/storage/v1/object/item-photos/L/i/thumb-postready-x.webp'
    assert put.get_method() == 'POST'
    assert put.get_header('Cache-control') == CACHE_CONTROL
    assert put.get_header('Content-type') == 'image/webp'
    assert get.full_url == 'https://example.supabase.co/storage/v1/object/authenticated/item-photos/L/i/a%20b.jpg'


def test_store_load_selects_backend(fake_boto3):
    assert isinstance(SupabaseStore.load(dict(SB_ENV)).storage, SupabaseStorage)
    assert isinstance(SupabaseStore.load({**SB_ENV, **R2_ENV}).storage, R2Storage)
    with pytest.raises(RuntimeError):
        SupabaseStore.load(dict(R2_ENV))     # job state still needs Supabase


def test_insert_rpc_carries_thumb_path():
    import json
    rec = Recorder(b'true')
    store = SupabaseStore('https://example.supabase.co', 'srk', storage=None, opener=rec)
    job = {'id': 'j', 'claimed_at': 't'}
    assert store.insert(job, {'id': 's'}, 'L/i/postready-u.jpg', {'engine': 'e'}, 'L/i/thumb-postready-u.webp')
    req = rec.requests[0]
    assert req.full_url.endswith('/rest/v1/rpc/insert_post_ready_photo')
    assert json.loads(req.data) == {'p_job_id': 'j', 'p_claimed_at': 't', 'p_source_id': 's',
                                    'p_path': 'L/i/postready-u.jpg', 'p_meta': {'engine': 'e'},
                                    'p_thumb_path': 'L/i/thumb-postready-u.webp'}


def test_claim_handles_empty_and_single_object():
    assert SupabaseStore('https://x', 'k', None, opener=Recorder(b'[]')).claim() is None
    assert SupabaseStore('https://x', 'k', None, opener=Recorder(b'null')).claim() is None
    assert SupabaseStore('https://x', 'k', None, opener=Recorder(b'[{"id": 1}]')).claim() == {'id': 1}


def test_no_real_boto3_import_on_supabase_path(monkeypatch):
    monkeypatch.setitem(sys.modules, 'boto3', None)   # import would raise
    assert isinstance(storage_from_env(dict(SB_ENV)), storage.SupabaseStorage)
