"""Thumbnail size/format, /health, /wake auth, wake-triggered drain, fallback sweep."""
import io
import threading
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from vintagefolio_photo_worker.__main__ import port
from vintagefolio_photo_worker.loop import WorkerLoop, fallback_seconds
from vintagefolio_photo_worker.server import create_app
from vintagefolio_photo_worker.thumbs import make_thumbnail

SECRET = 'test-wake-secret'


def _jpeg(w, h):
    arr = np.random.default_rng(0).integers(0, 255, (h, w, 3), dtype=np.uint8)
    out = io.BytesIO()
    Image.fromarray(arr).save(out, 'JPEG', quality=90)
    return out.getvalue()


@pytest.mark.parametrize('w, h, expected', [(1600, 2000, (320, 400)), (2000, 1000, (400, 200)),
                                            (300, 200, (300, 200))])
def test_thumbnail_is_webp_capped_at_400(w, h, expected):
    thumb = make_thumbnail(_jpeg(w, h))
    with Image.open(io.BytesIO(thumb)) as im:
        assert im.format == 'WEBP'
        assert im.size == expected
        assert max(im.size) <= 400


class QueueStore:
    """Minimal store: N queued jobs with no photos; counts claims."""

    def __init__(self, jobs=0):
        self.lock = threading.Lock()
        self.queue = [{'id': f'j{i}', 'item_id': 'i', 'ledger_id': 'L', 'claimed_at': 't'} for i in range(jobs)]
        self.claims = 0
        self.finished = []

    def add(self, n):
        with self.lock:
            start = len(self.finished) + len(self.queue)
            self.queue += [{'id': f'j{start + i}', 'item_id': 'i', 'ledger_id': 'L', 'claimed_at': 't'}
                           for i in range(n)]

    def claim(self):
        with self.lock:
            self.claims += 1
            return self.queue.pop(0) if self.queue else None

    def photos(self, job):
        return []

    def finish(self, job, status, result, error=None):
        self.finished.append(job['id'])


def engine(*a, **k):
    raise AssertionError('no photos, engine never called')


def make_client(store, secret=SECRET, fallback=3600):
    loop = WorkerLoop(store, engine, 'test', fallback=fallback)
    app = create_app(loop_factory=lambda: loop, secret_getter=lambda: secret)
    return TestClient(app), loop


def _wait(pred, timeout=5.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if pred():
            return True
        time.sleep(0.01)
    return False


def test_health_ok_without_auth_and_without_secrets():
    with make_client(QueueStore())[0] as client:
        res = client.get('/health')
        assert res.status_code == 200 and res.json() == {'status': 'ok'}
        assert SECRET not in res.text


def test_health_503_when_unconfigured():
    app = create_app(loop_factory=lambda: None, secret_getter=lambda: SECRET)
    with TestClient(app) as client:
        assert client.get('/health').status_code == 503


@pytest.mark.parametrize('headers', [{}, {'Authorization': 'Bearer wrong'}, {'Authorization': SECRET},
                                     {'Authorization': f'Basic {SECRET}'}, {'Authorization': 'Bearer '}])
def test_wake_rejects_missing_or_wrong_token(headers):
    store = QueueStore()
    client, loop = make_client(store)
    with client:
        assert _wait(lambda: loop.sweeps >= 1)
        res = client.post('/wake', headers=headers)
        assert res.status_code == 401
        assert SECRET not in res.text


@pytest.mark.parametrize('secret', [None, ''])
def test_wake_refuses_when_secret_unset(secret):
    client, _ = make_client(QueueStore(), secret=secret)
    with client:
        assert client.post('/wake', headers={'Authorization': 'Bearer anything'}).status_code == 503
        assert client.post('/wake').status_code == 503


def test_wake_with_right_token_drains_the_queue():
    store = QueueStore()
    client, loop = make_client(store, fallback=3600)   # fallback far away: only /wake can trigger
    with client:
        assert _wait(lambda: loop.sweeps >= 1)        # startup sweep found nothing
        store.add(3)
        time.sleep(0.1)
        assert store.finished == []                   # nothing happens without a wake
        res = client.post('/wake', headers={'Authorization': f'Bearer {SECRET}'})
        assert res.status_code == 202
        assert _wait(lambda: len(store.finished) == 3)
        assert store.finished == ['j0', 'j1', 'j2']   # one wake drains everything queued


def test_fallback_sweep_runs_without_wake():
    store = QueueStore()
    client, loop = make_client(store, fallback=0.05)
    with client:
        assert _wait(lambda: loop.sweeps >= 1)
        store.add(2)
        assert _wait(lambda: len(store.finished) == 2)


def test_idle_sweeps_do_not_log(caplog):
    store = QueueStore()
    loop = WorkerLoop(store, engine, 'test', fallback=1)
    with caplog.at_level('DEBUG', logger='vintagefolio_photo_worker'):
        for _ in range(5):
            assert loop.drain() == 0
    assert caplog.records == []
    store.add(1)
    with caplog.at_level('INFO', logger='vintagefolio_photo_worker'):
        assert loop.drain() == 1
    assert [r.getMessage() for r in caplog.records] == ['processed 1 photo job(s)']


def test_sweep_error_keeps_loop_alive():
    class Flaky(QueueStore):
        def claim(self):
            if self.claims == 0:
                self.claims += 1
                raise OSError('network')
            return super().claim()

    store = Flaky(jobs=1)
    loop = WorkerLoop(store, engine, 'test', fallback=0.05)
    loop._errors.base = loop._errors._next = 0.01
    loop.start()
    try:
        assert _wait(lambda: store.finished == ['j0'])
    finally:
        loop.stop()


@pytest.mark.parametrize('raw, expected', [(None, 120.0), ('', 120.0), ('30', 30.0), ('x', 120.0),
                                           ('-5', 120.0)])
def test_fallback_seconds(raw, expected):
    assert fallback_seconds({} if raw is None else {'PHOTO_POLL_FALLBACK_SECONDS': raw}) == expected


@pytest.mark.parametrize('raw, expected', [(None, 8080), ('3000', 3000), ('bad', 8080), ('0', 8080)])
def test_port(raw, expected):
    assert port({} if raw is None else {'PORT': raw}) == expected
