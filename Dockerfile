# Stage 1: Build React + Vite frontend
FROM node:22-alpine AS web-builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json postcss.config.js ./
COPY public ./public
COPY src ./src
ARG PUBLIC_HOST
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
RUN npm run build:web && if [ -n "$PUBLIC_HOST" ]; then \
    echo "$PUBLIC_HOST" | grep -Eq '^[A-Za-z0-9.-]+$' && \
    sed -i "s/kgnuts-web.onrender.com/$PUBLIC_HOST/g" dist/client/robots.txt dist/client/sitemap.xml; \
    fi

# Stage 2: Build memory-safe Rust/Axum backend
FROM rust:slim-bookworm AS rust-builder
WORKDIR /app/backend
RUN apt-get update && apt-get install -y pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*
COPY backend/Cargo.toml backend/Cargo.lock ./
RUN mkdir -p src && echo "fn main() {}" > src/main.rs && cargo build --locked --release && rm -rf src
COPY backend/src ./src
RUN touch src/main.rs && cargo build --locked --release

# Stage 3: Minimal production runtime serving both React SPA and Rust API
FROM debian:bookworm-slim AS runner
WORKDIR /app
RUN apt-get update && apt-get install -y ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
COPY --from=rust-builder /app/backend/target/release/kgnuts-backend /usr/local/bin/kgnuts-backend
COPY --from=web-builder /app/dist/client ./dist/client

RUN mkdir -p /app/private_storage && chown 10001:10001 /app/private_storage && chmod 700 /app/private_storage
USER 10001:10001
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["kgnuts-backend"]
