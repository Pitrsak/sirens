#!/bin/sh
# Builds everything: the engine for the browser, the page, and the server.
set -e
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown -p sirens-engine --lib
cp target/wasm32-unknown-unknown/release/sirens_engine.wasm web/public/engine.wasm
cargo build --release
cd web
[ -d node_modules ] || npm ci
npm run build
