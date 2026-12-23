FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1

FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/frontend/package.json apps/frontend/
COPY apps/backend/package.json apps/backend/
COPY packages/shared/package.json packages/shared/
COPY apps/backend/prisma/ apps/backend/prisma/
COPY apps/backend/prisma.config.ts apps/backend/
COPY apps/backend/src/policy.ts apps/backend/src/

FROM manifests AS build
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
RUN npm run build

FROM manifests AS runtime
RUN npm ci --omit=dev -w @pairpad/backend -w @pairpad/shared --no-audit --no-fund \
    && npm cache clean --force
COPY --from=build /app/packages/shared/src/ packages/shared/src/
COPY --from=build /app/apps/backend/dist/ apps/backend/dist/
COPY --from=build /app/apps/frontend/dist/ apps/frontend/dist/
ENV NODE_ENV=production PORT=10000
USER node
EXPOSE 10000
CMD ["node", "apps/backend/dist/index.js"]
