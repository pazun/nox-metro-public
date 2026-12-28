# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG NOX_COMMIT=""
RUN NOX_COMMIT="$NOX_COMMIT" npm run release

# The release folder holds the bundled server, the web app and the dataset. Nothing else is needed to run it.
FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 NOX_DB=/data/nox-metro.sqlite NOX_BACKUPS=/data/backups MALLOC_ARENA_MAX=2 UV_THREADPOOL_SIZE=2
WORKDIR /app
COPY --from=build --chown=root:root /src/build ./
RUN install -d -o node -g node -m 700 /data
USER node
VOLUME /data
EXPOSE 8787
# The first start imports every network, which takes up to a minute on a small server.
HEALTHCHECK --interval=30s --timeout=6s --start-period=90s --retries=3 CMD ["node", "server/health.js"]
# A small young generation and few allocator pools keep the process near 130 MB instead of 200.
CMD ["node", "--disable-warning=ExperimentalWarning", "--max-old-space-size=96", "--max-semi-space-size=1", "--optimize-for-size", "--single-threaded-gc", "server/index.js"]
