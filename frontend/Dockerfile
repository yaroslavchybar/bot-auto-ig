# syntax=docker/dockerfile:1.7
FROM node:24.21.0-bookworm-slim AS frontend-build

COPY --from=oven/bun:1.4.4-slim /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

COPY --from=repo_root package.json bun.lock ./
COPY --from=repo_root server/package.json ./server/package.json
COPY --from=repo_root frontend/package.json ./frontend/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --ignore-scripts

COPY . ./frontend/
COPY --from=convex_src . /app/convex/
COPY --from=repo_root tsconfig.json ./tsconfig.json
COPY --from=repo_root vite.config.ts ./vite.config.ts
COPY --from=repo_root .node-version ./.node-version
COPY --from=repo_root server/shared ./server/shared

ARG VITE_CONVEX_URL
ENV VITE_CONVEX_URL=$VITE_CONVEX_URL

ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

RUN bun run --filter frontend build

FROM nginx:alpine AS frontend-runtime

COPY ./nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
