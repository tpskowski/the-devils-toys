# Only approved build inputs are included by .dockerignore.
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS js
FROM rust:1.100-trixie@sha256:d8efef4176c256ac3b3a94cb964ce570e37906df5a818b4e8a0993a886b5932f AS builder
# The compiler and package managers are only used here. Mount the Node
# distribution and the restricted context for a single layer so builders
# without copy-on-write do not clone a full Rust toolchain at each step.
ARG npm_config_loglevel=notice
ARG DEVILS_TOYS_BUILD_COMMIT
RUN --mount=type=bind,from=js,source=/usr/local,target=/opt/node \
    --mount=type=bind,target=/source \
    --mount=type=secret,id=build-ca \
    set -eu; \
    export PATH="/opt/node/bin:$PATH" CARGO_BUILD_JOBS=4; \
    if [ -s /run/secrets/build-ca ]; then \
      export SSL_CERT_FILE=/run/secrets/build-ca CARGO_HTTP_CAINFO=/run/secrets/build-ca NODE_EXTRA_CA_CERTS=/run/secrets/build-ca; \
    fi; \
    mkdir -p /app; \
    cp -R /source/. /app; \
    cd /app; \
    npm ci --no-audit --no-fund --fetch-retries=1; \
    test ! -d node_modules/zod; test ! -d node_modules/zod-to-json-schema; \
    rustup target add wasm32-unknown-unknown; \
    cargo install --locked wasm-bindgen-cli --version "$(node -e 'process.stdout.write(require("fs").readFileSync("Cargo.lock","utf8").match(/name = "wasm-bindgen"\s+version = "([^"]+)"/)[1])')"; \
    npm run rust:contracts; \
    npm run rust:package -- --stage-only; \
    mv /app/target/runtime /runtime; \
    cd /; \
    rm -rf /app "$CARGO_HOME/registry" /root/.npm

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
WORKDIR /app
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=builder /runtime/ ./
# Keep the bundled license readable even when staging inherited a private umask.
RUN chmod 0755 /app/rust && install -d -m 0700 -o 10001 -g 10001 /data
ENV HOST=0.0.0.0 \
    PORT=4000 \
    DEVILS_TABLES_PORT=4100 \
    DEVILS_TOYS_DATA_DIR=/data \
    SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
USER 10001:10001
VOLUME ["/data"]
EXPOSE 4000 4100
ENTRYPOINT ["/app/devils-toys"]
CMD ["serve"]
