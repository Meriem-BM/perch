# Perch

Chat agent for a Uniswap v3 pool on Sepolia: swaps, limit orders made from range orders, stop-losses and LP positions. People reach it through chat channels: Telegram today, built so email or WhatsApp can be added as adapters. Spec: [docs/SPEC.md](docs/SPEC.md).

**Market sense:** a venue's price is only meaningful next to a reference. Perch compares the pool with Chainlink's LINK/USD feed (read on chain) and spots mispricing: today the Sepolia pool trades LINK at about twice Chainlink's price, so Perch says selling here is a great deal and warns before you overpay to buy. It also checks a target against the last 24 hours (reached or not, how many times it was crossed), finds the largest trade the thin pool takes within a price-impact limit (by binary search over Uniswap's quoter), and values your LINK both ways. Asked "what's the smart move?", it lays out swap now, a limit order or an LP range with real numbers and recommends one. Every swap and order card comes with one line, written by code, on how its price compares with Chainlink.

**It speaks first:** "tell me when LINK reaches 17" sets a price alert. It trades nothing; when the price gets there, the watcher sends the alert and the agent follows up with what you could do now.

Code computes every number; the model only explains, and every number it says is checked against tool results.

<table>
  <tr>
    <td width="50%"><img src="docs/images/smart-move.jpg" alt="Asked for the smart move, Perch compares the pool with Chainlink and recommends selling now"></td>
    <td width="50%"><img src="docs/images/price-alert.jpg" alt="A price alert fires on the lock screen, followed by Perch's explanation"></td>
  </tr>
  <tr>
    <td>"What's the smart move?" Perch reads Chainlink's LINK/USD on chain: the pool pays 114% more, so selling now wins.</td>
    <td>A price alert fires when LINK reaches 16.4, then the agent follows up against Chainlink.</td>
  </tr>
  <tr>
    <td><img src="docs/images/order-filling.jpg" alt="A limit order starts filling at 07:33 after an outside trader bought LINK"></td>
    <td><img src="docs/images/ens-handoff.jpg" alt="perch.eth's agent-endpoint record names the backup worker after the handoff"></td>
  </tr>
  <tr>
    <td>An outside trade moved the pool price into the order's range. The limit order filled 20%, and Perch sent a notice with the fill and the current price.</td>
    <td>After the primary was stopped, perch.eth's <code>agent-endpoint[a2a]</code> record names the backup.</td>
  </tr>
</table>

**Status:** live on Sepolia: the test pool, perch.eth with its own resolver, and the bot [@perchai](https://t.me/perchai). Perch never stores private keys.

**Failover, live on Sepolia (Dec 6):** the primary worker was stopped with Ctrl+C. After 73 seconds of silence the backup took the lease and moved perch.eth to itself, and when asked in the same chat, closed the open order back to the user's wallet. The first automatic run revoked the primary but its grant ran out of gas: the gas was estimated on an RPC node that had not seen the revoke yet. It finished after a fix that retries such steps under a new action ID (now in `handoff.ts` and the sender).

| Step                                               | Transaction                                                                                                                                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Revoke the primary's endpoint right                | [0x1a72…db0c](https://sepolia.etherscan.io/tx/0x1a7288494d5214bd7f58300944d30389b5fd98e3cd0ad85d646a9904bb24db0c)                                                                                                                    |
| Grant the backup (reverted, out of gas)            | [0x9d66…8d05](https://sepolia.etherscan.io/tx/0x9d6632480c46de6270160e6dfdb070f0e3c1a73858666d2e1529b875244b8d05)                                                                                                                    |
| Grant the backup (retry)                           | [0x862b…e24f](https://sepolia.etherscan.io/tx/0x862b6a03370d9984b5525454f677704b21500bb949c73a8b14f6cabd695de24f)                                                                                                                    |
| Backup publishes its URL in perch.eth              | [0x84cb…206f](https://sepolia.etherscan.io/tx/0x84cb3e3fdb408bb52badc6b7775201120a3113fed50a9ae9701e82f63cf9206f)                                                                                                                    |
| Order #1's close permission moves to the backup    | [0xa72b…bd06](https://sepolia.etherscan.io/tx/0xa72bbfed52c2a84261367b8298961e4f8077a32e1df599d1837516769ec9bd06)                                                                                                                    |
| Backup closes order #1 (remove liquidity, collect) | [0xb410…2912](https://sepolia.etherscan.io/tx/0xb4106c93a36ca9e50c0305a79909684254f99929ea1fdda20d30452847a32912), [0x7b13…1881](https://sepolia.etherscan.io/tx/0x7b1309d3df160dbe619ed3f19aedd88434f87e5ebaf2dfc5784ae60e0c6b1881) |

## Setup

Node 24, pnpm 11, Docker, Foundry (for fork and integration tests).

```sh
pnpm install --frozen-lockfile
cp .env.example .env          # then fill in Turnkey (docs/turnkey-setup.md) and the bot token
pnpm db:up && pnpm db:migrate # Postgres in Docker on 127.0.0.1:54329
pnpm turnkey:check            # refuses a root API key; --policy-test proves the policies deny
pnpm pool:create --price 15   # dry run; --send creates the USDC/LINK test pool from the operator (faucet) wallet
pnpm pool:seed --link 1 --usdc 15 --low 12 --high 18   # dry run; --send adds liquidity around the price (full range without --low/--high)
pnpm ens:setup                # checks perch.eth and simulates the owner's 2 txs; --serve opens a MetaMask signing page
pnpm worker                   # one per worker (WORKER_NAME/ADDRESS/URL): agent, executor, watcher behind HTTPS
pnpm gateway                  # runs each configured chat channel; forwards events to the worker named in perch.eth's ENS record
pnpm miniapp:build            # optional dashboard: built into apps/miniapp/dist, served by the worker at /app/ when MINIAPP_URL is set
pnpm landing:build            # landing page: built into apps/landing/dist, served by the worker at /
pnpm handoff primary          # dry run; --send makes the primary worker current (lease, ENS endpoint, position operators), then verifies on chain
FAILOVER=true pnpm worker     # a standby (e.g. backup) that takes over by itself when the current worker goes silent
```

Checks:

```sh
pnpm check              # typecheck + eslint + prettier --check
pnpm test               # offline unit tests (math, planner, agent loop, retries, repair, eval harness)
pnpm test:integration   # Postgres + local anvil: wallet races, crash-safe sending, outbox, agent stores
pnpm test:fork          # Sepolia fork: chat -> card -> Approve -> mint; /testprice -> watcher -> auto-close,
                        # reversal, restart mid-close, expiry, Close tap (scripted model, anvil test keys);
                        # ENS: owner setup on the real ENSv2 contracts, handoff primary -> backup mid-order,
                        # primary refused, automatic failover when primary goes silent
pnpm eval               # agent eval suite against the configured model (see below)
pnpm agent:runs         # recent agent runs: outcome, tools, tokens, latency
```

Commits are checked by Husky: `pre-commit` runs lint-staged (ESLint + Prettier on staged files), the typecheck and unit tests; `commit-msg` enforces Conventional Commits with scopes named after the workspace packages (`commitlint.config.js`), e.g. `feat(orders): extend expiry on keep`.

Code layout and dependency rules: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## The agent

The model only proposes. It passes your own words to tools, code computes every number, and only an Approve tap places an order. Any OpenAI-compatible model works (`MODEL_ID`, `MODEL_BASE_URL`). Persona: `packages/agent/src/prompt/persona.md`.

**It can't make numbers up**

- Every number in a reply must come from a tool result or your message. If one doesn't, the model gets one repair try; then a fixed reply is sent instead.
- Tools refuse amounts and prices you didn't say. Pasted keys or seed phrases are refused and never stored.
- Each turn has limits on model calls, tool calls and time, and stops with a reason instead of failing.

**It stays cheap and up**

- A fast model answers first (`MODEL_FAST_ID`); the strong one (`MODEL_ID`) takes over only when the fast one fails. Rate limits and outages are retried, with an optional fallback model.
- One `agent_runs` row per turn: model, tokens, latency and trace, never message text. `pnpm agent:runs` summarizes it.

**It's tested like code**

- `pnpm eval` runs scenarios through the real turn against an in-memory Perch: orders, refusals, grounding, sizing, alerts and prompt injection. Reports go to `.state/evals/`.

Also here: a read-only dashboard inside Telegram (`apps/miniapp`), the landing page (`apps/landing`, with the bot's avatar and welcome picture for BotFather in `public/assets`), and follow-ups after every notice (`packages/agent/src/turn/follow-up.ts`).

Perch never holds a private key. Wallets live in Turnkey; Postgres keeps only wallet IDs, addresses and signed transaction bytes, so a crash can be reconciled from chain state.

## Test pool

USDC/LINK 0.05% on Sepolia (token0 = USDC, token1 = LINK). Verified addresses: `integrations/uniswap/src/constants.ts`. The raw range-order flow (create pool, mint a one-sided position, swap through it, close and collect) is covered on a local fork by `pnpm test:fork`.

## Rules

- Sepolia only, testnet custodial wallets only. Never print, log, or commit keys (`.env` is gitignored).
- The model proposes, code decides. Only the executor signs as the agent wallet.
