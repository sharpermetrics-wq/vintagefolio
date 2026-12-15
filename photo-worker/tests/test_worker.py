from vintagefolio_photo_worker import process_job
from vintagefolio_photo_worker import run_once as _run_once


def fake_thumb(data):
    return b'thumb:' + data


def run_once(store, enhance, version):
    return _run_once(store, enhance, version, fake_thumb)


class FakeStore:
    def __init__(self, *, insert=True, insert_raises=None, remove_raises=None):
        self.job = {'id': 'job', 'item_id': 'item', 'ledger_id': 'ledger'}
        self.rows = [dict(id=key, kind='original', storage_path=f'ledger/item/{key}',
                          sort_order=i, is_cover=i == 0)
                     for i, key in enumerate(('a', 'b'))]
        self.uploads = {}
        self.removed = []
        self.insert_result = insert
        self.insert_raises = insert_raises
        self.remove_raises = remove_raises
        self.finished: tuple = ()
        self.inserted = []
        self.content_types = {}

    def claim(self):
        job, self.job = self.job, None
        return job

    def photos(self, job):
        return self.rows[:]

    def download(self, path):
        return path.rsplit('/', 1)[-1].encode()

    def upload(self, path, data, content_type):
        self.uploads[path] = data
        self.content_types[path] = content_type

    def remove(self, path):
        self.uploads.pop(path, None)
        self.removed.append(path)
        if self.remove_raises:
            raise self.remove_raises

    def insert(self, job, source, path, meta, thumb_path=None):
        self.inserted.append((path, thumb_path))
        if self.insert_raises:
            raise self.insert_raises
        if not self.insert_result:
            return False
        for row in self.rows:
            if row['sort_order'] > source['sort_order']:
                row['sort_order'] += 1
        cover = source['is_cover']
        source['is_cover'] = False
        self.rows.append(dict(id=path, kind='enhanced', background=None,
                              storage_path=path, source_photo_id=source['id'],
                              enhance_meta=meta, is_cover=cover,
                              sort_order=source['sort_order'] + 1))
        return True

    def finish(self, job, status, result, error=None):
        self.finished = status, result, error


def engine(data, aspect, *, pad_frac):
    assert aspect == '4:5' and pad_frac == 0.12
    return data.upper(), {'engine': 'test', 'fallbacks': ['safe'] if data == b'b' else []}


def test_claim_process_and_finish():
    store = FakeStore()
    assert run_once(store, engine, 'test')
    assert not run_once(store, engine, 'test')
    assert store.finished == ('done', {'photos': [
        {'source_photo_id': 'a', 'status': 'ok'},
        {'source_photo_id': 'b', 'status': 'fallback', 'fallbacks': ['safe']},
    ]}, None)
    jpegs = {k: v for k, v in store.uploads.items() if k.endswith('.jpg')}
    thumbs = {k: v for k, v in store.uploads.items() if k.endswith('.webp')}
    assert sorted(jpegs.values()) == [b'A', b'B']
    assert sorted(thumbs.values()) == [b'thumb:A', b'thumb:B']
    assert all(path.startswith('ledger/item/postready-') for path in jpegs)
    assert all(path.startswith('ledger/item/thumb-postready-') for path in thumbs)
    assert store.removed == []


def test_children_follow_sources_and_cover_moves():
    store = FakeStore()
    run_once(store, engine, 'test')
    ordered = sorted(store.rows, key=lambda row: row['sort_order'])
    assert [row.get('source_photo_id', row['id']) for row in ordered] == ['a', 'a', 'b', 'b']
    assert [row['sort_order'] for row in ordered] == [0, 1, 2, 3]
    assert [row['is_cover'] for row in ordered] == [False, True, False, False]


def test_second_job_skips_live_children_at_same_version():
    store = FakeStore()
    run_once(store, engine, 'test')
    store.job = {'id': 'next', 'item_id': 'item', 'ledger_id': 'ledger'}
    run_once(store, engine, 'test')
    assert len(store.rows) == 4 and len(store.uploads) == 4   # 2 jpeg + 2 thumbs
    assert store.removed == []


def test_photo_error_does_not_block_other_photos():
    store = FakeStore()

    def broken(data, *args, **kwargs):
        if data == b'a':
            raise ValueError('invalid image')
        return engine(data, *args, **kwargs)

    run_once(store, broken, 'test')
    assert store.finished[0] == 'done'
    assert [r['status'] for r in store.finished[1]['photos']] == ['error', 'fallback']
    assert len(store.rows) == 3


def test_all_errors_fail_the_job():
    store = FakeStore()

    def broken(*args, **kwargs):
        raise ValueError('invalid image')

    run_once(store, broken, 'test')
    assert store.finished[0] == 'failed'
    assert len(store.rows) == 2


# --- orphaned uploads (finding 9) -------------------------------------------

def test_upload_is_deleted_when_the_insert_loses_the_race():
    store = FakeStore(insert=False)
    run_once(store, engine, 'test')
    assert store.finished[0] == 'done'
    assert [r.get('skipped') for r in store.finished[1]['photos']] == [True, True]
    assert len(store.uploads) == 0 and len(store.removed) == 4   # nothing left in the bucket
    assert len(store.rows) == 2                                  # no photo rows were added


def test_upload_is_deleted_when_the_insert_raises():
    store = FakeStore(insert_raises=RuntimeError('lease lost'))
    run_once(store, engine, 'test')
    assert store.finished[0] == 'failed'
    assert [r['status'] for r in store.finished[1]['photos']] == ['error', 'error']
    assert [r['error'] for r in store.finished[1]['photos']] == ['RuntimeError', 'RuntimeError']
    assert len(store.uploads) == 0 and len(store.removed) == 4


def test_a_failed_cleanup_never_hides_the_real_error():
    store = FakeStore(insert=False, remove_raises=RuntimeError('storage down'))
    run_once(store, engine, 'test')
    assert [r.get('skipped') for r in store.finished[1]['photos']] == [True, True]


# --- null JSON columns (finding 12) ----------------------------------------

def test_null_enhance_meta_is_not_an_error():
    store = FakeStore()
    store.rows = [dict(id='o1', kind='original', storage_path='ledger/item/o1', sort_order=0, is_cover=True),
                  dict(id='e1', kind='enhanced', background=None, storage_path='e1',
                       source_photo_id='o1', enhance_meta=None, is_cover=False, sort_order=1)]
    result = process_job(store, store.job, engine, 'other-engine', fake_thumb)
    assert result['photos'][0]['status'] == 'ok'          # not a skip: engine differs
    assert len(store.uploads) == 2

    store2 = FakeStore()
    store2.rows = [dict(id='o1', kind='original', storage_path='ledger/item/o1', sort_order=0, is_cover=True)]
    result = process_job(store2, store2.job, lambda d, *a, **k: (d, None), 'test', fake_thumb)
    assert result['photos'][0]['status'] == 'ok'          # meta None must not raise


# --- Sprint 2: thumbnails, content types, key confinement --------------------

def test_insert_receives_thumb_path_with_same_uuid():
    store = FakeStore()
    run_once(store, engine, 'test')
    assert len(store.inserted) == 2
    for path, thumb in store.inserted:
        name = path.rsplit('/postready-', 1)[1][:-len('.jpg')]
        assert thumb == f'ledger/item/thumb-postready-{name}.webp'
        assert store.content_types[path] == 'image/jpeg'
        assert store.content_types[thumb] == 'image/webp'


def test_source_outside_the_ledger_is_never_downloaded():
    store = FakeStore()
    downloads = []
    original = store.download
    store.download = lambda path: downloads.append(path) or original(path)
    store.rows[0]['storage_path'] = 'other-ledger/item/a'
    store.rows[1]['storage_path'] = 'ledger/../other/b'
    run_once(store, engine, 'test')
    assert downloads == []
    assert [r['status'] for r in store.finished[1]['photos']] == ['error', 'error']
    assert store.uploads == {}


def test_thumb_upload_failure_removes_the_jpeg():
    store = FakeStore()
    real_upload = store.upload

    def upload(path, data, content_type):
        if path.endswith('.webp'):
            raise OSError('storage down')
        real_upload(path, data, content_type)

    store.upload = upload
    run_once(store, engine, 'test')
    assert store.finished[0] == 'failed'
    assert store.uploads == {} and len(store.removed) == 2 and store.inserted == []
