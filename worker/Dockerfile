FROM python:3.12-slim

WORKDIR /workspace

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PIP_DISABLE_PIP_VERSION_CHECK=1

ARG PYTORCH_CPU_INDEX_URL=https://download.pytorch.org/whl/cpu
ARG TORCH_VERSION=2.13.0
ARG TORCHVISION_VERSION=0.28.0
ARG PIP_VERSION=26.2.1
ARG SETUPTOOLS_VERSION=84.0.0

COPY pyproject.toml /workspace/pyproject.toml
COPY api /workspace/api
COPY worker /workspace/worker
RUN python -m pip install --no-cache-dir --upgrade \
        "pip==${PIP_VERSION}" \
        "setuptools==${SETUPTOOLS_VERSION}" \
    && python -m pip install --no-cache-dir \
        --index-url "${PYTORCH_CPU_INDEX_URL}" \
        "torch==${TORCH_VERSION}" \
        "torchvision==${TORCHVISION_VERSION}" \
    && python -m pip install --no-cache-dir ".[worker]" \
    && groupadd --system pixelqueue \
    && useradd --system --gid pixelqueue --create-home pixelqueue \
    && chown -R pixelqueue:pixelqueue /workspace

ENV YOLO_CONFIG_DIR=/home/pixelqueue/.config/Ultralytics
RUN install -d -o pixelqueue -g pixelqueue "${YOLO_CONFIG_DIR}"

USER pixelqueue

CMD ["celery", "-A", "worker.worker_tasks:celery", "worker", "--loglevel=INFO", "--concurrency=1", "--pool=solo"]
