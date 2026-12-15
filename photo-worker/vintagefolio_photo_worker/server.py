"""FastAPI surface: GET /health (public, no secrets) and POST /wake (bearer-authenticated)."""
from __future__ import annotations

import hmac
import logging
import os
from contextlib import asynccontextmanager
from typing import Callable

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .loop import WorkerLoop

log = logging.getLogger('vintagefolio_photo_worker')


def build_default_loop() -> WorkerLoop | None:
    """Real store + vendored engine from the environment; None when misconfigured."""
    from .engine import ENGINE_VERSION, enhance
    from .store import SupabaseStore

    try:
        store = SupabaseStore.load()
    except (OSError, RuntimeError) as exc:
        # The message names the missing setting group, never a value.
        log.error('photo worker not configured: %s', exc)
        return None
    return WorkerLoop(store, enhance, ENGINE_VERSION)


def create_app(loop_factory: Callable[[], WorkerLoop | None] = build_default_loop,
               secret_getter: Callable[[], str | None] = lambda: os.environ.get('PHOTO_WORKER_SECRET')) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        loop = loop_factory()
        app.state.loop = loop
        if loop is not None:
            loop.start()
        try:
            yield
        finally:
            if loop is not None:
                loop.stop()

    app = FastAPI(title='VintageFolio photo worker', docs_url=None, redoc_url=None,
                  openapi_url=None, lifespan=lifespan)

    @app.get('/health')
    def health(request: Request):
        loop = getattr(request.app.state, 'loop', None)
        if loop is None or not loop.alive:
            return JSONResponse({'status': 'unavailable'}, status_code=503)
        return {'status': 'ok'}

    @app.post('/wake')
    def wake(request: Request):
        secret = secret_getter() or ''
        if not secret:
            return JSONResponse({'error': 'wake disabled'}, status_code=503)
        header = request.headers.get('authorization', '')
        scheme, _, token = header.partition(' ')
        ok = scheme.lower() == 'bearer' and hmac.compare_digest(token.strip().encode(), secret.encode())
        if not ok:
            return JSONResponse({'error': 'unauthorized'}, status_code=401,
                                headers={'WWW-Authenticate': 'Bearer'})
        loop = getattr(request.app.state, 'loop', None)
        if loop is None:
            return JSONResponse({'error': 'worker unavailable'}, status_code=503)
        loop.wake()
        return JSONResponse({'status': 'queued'}, status_code=202)

    return app
