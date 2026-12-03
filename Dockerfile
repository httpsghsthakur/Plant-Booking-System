# Stage 1: Build React + Vite frontend
FROM node:22-alpine AS web-builder
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install --no-audit --no-fund; fi
COPY index.html vite.config.ts tsconfig.json postcss.config.js ./
COPY public ./public
COPY src ./src
RUN npm run build:web

# Stage 2: Build memory-safe Rust/Axum backend
FROM rust:1.83-slim-bookworm AS rust-builder
WORKDIR /app/backend
RUN apt-get update && apt-get install -y pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*
COPY backend/Cargo.toml ./
RUN mkdir -p src && echo "fn main() {}" > src/main.rs && cargo build --release && rm -rf src
COPY backend/src ./src
RUN touch src/main.rs && cargo build --release

# Stage 3: Minimal production runtime serving both React SPA and Rust API
FROM debian:bookworm-slim AS runner
WORKDIR /app
RUN apt-get update && apt-get install -y ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
COPY --from=rust-builder /app/backend/target/release/kgnuts-backend /usr/local/bin/kgnuts-backend
COPY --from=web-builder /app/dist/client ./dist/client

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["kgnuts-backend"]
