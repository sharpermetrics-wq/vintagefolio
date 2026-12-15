"""Entrypoint: one process serving /health + /wake with the job loop in a background thread."""
import logging
import os


def port(env=None) -> int:
    env = os.environ if env is None else env
    try:
        value = int((env.get('PORT') or '8080').strip())
    except ValueError:
        return 8080
    return value if 0 < value < 65536 else 8080


def main():
    import uvicorn

    from .server import create_app

    logging.basicConfig(level=logging.INFO, format='%(levelname)s %(name)s: %(message)s')
    # access_log off: Railway healthchecks would otherwise log a line every probe.
    uvicorn.run(create_app(), host='0.0.0.0', port=port(), access_log=False, log_level='info')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
