"""400px max-dimension WebP thumbnails for grid views."""
import io

from PIL import Image

THUMB_MAX_DIM = 400
THUMB_QUALITY = 78


def make_thumbnail(image_bytes: bytes, max_dim: int = THUMB_MAX_DIM, quality: int = THUMB_QUALITY) -> bytes:
    """Downscale (never upscale) to fit max_dim x max_dim and encode as WebP."""
    with Image.open(io.BytesIO(image_bytes)) as im:
        im = im.convert('RGB')
        im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        im.save(out, 'WEBP', quality=quality, method=4)
    return out.getvalue()
