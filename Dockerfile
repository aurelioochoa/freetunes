# freetunes single-port image: Vite build + FastAPI serving :8000 (UI at /).
# USB needs host usbmuxd: run with --network host -v /var/run/usbmuxd:/var/run/usbmuxd
FROM node:20-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm build

FROM python:3.12-slim AS api
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 FREETUNES_MOCK=0
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
      libimobiledevice-utils usbmuxd ffmpeg exiftool \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./backend/
COPY --from=ui /ui/dist ./frontend/dist/
EXPOSE 8000
CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
