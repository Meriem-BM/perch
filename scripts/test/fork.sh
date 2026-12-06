#!/usr/bin/env bash
# End-to-end order flow against a local anvil fork of Sepolia + docker Postgres. Sends nothing to Sepolia.
# Runs every fork test, or only the files given: scripts/test/fork.sh tests/fork/ens-handoff.test.ts
set -euo pipefail
cd "$(dirname "$0")/../.."
# The fork is pinned to an old block, so the upstream must serve archive state. Tenderly's public
# gateway does without a key (publicnode keeps only recent blocks). Override with UPSTREAM_RPC.
UPSTREAM=${UPSTREAM_RPC:-https://sepolia.gateway.tenderly.co}
docker compose up -d postgres >/dev/null
for _ in $(seq 1 30); do docker compose exec -T postgres pg_isready -U perch >/dev/null 2>&1 && break; sleep 1; done
# A fixed block from before the live setup (test pool created at 12276735, perch.eth's own resolver
# deployed after it): the ENS test deploys that resolver itself. Override with FORK_BLOCK.
B=${FORK_BLOCK:-12276700}
anvil --fork-url "$UPSTREAM" --fork-block-number "$B" --port 8547 --silent & ANVIL=$!
trap 'kill $ANVIL' EXIT
for _ in $(seq 1 30); do cast chain-id --rpc-url http://127.0.0.1:8547 >/dev/null 2>&1 && break; sleep 1; done
FORK_URL=http://127.0.0.1:8547 node --env-file-if-exists=.env --test --test-reporter=spec --test-concurrency=1 "${@:-tests/fork/**/*.test.ts}"
