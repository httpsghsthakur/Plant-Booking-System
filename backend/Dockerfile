FROM rust:slim-bookworm AS builder
WORKDIR /app

RUN apt-get update && apt-get install -y pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src && echo "fn main() {}" > src/main.rs && cargo build --locked --release && rm -rf src

COPY src ./src
RUN touch src/main.rs && cargo build --locked --release

FROM debian:bookworm-slim AS runner
WORKDIR /app
RUN apt-get update && apt-get install -y ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/kgnuts-backend /usr/local/bin/kgnuts-backend

ENV PORT=3000
EXPOSE 3000
CMD ["kgnuts-backend"]
