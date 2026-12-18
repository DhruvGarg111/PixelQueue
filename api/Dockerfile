FROM python:3.12-slim

WORKDIR /workspace

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PIP_DISABLE_PIP_VERSION_CHECK=1

ARG PIP_VERSION=26.2.1
ARG SETUPTOOLS_VERSION=84.0.0

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml /workspace/pyproject.toml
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

EXPOSE 8000

CMD ["sh", "-c", "alembic -c api/alembic.ini upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
