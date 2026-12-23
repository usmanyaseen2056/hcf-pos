# The ONLINE DEMO for the client to review (branch "demo"): Render free Web Service + Neon.
# Not used by the shop's Windows install. See docs/DEMO-DEPLOY.md.
#
# Build: web + api; the API serves the web app. Chromium (headless shell) makes the PDFs.

FROM node:22-bookworm-slim AS build
ENV CI=true
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @hcf/core build \
 && pnpm --filter @hcf/api build \
 && pnpm --filter @hcf/web build
# Only what runs: the API with its production packages (real folders), and the built web app.
RUN pnpm --config.node-linker=hoisted --filter @hcf/api deploy --prod --ignore-scripts /out/apps/api \
 && rm -rf /out/apps/api/test /out/apps/api/data /out/apps/api/backups /out/apps/api/secrets \
           /out/apps/api/e2e-data /out/apps/api/e2e-backups /out/apps/api/test-data \
           /out/apps/api/test-backups /out/apps/api/test-drive /out/apps/api/.env \
 && mkdir -p /out/apps/web && cp -r apps/web/dist /out/apps/web/dist

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    DEMO_MODE=true \
    PDF_LOW_MEMORY=true \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    DATA_DIR=/app/data \
    NODE_OPTIONS=--max-old-space-size=256
WORKDIR /app
COPY --from=build /out /app
# Chromium's headless shell and the system libraries it needs (no full browser: less memory).
RUN node apps/api/node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 10000
CMD ["node", "apps/api/dist/main.js"]
