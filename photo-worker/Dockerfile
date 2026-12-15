# VintageFolio photo worker: FastAPI (/health, /wake) + background enhance-job loop.
# Build context: this directory (photo-worker/).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PORT=8080

# opencv-python-headless needs no libGL, but its wheel links against glib.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY pyproject.toml ./
COPY vintagefolio_photo_worker ./vintagefolio_photo_worker
RUN pip install .

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin worker
USER worker

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os,urllib.request;urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT','8080'), timeout=4)" || exit 1

# __main__ reads $PORT (default 8080) and starts uvicorn on 0.0.0.0.
CMD ["python", "-m", "vintagefolio_photo_worker"]
