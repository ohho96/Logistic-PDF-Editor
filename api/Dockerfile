FROM node:20-alpine AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
COPY package.json pnpm-workspace.yaml ./
COPY packages/shared-types/package.json ./packages/shared-types/
COPY api/package.json ./api/
RUN pnpm install
COPY packages/shared-types ./packages/shared-types
COPY api ./api
RUN pnpm --filter @logistic-pdf/shared-types build
RUN pnpm --filter @logistic-pdf/api build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=development
COPY --from=builder /app/api/dist ./dist
COPY --from=builder /app/api/package.json ./
COPY --from=builder /app/node_modules ./node_modules
EXPOSE 3001
CMD ["node", "dist/index.js"]
