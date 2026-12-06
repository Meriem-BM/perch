#!/usr/bin/env bash
# Integration tests: Postgres from docker compose + a throwaway local anvil chain (not a fork).
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm -s landing:build >/dev/null # the worker serves the built landing page
docker compose up -d postgres >/dev/null
for _ in $(seq 1 30); do docker compose exec -T postgres pg_isready -U perch >/dev/null 2>&1 && break; sleep 1; done
anvil --port 8546 --block-time 1 --silent & ANVIL=$!
trap 'kill $ANVIL' EXIT
for _ in $(seq 1 30); do cast chain-id --rpc-url http://127.0.0.1:8546 >/dev/null 2>&1 && break; sleep 1; done
ANVIL_URL=http://127.0.0.1:8546 node --env-file-if-exists=.env --test --test-reporter=spec --test-concurrency=1 "tests/integration/**/*.test.ts"
