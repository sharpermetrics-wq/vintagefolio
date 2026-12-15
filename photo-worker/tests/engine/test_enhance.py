"""Tests for the vendored engine.enhance(). Synthetic images only (no network, no production data)."""
from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image

from vintagefolio_photo_worker.engine import enhance


def _jpeg(arr: np.ndarray, exif: Image.Exif | None = None, q: int = 95) -> bytes:
    buf = io.BytesIO()
    im = Image.fromarray(arr)
    if exif is not None:
        im.save(buf, "JPEG", quality=q, exif=exif)
    else:
        im.save(buf, "JPEG", quality=q)
    return buf.getvalue()


def _decode(b: bytes) -> np.ndarray:
    return np.asarray(Image.open(io.BytesIO(b)).convert("RGB"))


def _scene(w=1200, h=1600, box=(400, 500, 800, 1100), bg=(225, 222, 215), fg=(150, 30, 40), seed=0):
    """Plain textured background with a solid 'item' rectangle plus some texture on it."""
    rng = np.random.default_rng(seed)
    a = np.empty((h, w, 3), np.float32)
    a[:] = bg
    a += rng.normal(0, 3, a.shape)
    x0, y0, x1, y1 = box
    a[y0:y1, x0:x1] = fg
    a[y0:y1, x0:x1] += rng.normal(0, 6, (y1 - y0, x1 - x0, 3))
    # a stripe pattern so the item has internal structure
    a[y0:y1:40, x0:x1] -= 40
    return np.clip(a, 0, 255).astype(np.uint8)


def _item_mask_in_output(out: np.ndarray, fg=(150, 30, 40), tol=60) -> np.ndarray:
    d = np.abs(out.astype(np.int32) - np.array(fg)).sum(-1)
    return d < tol


ASPECTS = {"1:1": 1.0, "4:5": 0.8}


# ---------------------------------------------------------------- determinism
@pytest.mark.parametrize("aspect", ["1:1", "4:5"])
def test_deterministic(aspect):
    b = _jpeg(_scene())
    o1, m1 = enhance(b, aspect)
    o2, m2 = enhance(b, aspect)
    assert o1 == o2
    m1.pop("elapsed_ms"); m2.pop("elapsed_ms")
    assert m1 == m2


# ---------------------------------------------------------------- aspect correctness
@pytest.mark.parametrize("aspect", ["1:1", "4:5"])
@pytest.mark.parametrize("size", [(1200, 1600), (1600, 1200), (1000, 1000), (800, 2000)])
def test_aspect(aspect, size):
    w, h = size
    box = (w // 3, h // 3, 2 * w // 3, 2 * h // 3)
    out, meta = enhance(_jpeg(_scene(w, h, box)), aspect)
    im = Image.open(io.BytesIO(out))
    assert im.format == "JPEG"
    assert abs(im.width / im.height - ASPECTS[aspect]) < 0.01, (im.size, meta["crop_mode"])
    assert max(im.size) <= 2048


# ---------------------------------------------------------------- never cut the item
CASES = [
    (1200, 1600, (400, 500, 800, 1100)),   # centred
    (1200, 1600, (100, 200, 700, 900)),    # off-centre
    (1200, 1600, (80, 100, 1120, 1500)),   # large, near edges
    (1600, 1200, (200, 300, 1450, 900)),   # wide item, landscape
    (1200, 1600, (500, 100, 700, 1500)),   # tall thin item (e.g. hanging dress)
    (1200, 1600, (0, 400, 900, 1200)),     # item touching left edge (already cut in original)
]


@pytest.mark.parametrize("aspect", ["1:1", "4:5"])
@pytest.mark.parametrize("w,h,box", CASES)
def test_never_cuts_item(aspect, w, h, box):
    src = _scene(w, h, box)
    out_b, meta = enhance(_jpeg(src), aspect, do_colour=False, do_tilt=False)
    bx0, by0, bx1, by1 = meta["crop_box"]
    x0, y0, x1, y1 = box
    # the crop box (in work coordinates) must contain the whole item
    assert bx0 <= x0 and by0 <= y0 and bx1 >= x1 and by1 >= y1, (meta["crop_box"], box, meta["crop_mode"])
    # and the output must contain (approximately) all of the item's pixels
    out = _decode(out_b)
    scale = out.shape[1] / (bx1 - bx0)
    src_px = _item_mask_in_output(src).sum() * scale * scale
    out_px = _item_mask_in_output(out).sum()
    assert out_px >= 0.95 * src_px, (out_px, src_px, meta["crop_mode"])


@pytest.mark.parametrize("aspect", ["1:1", "4:5"])
def test_two_objects_both_kept(aspect):
    a = _scene(1200, 1600, (150, 600, 500, 1000))
    a[650:1050, 700:1050] = (30, 60, 140)
    out_b, meta = enhance(_jpeg(a), aspect, do_colour=False, do_tilt=False)
    bx0, by0, bx1, by1 = meta["crop_box"]
    assert bx0 <= 150 and bx1 >= 1050 and by0 <= 600 and by1 >= 1050, (meta["crop_box"], meta["crop_mode"])


def test_crop_has_padding_margin():
    out_b, meta = enhance(_jpeg(_scene()), "1:1", do_colour=False, do_tilt=False)
    assert meta["crop_mode"] == "subject"
    bx0, by0, bx1, by1 = meta["crop_box"]
    # item is 400x600; at least ~6% margin on the long side
    assert by0 <= 500 - 0.05 * 600 and by1 >= 1100 + 0.05 * 600


def test_featureless_falls_back():
    rng = np.random.default_rng(1)
    a = np.clip(rng.normal(128, 4, (1600, 1200, 3)), 0, 255).astype(np.uint8)
    _, meta = enhance(_jpeg(a), "1:1")
    assert meta["crop_mode"].startswith("fallback")
    assert meta["fallbacks"]


# ---------------------------------------------------------------- no-op safety
def test_good_photo_colour_nearly_unchanged():
    # well-exposed neutral scene: colours should move very little
    src = _scene(1200, 1600, (300, 400, 900, 1200), bg=(235, 235, 235), fg=(60, 110, 170))
    out_b, meta = enhance(_jpeg(src), "4:5", do_tilt=False)
    assert all(abs(g - 1.0) < 0.06 for g in meta["wb_gains"]), meta["wb_gains"]
    # whites (235) may be lifted to ~246 at most: gain <= ~1.12
    assert abs(meta["exposure_gain"] - 1.0) <= 0.12, meta["exposure_gain"]
    out = _decode(out_b)
    m = _item_mask_in_output(out, fg=(60, 110, 170), tol=90)
    assert m.sum() > 1000
    mean = out[m].mean(0)
    assert np.abs(mean - np.array([60, 110, 170])).max() < 15, mean


def test_whites_not_blown_or_greyed():
    src = _scene(1200, 1600, (400, 500, 800, 1100), bg=(246, 246, 246), fg=(20, 40, 150))
    out = _decode(enhance(_jpeg(src), "1:1")[0])
    corner = out[:40, :40].reshape(-1, 3).mean(0)
    assert corner.min() > 235, corner  # white background stays white (not greyed)
    assert (out >= 255).mean() < 0.5


def test_dim_yellow_shot_is_corrected_conservatively():
    src = _scene(1200, 1600, bg=(150, 125, 80), fg=(90, 40, 30)).astype(np.float32)
    src = np.clip(src * 0.7, 0, 255).astype(np.uint8)
    out_b, meta = enhance(_jpeg(src), "1:1")
    assert meta["exposure_gain"] > 1.05
    assert meta["wb_gains"][2] > meta["wb_gains"][0]  # blue boosted relative to red
    assert max(meta["wb_gains"]) / min(meta["wb_gains"]) <= 1.36  # capped
    out = _decode(out_b).astype(np.float32)
    assert out.mean() > src.mean()


def test_no_tilt_on_straight_image():
    _, meta = enhance(_jpeg(_scene()), "1:1")
    assert meta["tilt_deg"] == 0.0


def test_tilt_bounded():
    _, meta = enhance(_jpeg(_scene()), "1:1", max_tilt=5.0)
    assert abs(meta["tilt_deg"]) <= 5.0


# ---------------------------------------------------------------- odd inputs
def test_tiny_image():
    a = _scene(40, 30, (10, 8, 30, 22))
    out_b, meta = enhance(_jpeg(a), "4:5")
    im = Image.open(io.BytesIO(out_b))
    assert abs(im.width / im.height - 0.8) < 0.05


def test_grayscale_input():
    g = _scene()[..., 1]
    buf = io.BytesIO(); Image.fromarray(g, "L").save(buf, "JPEG")
    out_b, meta = enhance(buf.getvalue(), "1:1")
    im = Image.open(io.BytesIO(out_b))
    assert im.mode == "RGB" and abs(im.width - im.height) <= 1


def test_png_with_alpha():
    a = _scene(800, 1000, (200, 250, 600, 750))
    rgba = np.dstack([a, np.full(a.shape[:2], 255, np.uint8)])
    rgba[:100, :, 3] = 0  # transparent band
    buf = io.BytesIO(); Image.fromarray(rgba, "RGBA").save(buf, "PNG")
    out_b, meta = enhance(buf.getvalue(), "4:5")
    im = Image.open(io.BytesIO(out_b))
    assert im.format == "JPEG" and im.mode == "RGB"


def test_large_input_downscaled():
    a = _scene(3000, 4000, (1000, 1200, 2000, 2800))
    out_b, meta = enhance(_jpeg(a, q=80), "4:5")
    assert max(Image.open(io.BytesIO(out_b)).size) <= 2048


@pytest.mark.parametrize("orientation,expect_portrait", [(6, True), (8, True), (3, False), (1, False)])
def test_exif_orientation_applied(orientation, expect_portrait):
    # stored landscape 1600x1200; orientations 6/8 mean display rotated -> portrait
    a = _scene(1600, 1200, (500, 300, 1100, 900))
    ex = Image.Exif(); ex[0x0112] = orientation
    _, meta = enhance(_jpeg(a, exif=ex), "1:1", do_crop=False)
    w, h = meta["work_size"]
    assert (h > w) == expect_portrait, (meta["work_size"], meta.get("exif_orientation"))


def test_gps_and_exif_stripped():
    a = _scene()
    ex = Image.Exif(); ex[0x0112] = 1
    ex[0x8825] = {1: "N", 2: (40.0, 26.0, 46.0), 3: "W", 4: (79.0, 58.0, 56.0)}
    out_b, _ = enhance(_jpeg(a, exif=ex), "1:1")
    im = Image.open(io.BytesIO(out_b))
    exif = im.getexif()
    assert 0x8825 not in exif
    assert im.info.get("icc_profile")  # tagged sRGB


def test_bad_aspect_rejected():
    with pytest.raises(ValueError):
        enhance(_jpeg(_scene(200, 200, (50, 50, 150, 150))), "16:9")


def test_metadata_fields():
    _, meta = enhance(_jpeg(_scene()), "4:5")
    for k in ("rotation", "tilt_deg", "crop_box", "exposure_gain", "wb_gains", "subject_confidence",
              "fallbacks", "crop_mode", "padded", "output_size", "elapsed_ms"):
        assert k in meta, k


def _grid(angle: float) -> bytes:
    a = np.full((1600, 1200, 3), 200, np.uint8)
    for y in range(100, 1600, 120):
        a[y:y + 6] = 40
    for x in range(100, 1200, 150):
        a[:, x:x + 6] = 40
    im = Image.fromarray(a).rotate(angle, resample=Image.BICUBIC, fillcolor=(200, 200, 200))
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=92)
    return buf.getvalue()


@pytest.mark.parametrize("angle", [3.0, -2.0])
def test_small_tilt_corrected(angle):
    _, meta = enhance(_grid(angle), "1:1")
    assert abs(meta["tilt_deg"] + angle) < 0.3, meta["tilt_deg"]  # corrects by the opposite angle


def test_large_tilt_left_alone():
    _, meta = enhance(_grid(8.0), "1:1")
    assert meta["tilt_deg"] == 0.0
