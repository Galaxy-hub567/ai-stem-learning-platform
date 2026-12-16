FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Install Python dependencies first for layer caching
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --upgrade pip && pip install -r /app/backend/requirements.txt

# Copy backend source & sample curriculum data
COPY backend /app/backend
COPY sample_data /app/sample_data

RUN mkdir -p /app/uploads /app/exports /app/data/vaults

WORKDIR /app/backend

EXPOSE 8000

# Initialize schema/seed data once, then launch multi-worker ASGI server
CMD ["sh", "-c", "python init_db.py && uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers ${UVICORN_WORKERS:-2} --proxy-headers --forwarded-allow-ips='*'"]
