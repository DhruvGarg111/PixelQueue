# One root build definition with reusable stages (plan §6.1):
#   frontend-build -> node deps + Vite build
#   python-base   -> shared PixelQueue package, non-ML runtime
#   web           -> frontend assets + API dependencies
#   worker        -> worker dependencies + CPU-only ML wheels
#
# The `compact` target bundles the web assets and ML dependencies so a
# single-node deployment can run FastAPI and the PostgreSQL queue runner.
#
# Keeping Torch/Ultralytics out of `web` preserves API image size and
# startup; `worker` adds them on top of the same base.

ARG PYTHON_IMAGE=python:3.12-slim

# ---------------------------------------------------------------- frontend
FROM node:20-slim AS frontend-build
WORKDIR /app

ENV NODE_OPTIONS="--max-old-space-size=1536"

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
# Same-origin deployment: no VITE_API_URL; the SPA calls /api relative.
RUN npm run build

# ------------------------------------------------------------- python-base
FROM ${PYTHON_IMAGE} AS python-base
WORKDIR /workspace

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

ARG PIP_VERSION=26.2.1
ARG SETUPTOOLS_VERSION=84.0.0

RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml README.md /workspace/
COPY api /workspace/api
COPY worker /workspace/worker
RUN python -m pip install --no-cache-dir --upgrade \
        "pip==${PIP_VERSION}" \
        "setuptools==${SETUPTOOLS_VERSION}" \
    && python -m pip install --no-cache-dir ".[api]" \
    && groupadd --system pixelqueue \
    && useradd --system --gid pixelqueue --create-home pixelqueue \
    && chown -R pixelqueue:pixelqueue /workspace

USER pixelqueue

# --------------------------------------------------------------------- web
FROM python-base AS web
# The production React build is served by FastAPI (app/web/static.py).
# STATIC_DIR points at the copied build because pip installs the app
# package into site-packages, away from this source tree.
COPY --from=frontend-build --chown=pixelqueue:pixelqueue /app/dist/ /workspace/frontend-dist/
ENV STATIC_DIR=/workspace/frontend-dist

EXPOSE 8000
CMD ["sh", "-c", "alembic -c api/alembic.ini upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]

# ----------------------------------------------------------------- frontend
FROM nginx:1.27-alpine AS frontend
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

# ------------------------------------------------------------------ worker
FROM python-base AS worker
ARG PYTORCH_CPU_INDEX_URL=https://download.pytorch.org/whl/cpu
ARG TORCH_VERSION=2.13.0
ARG TORCHVISION_VERSION=0.28.0

USER root
RUN python -m pip install --no-cache-dir \
        --index-url "${PYTORCH_CPU_INDEX_URL}" \
        "torch==${TORCH_VERSION}" \
        "torchvision==${TORCHVISION_VERSION}" \
    && python -m pip install --no-cache-dir ".[worker]"
USER pixelqueue

ENV YOLO_CONFIG_DIR=/home/pixelqueue/.config/Ultralytics
RUN install -d -o pixelqueue -g pixelqueue "${YOLO_CONFIG_DIR}" \
    && python -c "from ultralytics import YOLO; YOLO('yolov8n-seg.pt')"

# Embed Celery Beat so the standard topology runs the same bounded retention
# and upload-intent cleanup jobs as compact mode without a second scheduler
# container. A worker restart restarts both consumers together.
CMD ["celery", "-A", "worker.worker_tasks:celery", "worker", "--loglevel=INFO", "--concurrency=1", "--pool=solo", "--beat"]

# ------------------------------------------------------------------ compact
FROM worker AS compact
USER root
COPY --from=frontend-build --chown=pixelqueue:pixelqueue /app/dist/ /workspace/frontend-dist/
RUN install -d -o pixelqueue -g pixelqueue /workspace/data/objects
USER pixelqueue
ENV STATIC_DIR=/workspace/frontend-dist \
    STORAGE_BACKEND=local \
    JOB_BACKEND=database \
    EVENT_BACKEND=database \
    LOCAL_STORAGE_ROOT=/workspace/data/objects

EXPOSE 8000
# Compose supplies the database URL and local signing secret. The supervisor
# launches migrations, manages both processes, and handles graceful signal propagation.
CMD ["python", "-m", "app.supervisor"]
