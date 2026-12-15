"""'Make post-ready' photo enhancement engine (vendored into the VintageFolio photo worker).

Pure function: enhance(image_bytes, aspect='1:1'|'4:5') -> (jpeg_bytes, metadata)

Pipeline (all steps conservative; each one is skipped when not confident):
  1. decode, EXIF orientation fix, alpha/grayscale/ICC -> sRGB RGB
  2. small-tilt straightening from dominant near-horizontal/vertical lines (|angle| <= 5 deg)
  3. subject detection (GrabCut seeded with an inner rectangle) -> crop box with padding at
     the requested aspect; never crops into the detected item, falls back to full frame
  4. white balance (damped, neutral-pixel based) + exposure (highlight-limited, soft shoulder)
     + mild black point / contrast, all applied as one per-channel LUT
  5. resize to <= 2048 long edge, JPEG q85, sRGB ICC, all EXIF (incl. GPS) stripped
"""
from __future__ import annotations

import io
import math
import time
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageCms, ImageOps

__all__ = ["enhance", "ASPECTS", "ENGINE_VERSION"]

ENGINE_VERSION = "0.1.0"
ASPECTS = {"1:1": 1.0, "4:5": 0.8}
MIN_CROP_EDGE = 400  # below this long edge, never crop into the photo
MAX_EDGE = 2048
JPEG_QUALITY = 85

cv2.setNumThreads(1)  # determinism + predictable latency on a shared 4-core host

_SRGB_PROFILE = ImageCms.createProfile("sRGB")
_SRGB_ICC = ImageCms.ImageCmsProfile(_SRGB_PROFILE).tobytes()

# ----------------------------------------------------------------------------- colour helpers
_V = np.arange(256, dtype=np.float64) / 255.0
_LIN_LUT = np.where(_V <= 0.04045, _V / 12.92, ((_V + 0.055) / 1.055) ** 2.4)


def _to_srgb(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


# ----------------------------------------------------------------------------- 1. decode
def _decode(image_bytes: bytes, meta: dict) -> Image.Image:
    im = Image.open(io.BytesIO(image_bytes))
    im.load()
    meta["input_format"] = im.format
    meta["input_size"] = list(im.size)
    orient = 1
    try:
        orient = int(im.getexif().get(0x0112, 1) or 1)
    except Exception:  # corrupt EXIF -> treat as upright
        orient = 1
    meta["exif_orientation"] = orient
    meta["rotation"] = {1: 0, 2: 0, 3: 180, 4: 180, 5: 90, 6: 270, 7: 270, 8: 90}.get(orient, 0)  # CCW degrees applied
    meta["mirrored"] = orient in (2, 4, 5, 7)
    im = ImageOps.exif_transpose(im) if orient != 1 else im

    icc = im.info.get("icc_profile")
    # flatten alpha onto white (marketplace-friendly) before colour conversion
    if im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
        bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im)
        meta["alpha_flattened"] = True
    if im.mode == "CMYK" and not icc:
        im = im.convert("RGB")
    if icc:
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            desc = ImageCms.getProfileDescription(src).strip()
            if "srgb" not in desc.lower():
                im = ImageCms.profileToProfile(im.convert("RGB") if im.mode not in ("RGB", "CMYK") else im,
                                               src, _SRGB_PROFILE, outputMode="RGB")
                meta["icc_converted_from"] = desc
        except Exception:
            meta["icc_ignored"] = True
    if im.mode != "RGB":
        meta["input_mode"] = im.mode
        im = im.convert("RGB")
    return im


# ----------------------------------------------------------------------------- 2. tilt
def _estimate_tilt(rgb: np.ndarray, max_deg: float) -> tuple[float, float, dict]:
    """Return (angle_deg, confidence, debug). Positive angle = content rotated clockwise."""
    h, w = rgb.shape[:2]
    s = 512.0 / max(h, w)
    small = cv2.resize(rgb, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA) if s < 1 else rgb
    sh, sw = small.shape[:2]
    if min(sh, sw) < 64:
        return 0.0, 0.0, {"reason": "too_small"}
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
    gray = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(gray, 60, 160)
    min_len = 0.22 * min(sh, sw)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 360, threshold=60, minLineLength=min_len, maxLineGap=4)
    if lines is None:
        return 0.0, 0.0, {"reason": "no_lines"}
    angs, wts, fam = [], [], []
    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        dx, dy = float(x2 - x1), float(y2 - y1)
        L = math.hypot(dx, dy)
        a = math.degrees(math.atan2(dy, dx))  # y down
        a = (a + 90) % 180 - 90  # [-90, 90)
        if abs(a) <= max_deg + 1:  # near-horizontal
            angs.append(a); wts.append(L); fam.append(0)
        elif abs(abs(a) - 90) <= max_deg + 1:  # near-vertical: deviation from vertical
            d = a - 90 if a > 0 else a + 90
            angs.append(d); wts.append(L); fam.append(1)
    if len(angs) < 3:
        return 0.0, 0.0, {"reason": "few_lines", "n": len(angs)}
    angs_a, wts_a, fam_a = np.array(angs), np.array(wts), np.array(fam)
    # weighted mode via 0.25-degree histogram smoothed
    bins = np.arange(-(max_deg + 1), max_deg + 1.0001, 0.25)
    hist, _ = np.histogram(angs_a, bins=bins, weights=wts_a)
    hist = np.convolve(hist, [0.5, 1, 0.5], mode="same")
    k = int(np.argmax(hist))
    mode = (bins[k] + bins[k + 1]) / 2
    inl = np.abs(angs_a - mode) <= 0.6
    support = wts_a[inl].sum()
    total = wts_a.sum()
    agree = support / total
    est = float(np.average(angs_a[inl], weights=wts_a[inl]))
    fams = set(fam_a[inl].tolist())
    n_in = int(inl.sum())
    # Confidence: lots of long agreeing line length, from >=3 segments, ideally both families
    supp_norm = support / max(sh, sw)
    conf = min(1.0, supp_norm / 2.5) * agree * (1.0 if len(fams) == 2 else 0.75) * min(1.0, n_in / 4)
    dbg = {"n_lines": len(angs), "n_inliers": n_in, "agree": round(agree, 3),
           "support": round(supp_norm, 2), "families": sorted(fams)}
    return est, float(conf), dbg


def _rotate_and_crop(img: np.ndarray, deg: float) -> np.ndarray:
    """Rotate by -deg (undo tilt) and crop the largest axis-aligned rect with no empty corners."""
    h, w = img.shape[:2]
    M = cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1.0)
    rot = cv2.warpAffine(img, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    a = math.radians(abs(deg))
    # largest rectangle of same aspect inscribed in rotated w x h rect
    cos, sin = math.cos(a), math.sin(a)
    if w <= 0 or h <= 0:
        return rot
    # scale factor so that the w x h box rotated fits inside original
    scale = min(w / (w * cos + h * sin), h / (w * sin + h * cos))
    cw, ch = int(w * scale), int(h * scale)
    x0, y0 = (w - cw) // 2, (h - ch) // 2
    return rot[y0:y0 + ch, x0:x0 + cw]


# ----------------------------------------------------------------------------- 3. subject / crop
def _detect_subject(rgb: np.ndarray) -> tuple[tuple[int, int, int, int] | None, float, dict]:
    """Return bbox (x0,y0,x1,y1) in full-res coords, confidence 0..1, debug."""
    h, w = rgb.shape[:2]
    s = 224.0 / max(h, w)
    small = cv2.resize(rgb, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA) if s < 1 else rgb.copy()
    s = small.shape[1] / w
    sh, sw = small.shape[:2]
    if min(sh, sw) < 40:
        return None, 0.0, {"reason": "too_small"}
    m = max(2, round(0.04 * min(sh, sw)))
    rect = (m, m, sw - 2 * m, sh - 2 * m)
    mask = np.zeros((sh, sw), np.uint8)
    bgd = np.zeros((1, 65), np.float64)
    fgd = np.zeros((1, 65), np.float64)
    cv2.setRNGSeed(12345)
    small_bgr = cv2.cvtColor(small, cv2.COLOR_RGB2BGR)
    cv2.grabCut(small_bgr, mask, rect, bgd, fgd, 3, cv2.GC_INIT_WITH_RECT)
    fg = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(fg, 8)
    if n <= 1:
        return None, 0.0, {"reason": "empty_mask"}
    areas = stats[1:, cv2.CC_STAT_AREA]
    big = areas.max()
    keep = [i + 1 for i, a in enumerate(areas) if a >= 0.06 * big and a >= 12]
    xs0 = min(stats[i, cv2.CC_STAT_LEFT] for i in keep)
    ys0 = min(stats[i, cv2.CC_STAT_TOP] for i in keep)
    xs1 = max(stats[i, cv2.CC_STAT_LEFT] + stats[i, cv2.CC_STAT_WIDTH] for i in keep)
    ys1 = max(stats[i, cv2.CC_STAT_TOP] + stats[i, cv2.CC_STAT_HEIGHT] for i in keep)
    fg_area = sum(int(areas[i - 1]) for i in keep)
    rect_area = rect[2] * rect[3]
    frac = fg_area / rect_area
    box_frac = ((xs1 - xs0) * (ys1 - ys0)) / rect_area
    # if the mask reaches the seed rectangle edge, the item probably continues -> extend to frame edge
    tol = m + max(2, round(0.02 * min(sh, sw)))
    touch = {"l": xs0 <= tol, "t": ys0 <= tol, "r": xs1 >= sw - tol, "b": ys1 >= sh - tol}
    if touch["l"]: xs0 = 0
    if touch["t"]: ys0 = 0
    if touch["r"]: xs1 = sw
    if touch["b"]: ys1 = sh
    # colour separation between fg and the seed background ring (Lab)
    lab_img = cv2.cvtColor(small, cv2.COLOR_RGB2LAB).astype(np.float32)
    fgm = fg > 0
    ring = np.zeros((sh, sw), bool); ring[:m, :] = ring[-m:, :] = True; ring[:, :m] = ring[:, -m:] = True
    sep = float(np.linalg.norm(lab_img[fgm].mean(0) - lab_img[ring & ~fgm].mean(0))) if (ring & ~fgm).any() and fgm.any() else 0.0
    dbg = {"fg_frac": round(frac, 3), "box_frac": round(box_frac, 3), "touch": [k for k, v in touch.items() if v],
           "components": len(keep), "lab_sep": round(sep, 1)}
    conf = 1.0
    if frac < 0.03:
        conf *= 0.2; dbg["reason"] = "tiny_mask"
    if box_frac > 0.92:
        conf *= 0.5
    if sum(touch.values()) >= 3:
        conf *= 0.6
    if len(keep) > 4:
        conf *= 0.7
    # centre prior: sellers frame the item roughly centrally. A box that misses the central
    # region usually locked onto background clutter (shelf, sign) -> do not trust it.
    cx0, cx1, cy0, cy1 = 0.4 * sw, 0.6 * sw, 0.4 * sh, 0.6 * sh
    if xs1 < cx0 or xs0 > cx1 or ys1 < cy0 or ys0 > cy1:
        conf *= 0.3; dbg["reason"] = "off_centre"
    grab_touch = dict(touch)
    if sep < 15:
        conf *= 0.4; dbg["reason"] = "low_colour_separation"
    dbg["touch"] = [k for k, v in touch.items() if v]
    dbg["fills_frame"] = bool(sum(grab_touch.values()) >= 3 and frac > 0.45)
    # fraction of each seed-rect edge line covered by foreground: ~1.0 means the item runs off that side
    k = m + 1
    dbg["edge_cov"] = {"l": round(float(fgm[m:sh - m, k].mean()), 2), "r": round(float(fgm[m:sh - m, sw - k - 1].mean()), 2),
                       "t": round(float(fgm[k, m:sw - m].mean()), 2), "b": round(float(fgm[sh - k - 1, m:sw - m].mean()), 2)}
    inv = 1.0 / s
    box = (int(math.floor(xs0 * inv)), int(math.floor(ys0 * inv)),
           min(w, int(math.ceil(xs1 * inv))), min(h, int(math.ceil(ys1 * inv))))
    return box, conf, dbg


def _fit_aspect(need: tuple[float, float, float, float], ratio: float, W: int, H: int) -> tuple[int, int, int, int]:
    """Smallest ratio-shaped box containing `need`; shifted inside the image when possible.
    May extend outside the image (=> padding) only when the image cannot contain it."""
    x0, y0, x1, y1 = need
    nw, nh = x1 - x0, y1 - y0
    if nw / nh < ratio:
        cw, ch = nh * ratio, nh
    else:
        cw, ch = nw, nw / ratio
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2

    def place(c: float, size: float, lim: int) -> float:
        if size >= lim:
            return (lim - size) / 2  # centred, pads both sides equally
        return min(max(c - size / 2, 0.0), lim - size)

    bx, by = place(cx, cw, W), place(cy, ch, H)
    return (round(bx), round(by), round(bx + cw), round(by + ch))


def _blur_fill_crop(img: np.ndarray, box: tuple[int, int, int, int]) -> np.ndarray:
    """Crop `box`; any out-of-image area is filled by extending the nearest edge pixels
    (replicate) and blurring them hard, so bars match local edge colour without streaks."""
    H, W = img.shape[:2]
    x0, y0, x1, y1 = box
    if x0 >= 0 and y0 >= 0 and x1 <= W and y1 <= H:
        return img[y0:y1, x0:x1].copy()
    l, t, r, b = max(0, -x0), max(0, -y0), max(0, x1 - W), max(0, y1 - H)
    sx0, sy0, sx1, sy1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    core = img[sy0:sy1, sx0:sx1]
    # edge-replicate extension (only the photo's own border colours, never the item reflected
    # into the bar) + a very heavy blur so replicate streaks become a smooth gradient
    ext = cv2.copyMakeBorder(core, t, b, l, r, cv2.BORDER_REPLICATE)
    ch, cw = ext.shape[:2]
    sig = max(4.0, 0.10 * max(ch, cw))
    k = 4  # blur at low res for speed
    small = cv2.resize(ext, (max(1, cw // k), max(1, ch // k)), interpolation=cv2.INTER_AREA)
    small = cv2.GaussianBlur(small, (0, 0), sig / k)
    blur = cv2.resize(small, (cw, ch), interpolation=cv2.INTER_LINEAR)
    # no feather band: raw replicate pixels there show up as streaks; the blurred pad already starts
    # at the photo's own edge colour, so the seam is soft without touching any photo pixel.
    out = blur.astype(np.float32)
    out[t:t + core.shape[0], l:l + core.shape[1]] = core
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


# ----------------------------------------------------------------------------- 4. colour
def _colour_lut(rgb: np.ndarray, exclude_mask: np.ndarray | None, meta: dict) -> np.ndarray | None:
    """Compute a (3,256) uint8 LUT for WB + exposure + contrast. None if no-op."""
    h, w = rgb.shape[:2]
    s = 400.0 / max(h, w)
    small = cv2.resize(rgb, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA) if s < 1 else rgb
    px = small.reshape(-1, 3)
    lin = _LIN_LUT[px]  # float64 linear
    Y = lin @ np.array([0.2126, 0.7152, 0.0722])

    # --- white balance: near-neutral, non-clipped, not-dark pixels; prefer background pixels
    mx = px.max(1).astype(np.float64); mn = px.min(1).astype(np.float64)
    sat = (mx - mn) / np.maximum(mx, 1)
    ok = (mx < 250) & (Y > 0.06)
    neutral = ok & (sat < 0.28)
    wb_src = "none"
    gains = np.ones(3)
    if neutral.mean() > 0.03:
        sel = lin[neutral]
        ysel = Y[neutral]
        top = ysel >= np.quantile(ysel, 0.5)  # brighter half of neutrals ~ white-patch-ish
        illum = sel[top].mean(0)
        wb_src = "neutral_px"
        strength = 0.7
    else:
        # shades-of-grey (p=6) fallback, weak
        illum = np.power(np.mean(np.power(lin[ok] if ok.any() else lin, 6), 0), 1 / 6)
        wb_src = "shades_of_grey"
        strength = 0.35
    illum = np.maximum(illum, 1e-4)
    g = illum.mean() / illum
    g = np.power(g, strength)
    g = np.clip(g, 0.82, 1.22)
    cast = float(np.max(np.abs(np.log(g))))
    if cast < 0.025:  # < ~2.5 % channel gain: leave colour alone
        g = np.ones(3); wb_src += "_skipped"
    if g.max() / g.min() > 1.35:  # cap total cast correction (clothing colour fidelity)
        lg = np.log(g); lg = (lg - lg.mean()) * math.log(1.35) / (lg.max() - lg.min()); g = np.exp(lg)
    g = g / g.min()  # only boost, so clipped whites stay white after the shoulder
    meta["wb_gains"] = [round(float(v), 4) for v in g]
    meta["wb_source"] = wb_src

    # --- exposure: mid-tone target, limited by highlights
    Yg = (lin * g) @ np.array([0.2126, 0.7152, 0.0722])
    med = float(np.median(Yg))
    p995 = float(np.quantile((lin * g).max(1), 0.995))
    target = 0.20  # ~sRGB 0.48
    e = target / max(med, 1e-4)
    e = min(e, 1.9, 1.12 / max(p995, 1e-3))  # allow mild shoulder compression only
    e = max(e, 1.0)  # never darken: white backgrounds must stay white
    if p995 >= 0.75:
        # the frame already contains real whites (>= ~sRGB 225): it is not under-exposed, the
        # low median just means a dark item (black bag, navy coat). Brightening would grey it out.
        # Allow only enough lift to bring those whites to ~0.92 linear (sRGB ~246) - no shoulder push.
        e = min(e, max(1.05, 0.92 / p995))
    e = float(e)
    if abs(e - 1.0) < 0.04:
        e = 1.0
    meta["exposure_gain"] = round(e, 4)
    meta["median_luma_in"] = round(float(_to_srgb(np.array(np.median(Y)))), 3)

    # --- per-channel curve
    knee = 0.78
    curves = []
    for c in range(3):
        t = g[c] * e
        x = _LIN_LUT * t
        if t > 1.0:
            xm = t  # value of input 255
            span = 1 - knee
            k = 1 - math.exp(-(xm - knee) / span)
            hi = knee + span * (1 - np.exp(-(x - knee) / span)) / k
            x = np.where(x > knee, hi, x)
        curves.append(_to_srgb(x))
    cur = np.stack(curves)  # (3,256) sRGB 0..1

    # --- black point + gentle contrast, decided on the corrected luminance histogram
    yv = (0.2126 * cur[0][px[:, 0]] + 0.7152 * cur[1][px[:, 1]] + 0.0722 * cur[2][px[:, 2]])
    p_lo, p_hi = np.quantile(yv, [0.005, 0.995])
    bp = float(min(max(p_lo - 0.02, 0.0), 0.06))
    std = float(yv.std())
    contrast = 0.0
    if std < 0.17 and p_hi - p_lo < 0.85:
        contrast = float(min(0.25, (0.17 - std) * 2.5))
    if bp > 0.005:
        cur = np.clip((cur - bp) / (1 - bp), 0, 1)
    if contrast > 0.01:
        # blend with smoothstep S-curve centred on mid grey
        sc = cur * cur * (3 - 2 * cur)
        cur = (1 - contrast) * cur + contrast * sc
    meta["black_point"] = round(bp, 4)
    meta["contrast"] = round(contrast, 4)

    lut = np.clip(np.round(cur * 255), 0, 255).astype(np.uint8)
    ident = np.arange(256)
    if np.abs(lut.astype(int) - ident).max() <= 2:
        meta["colour_noop"] = True
        return None
    return lut


# ----------------------------------------------------------------------------- main
def enhance(image_bytes: bytes, aspect: str = "1:1", *, max_edge: int = MAX_EDGE,
            quality: int = JPEG_QUALITY, pad_frac: float = 0.08, max_tilt: float = 5.0,
            do_crop: bool = True, do_colour: bool = True, do_tilt: bool = True) -> tuple[bytes, dict[str, Any]]:
    if aspect not in ASPECTS:
        raise ValueError(f"aspect must be one of {sorted(ASPECTS)}")
    t0 = time.perf_counter()
    ratio = ASPECTS[aspect]
    meta: dict[str, Any] = {"engine": ENGINE_VERSION, "aspect": aspect, "fallbacks": []}

    im = _decode(image_bytes, meta)
    rgb = np.asarray(im, dtype=np.uint8)
    if rgb.ndim != 3:
        rgb = np.stack([rgb] * 3, -1)

    # 2. tilt
    meta["tilt_deg"] = 0.0
    if do_tilt:
        est, conf, dbg = _estimate_tilt(rgb, max_tilt)
        meta["tilt_estimate"] = round(est, 3)
        meta["tilt_confidence"] = round(conf, 3)
        meta["tilt_debug"] = dbg
        if conf >= 0.5 and 0.4 <= abs(est) <= max_tilt:
            rgb = _rotate_and_crop(rgb, est)
            meta["tilt_deg"] = round(est, 3)
        elif abs(est) > 0.4:
            meta["fallbacks"].append("tilt_low_confidence")
    H, W = rgb.shape[:2]
    meta["work_size"] = [W, H]

    # 3. crop
    box = None
    if do_crop:
        sub, conf, dbg = _detect_subject(rgb)
        meta["subject_confidence"] = round(conf, 3)
        meta["subject_debug"] = dbg
        cut_sides = ("l", "r") if W / H > ratio else ("t", "b")
        cov = dbg.get("edge_cov", {})
        if max(W, H) < MIN_CROP_EDGE:
            # thumbnails / screenshots: cropping would destroy what little resolution there is
            meta["fallbacks"].append("input_too_small_to_crop")
        elif dbg.get("fills_frame") and all(cov.get(k_, 0) >= 0.6 for k_ in cut_sides):
            # close-up / detail shot: the item runs off >=3 frame edges, so there is no "whole item"
            # to protect; a centred crop beats blurred side bars.
            meta["fallbacks"].append("detail_fills_frame")
            meta["detail_center_ok"] = True
        elif dbg.get("fills_frame"):
            meta["fallbacks"].append("fills_frame_unsafe_to_trim")
        elif sub is not None and conf >= 0.5:
            x0, y0, x1, y1 = sub
            p = pad_frac * max(x1 - x0, y1 - y0)
            need = (max(0, x0 - p), max(0, y0 - p), min(W, x1 + p), min(H, y1 + p))
            # never zoom past 1.8x of the frame (limits damage from a partial mask)
            min_w, min_h = W / 1.8, H / 1.8
            nx0, ny0, nx1, ny1 = need
            if nx1 - nx0 < min_w:
                c = (nx0 + nx1) / 2; nx0, nx1 = c - min_w / 2, c + min_w / 2
                if nx0 < 0: nx1 -= nx0; nx0 = 0
                if nx1 > W: nx0 -= nx1 - W; nx1 = W
            if ny1 - ny0 < min_h:
                c = (ny0 + ny1) / 2; ny0, ny1 = c - min_h / 2, c + min_h / 2
                if ny0 < 0: ny1 -= ny0; ny0 = 0
                if ny1 > H: ny0 -= ny1 - H; ny1 = H
            meta["subject_box"] = [int(v) for v in sub]
            box = _fit_aspect((nx0, ny0, nx1, ny1), ratio, W, H)
            meta["crop_mode"] = "subject"
        else:
            meta["fallbacks"].append("subject_low_confidence" if sub is not None else "subject_not_found")
    if box is None and do_crop and meta.get("detail_center_ok"):
        if W / H > ratio:
            cw, ch = H * ratio, H
        else:
            cw, ch = W, W / ratio
        box = (round((W - cw) / 2), round((H - ch) / 2), round((W + cw) / 2), round((H + ch) / 2))
        meta["crop_mode"] = "detail_center"
    if box is None:
        # safe fallback: centred crop of full frame if it trims <= 4 % per side, else fit+pad
        if W / H > ratio:
            cw, ch = H * ratio, H
        else:
            cw, ch = W, W / ratio
        trim = max((W - cw) / W, (H - ch) / H) / 2
        if trim <= 0.04:
            box = (round((W - cw) / 2), round((H - ch) / 2), round((W + cw) / 2), round((H + ch) / 2))
            meta["crop_mode"] = "fallback_center"
        else:
            box = _fit_aspect((0, 0, W, H), ratio, W, H)
            meta["crop_mode"] = "fallback_fit_pad"
    bx0, by0, bx1, by1 = box
    meta["crop_box"] = [bx0, by0, bx1, by1]
    pad_px = max(0, -bx0) + max(0, -by0) + max(0, bx1 - W) + max(0, by1 - H)
    meta["padded"] = pad_px > 0

    # 4. colour (stats from the visible region inside the image)
    lut = None
    if do_colour:
        vis = rgb[max(0, by0):min(H, by1), max(0, bx0):min(W, bx1)]
        lut = _colour_lut(vis, None, meta)
    if lut is not None:
        rgb = np.stack([lut[c][rgb[..., c]] for c in range(3)], -1)
    out = _blur_fill_crop(rgb, box)

    # 5. resize + encode
    oh, ow = out.shape[:2]
    if max(oh, ow) > max_edge:
        s = max_edge / max(oh, ow)
        out = cv2.resize(out, (round(ow * s), round(oh * s)), interpolation=cv2.INTER_AREA)
    res = Image.fromarray(np.ascontiguousarray(out), "RGB")
    buf = io.BytesIO()
    res.save(buf, "JPEG", quality=quality, optimize=True, icc_profile=_SRGB_ICC)  # no exif => GPS stripped
    meta["output_size"] = list(res.size)
    meta["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return buf.getvalue(), meta
