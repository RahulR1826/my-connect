# MY CONNECT: one container serves the web app, the API and the real-time calling socket.
# Build: docker build -t myconnect .
# Run:   docker run -p 5000:5000 --env-file backend/.env myconnect
#        (needs MYSQL_URL; set S3_* for recordings and REDIS_URL for several instances, else mount /data)

# ── 1. Build the web app ──
FROM node:24-bookworm-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

# ── 2. Backend dependencies (build tools are a fallback for native modules without a prebuilt binary) ──
FROM node:24-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ── 3. Runtime ──
FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    PORT=5000 \
    RECORDINGS_DIR=/data/recordings \
    FRONTEND_DIST=/app/frontend/dist
WORKDIR /app/backend
COPY --from=deps /app/backend/node_modules ./node_modules
COPY backend/package.json ./
COPY backend/src ./src
COPY backend/seed ./seed
COPY backend/scripts ./scripts
COPY --from=web /app/frontend/dist /app/frontend/dist
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
