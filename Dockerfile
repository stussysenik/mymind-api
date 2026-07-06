# mymind-api — Bun runtime image. Bun runs the TypeScript entrypoint natively,
# so there is no build/transpile step. Deployed on the Hetzner/Coolify byoa box
# alongside a private SurrealDB (see compose.yaml).
#
# glibc base (NOT -alpine): onnxruntime-node (via fastembed) ships a glibc-linked
# native binary that needs ld-linux-x86-64.so.2; musl/alpine fails ERR_DLOPEN_FAILED.
FROM oven/bun:1.3

WORKDIR /app

# Install deps against the lockfile first for layer caching.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY . .

ENV PORT=3000
EXPOSE 3000

CMD ["bun", "run", "src/index.ts"]
