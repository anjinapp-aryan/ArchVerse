# syntax=docker/dockerfile:1

# =============================================================================
# ArchVerse Production Dockerfile
# Stack: Next.js 16.4.6 (standalone) + React 19.3.1 + Node 24.14.1 (node:sqlite)
# =============================================================================

FROM node:24.14.1-slim AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# -----------------------------------------------------------------------------
FROM node:24.14.1-slim AS builder
WORKDIR /app

ARG ARCHVERSE_ENABLE_HSTS=false
ENV NEXT_TELEMETRY_DISABLED=1 \
    ARCHVERSE_ENABLE_HSTS=${ARCHVERSE_ENABLE_HSTS}

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

# -----------------------------------------------------------------------------
FROM node:24.14.1-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    ARCHVERSE_DB_PATH=/data/archverse-learning.db \
    ARCHVERSE_TRUST_PROXY=true \
    ARCHVERSE_REQUIRE_SESSION_SECRET=true

# Create persistent SQLite volume directory owned by non-root `node` user
RUN mkdir -p /data && chown -R node:node /data /app

# Copy Next.js standalone server + static assets + SQLite backup/restore CLI
# Note: repository has no `public/` directory; omit COPY for `public/`.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/scripts/db-backup-restore.mjs ./scripts/db-backup-restore.mjs
COPY --from=builder --chown=node:node /app/scripts/promote-studio-role.mjs ./scripts/promote-studio-role.mjs

USER node

EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1))"]

CMD ["node", "server.js"]
