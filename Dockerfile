# BLIND CALL — Standalone Staging Container (Zero Vite Dependency at Runtime)
FROM oven/bun:1.3-alpine AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY packages/sdk/package.json packages/sdk/package.json
COPY apps/web/package.json apps/web/package.json

RUN bun install --frozen-lockfile

COPY packages/sdk packages/sdk
COPY apps/web apps/web

RUN bun --filter @blind-call/web build

FROM oven/bun:1.3-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV HOST=0.0.0.0

# Preserve Bun workspace dependency resolution layout (root .bun store + workspace node_modules symlinks)
COPY --from=builder /app/package.json /app/bun.lock ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/sdk ./packages/sdk
COPY --from=builder /app/apps/web/package.json ./apps/web/package.json
COPY --from=builder /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY --from=builder /app/apps/web/server ./apps/web/server

EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1

CMD ["bun", "run", "--cwd", "apps/web", "start:staging"]
