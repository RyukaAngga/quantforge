# QuantForge — Reproducible Multi-Stage Dockerfile (Node 24 LTS)
#
# For strict institutional digest pinning, replace the base tag with a verified
# sha256 manifest digest (e.g., node:24-bookworm-slim@sha256:<digest>).
#
# Targets:
#   - research : Deterministic test, audit, & offline research runner (`npm test`)
#   - gateway  : Local FX Paper Gateway (`node:sqlite` + SSE on port 4010, paper-only)
#   - web      : Built Dashboard Web Terminal (served on port 5173, proxying /api -> gateway)

FROM node:24-bookworm-slim AS base

ENV TZ=UTC \
    LANG=C.UTF-8 \
    NODE_ENV=production

WORKDIR /workspace

# Install git for baseline tag verification & reproducible commit pinning
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy root manifests first for deterministic dependency layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY services ./services
COPY infra ./infra
COPY apps/fx-gateway/package.json ./apps/fx-gateway/package.json
COPY apps/fx-gateway/tsconfig.json ./apps/fx-gateway/tsconfig.json

# Install workspace dependencies without mutating protected package-lock.json
RUN NODE_ENV=development npm install --no-package-lock --no-audit --no-fund

# -----------------------------------------------------------------------------
# Stage: core-build — Compile all workspace packages, services, infra, & gateway
# -----------------------------------------------------------------------------
FROM base AS core-build

COPY apps/fx-gateway ./apps/fx-gateway
COPY research ./research
COPY tools ./tools
COPY tests ./tests
COPY docs ./docs
COPY AGENTS.md ./AGENTS.md

RUN npm run build \
    && npm --prefix apps/fx-gateway run build

# -----------------------------------------------------------------------------
# Stage: research — Deterministic offline test & audit runner
# -----------------------------------------------------------------------------
FROM core-build AS research

ENV NODE_ENV=test \
    QF_OFFLINE_ONLY=1

VOLUME ["/data", "/reports"]

CMD ["npm", "test"]

# -----------------------------------------------------------------------------
# Stage: gateway — Local FX Paper Broker & SSE Gateway (paper-only, port 4010)
# -----------------------------------------------------------------------------
FROM core-build AS gateway

RUN mkdir -p /var/lib/quantforge && chown -R node:node /var/lib/quantforge /workspace

ENV QF_GATEWAY_HOST=0.0.0.0 \
    QF_GATEWAY_PORT=4010 \
    QF_GATEWAY_DB_PATH=/var/lib/quantforge/fx-gateway.sqlite \
    QF_FEED_MODE=LIVE_PUBLIC \
    QF_OFFLINE_ONLY=0

USER node

EXPOSE 4010
VOLUME ["/var/lib/quantforge", "/data"]

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4010/api/fx/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/fx-gateway/dist/index.js"]

# -----------------------------------------------------------------------------
# Stage: web — Production-built Dashboard Web UI (port 5173)
# -----------------------------------------------------------------------------
FROM node:24-bookworm-slim AS web

ENV TZ=UTC \
    LANG=C.UTF-8

WORKDIR /workspace/apps/dashboard-web

COPY apps/dashboard-web/package.json apps/dashboard-web/package-lock.json ./
RUN npm ci

COPY apps/dashboard-web ./
RUN npm run build

USER node

EXPOSE 5173

ENV QF_GATEWAY_URL=http://gateway:4010

CMD ["npx", "vite", "preview", "--host", "0.0.0.0", "--port", "5173"]
