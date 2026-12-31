# syntax=docker/dockerfile:1.7
FROM golang:1.26-bookworm AS stream-build
WORKDIR /build
COPY --from=repo_root tools/stream/go.mod tools/stream/go.sum ./
RUN go mod download
COPY --from=repo_root tools/stream/ ./
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -ldflags="-s -w" -o /ig-stream .

FROM rust:1.98.1-bookworm AS chef
WORKDIR /build
RUN cargo install cargo-chef --version 0.1.78 --locked
COPY --from=oven/bun:1.4.4-debian /usr/local/bin/bun /usr/local/bin/bun
COPY --from=repo_root .github/scripts/normalize-chef-recipe.ts /normalize-chef-recipe.ts

FROM chef AS rust-planner
COPY --from=repo_root Cargo.toml Cargo.lock ./
COPY --from=repo_root tools ./tools
RUN cargo chef prepare --recipe-path recipe.json \
  && bun /normalize-chef-recipe.ts recipe.json

FROM chef AS rust-build
COPY --from=rust-planner /build/recipe.json recipe.json
RUN cargo chef cook --release --locked --package ig-runtime --recipe-path recipe.json
COPY --from=repo_root Cargo.toml Cargo.lock ./
COPY --from=repo_root tools/spoofer/Cargo.toml ./tools/spoofer/Cargo.toml
COPY --from=repo_root tools/runtime ./tools/runtime
COPY --from=repo_root tools/service-common ./tools/service-common
RUN cargo build --release --locked -p ig-runtime

FROM oven/bun:1.4.4-debian AS system-base

WORKDIR /app
ENV DEBIAN_FRONTEND=noninteractive

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
  --mount=type=cache,target=/var/lib/apt,sharing=locked \
  apt-get update \
  && apt-get install -y --no-install-recommends \
  ca-certificates \
  fluxbox \
  tigervnc-standalone-server \
  fontconfig \
  libx11-6 \
  libx11-xcb1 \
  libxcomposite1 \
  libxdamage1 \
  libxext6 \
  libxfixes3 \
  libxrandr2 \
  libxrender1 \
  libxtst6 \
  libxkbcommon0 \
  libgtk-3-0 \
  libasound2 \
  libpci3 \
  libnss3 \
  libnspr4 \
  libatk1.0-0 \
  libatk-bridge2.0-0 \
  libcups2 \
  libdrm2 \
  libgbm1 \
  libpango-1.0-0 \
  libcairo2 \
  libatspi2.0-0 \
  libxss1 \
  procps \
  tini \
  ffmpeg \
  libavcodec-extra \
  libva2 \
  libva-drm2 \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /root/.fluxbox && \
  echo "session.screen0.toolbar.visible: false" > /root/.fluxbox/init && \
  echo "[app] (name=.*)" > /root/.fluxbox/apps && \
  echo "  [Deco] {NONE}" >> /root/.fluxbox/apps && \
  echo "[end]" >> /root/.fluxbox/apps

COPY --from=repo_root server/fonts /usr/share/fonts/truetype/windows
RUN fc-cache -f /usr/share/fonts/truetype/windows

FROM system-base AS browser-deps
WORKDIR /app
COPY --from=repo_root package.json bun.lock ./
COPY --from=repo_root server/package.json ./server/package.json
COPY --from=repo_root frontend/package.json ./frontend/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --production --filter anti-server --ignore-scripts
RUN --mount=type=secret,id=cloak_key \
  --mount=type=cache,target=/root/.bun/install/cache \
  CLOAKBROWSER_LICENSE_KEY="$(cat /run/secrets/cloak_key)" \
  bunx --no-install cloakbrowser install

FROM browser-deps AS bun-build-deps
WORKDIR /app
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --ignore-scripts

FROM bun-build-deps AS app-build
COPY --from=repo_root server ./server
RUN bun run --filter anti-server build

FROM browser-deps AS server-runtime
COPY --from=stream-build /ig-stream /usr/local/bin/ig-stream
COPY --from=rust-build /build/target/release/ig-runtime /usr/local/bin/ig-runtime
COPY --chmod=755 scripts/seed-cloak-cache.sh /app/server/scripts/seed-cloak-cache.sh
COPY --from=app-build /app/server/dist /app/server/dist
COPY --from=app-build /app/server/package.json /app/server/package.json
WORKDIR /app/server
ENV NODE_ENV=production

EXPOSE 3001
EXPOSE 3003

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["ig-runtime", "supervise"]
