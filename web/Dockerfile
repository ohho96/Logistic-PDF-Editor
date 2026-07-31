FROM node:20-alpine AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
COPY package.json pnpm-workspace.yaml ./
COPY packages/shared-types/package.json ./packages/shared-types/
COPY web/package.json ./web/
RUN pnpm install
COPY packages/shared-types ./packages/shared-types
COPY web ./web
RUN pnpm --filter @logistic-pdf/shared-types build
RUN pnpm --filter @logistic-pdf/web build

FROM node:20-alpine
WORKDIR /app
RUN npm install -g serve
COPY --from=builder /app/web/dist ./dist
EXPOSE 5173
CMD ["serve", "-s", "dist", "-l", "5173"]
