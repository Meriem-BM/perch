# Perch

![Perch: set your trade, stop watching the chart](apps/landing/public/assets/perch-welcome.png)

Chat agent for a Uniswap v3 pool on Sepolia: swaps, limit orders made from range orders, stop-losses and LP positions. People reach it through chat channels: Telegram today, built so email or WhatsApp can be added as adapters. Spec: [docs/SPEC.md](docs/SPEC.md).

**Market sense:** a venue's price is only meaningful next to a reference. Perch compares the pool with Chainlink's LINK/USD feed (read on chain) and spots mispricing: today the Sepolia pool trades LINK at about twice Chainlink's price, so Perch says selling here is a great deal and warns before you overpay to buy. It also checks a target against the last 24 hours (reached or not, how many times it was crossed), finds the largest trade the thin pool takes within a price-impact limit (by binary search over Uniswap's quoter), and values your LINK both ways. Asked "what's the smart move?", it lays out swap now, a limit order or an LP range with real numbers and recommends one. Every swap and order card comes with one line, written by code, on how its price compares with Chainlink.

**It speaks first:** "tell me when LINK reaches 17" sets a price alert. It trades nothing; when the price gets there, the watcher sends the alert and the agent follows up with what you could do now.

Code computes every number; the model only explains, and every number it says is checked against tool results.

**Status:** live on Sepolia: the test pool, perch.eth with its own resolver, and the bot [@perchai](https://t.me/perchai). The ENS handoff between workers is built and tested on a Sepolia fork against the real ENSv2 contracts. Perch never stores private keys.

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

The model (OpenAI by default, any OpenAI-compatible endpoint via `MODEL_BASE_URL`) only proposes: it passes the user's own words to tools, code computes every number, and only a button tap places an order. Persona: `packages/agent/src/prompt/persona.md`.

- **Mini app** (`apps/miniapp`): a read-only Telegram dashboard with the open position on a price chart, the wallet and history, and the market. Approvals stay in chat.
- **Landing page** (`apps/landing`): an Astro site built to static HTML with no JavaScript (`pnpm landing:build`, or `pnpm landing:dev` while editing), served by the worker at `/`. `apps/landing/public/assets/perch-avatar.png` is the bot's profile image (BotFather `/setuserpic`) and `perch-welcome.png` its 640×360 welcome picture (BotFather's description picture, also the landing page's link preview).
- **LP positions** (a second order strategy, `liquidity`): provide both tokens across a range around the price, earn the pool fee, get told when the price leaves or re-enters the range, see fees earned so far, close any time.
- **Market and history** (`packages/services/src/insights.ts`): the agent reads the pool's recent trades and depth, and the user's past results (fees, average price, against the price when planned).
- **Follow-ups** (`packages/agent/src/turn/follow-up.ts`): when an order fills, reverses or closes, or a stop-loss runs, the agent follows the notice with what it means for you and a next step, using read-only tools.
- **Swaps and stop-losses** (`packages/services/src/swaps`): market swaps priced by Uniswap's QuoterV2, and stop-losses the user approves once and Perch runs by itself when the price reaches the trigger, never below the minimum on the card.
- **Bounded loop** (`packages/core/src/runtime`): turns, tool calls and a wall-clock deadline; it never throws, it stops with a reason and a trace.
- **Cost cascade** (`packages/core/src/model/router.ts`): with `MODEL_FAST_ID` set, a cheaper model takes each turn first and the strong model (`MODEL_ID`) continues the same transcript only on an objective failure (error, exhausted budget, no reply, unbacked numbers). Safety never depends on the model: tools refuse numbers the user didn't say, and only a button tap places an order. `pnpm eval` reports tokens per model and how often turns escalated; `pnpm agent:runs` does the same for real traffic, with prompt-cache hits.
- **Processors** (`packages/agent/src/processors`): input checks before the model (length, pasted keys or seed phrases are refused and never stored) and output checks before sending (grounding with one repair, no unknown key-shaped values).
- **Resilient model calls** (`packages/core/src/model`): retries with backoff and jitter on rate limits, 5xx and network errors (honouring `Retry-After`), then an optional fallback model (`MODEL_FALLBACK_ID`).
- **Grounding and self-repair** (`packages/agent/src/turn`): every number in a reply must come from a tool result or the user. If one does not, the model gets one short repair run; if it is still unbacked, a fixed reply is sent instead.
- **Telemetry** (`agent_runs` table): one row per turn with model, prompt version, outcome, tool calls, tokens, latency and the trace. No message text.
- **Evals** (`evals/`): scenarios run through the real turn (prompt, tools, grounding, repair) against an in-memory Perch: orders, missing details, refusals, grounding, scope and prompt injection. `pnpm eval --only price --repeat 3`; reports go to `.state/evals/`.

Perch never holds a private key. User and faucet wallets live in Turnkey; Postgres stores only Turnkey wallet IDs and addresses, plus signed transaction bytes (public) so a crash can be reconciled from chain state.

## Test pool

USDC/LINK 0.05% on Sepolia (token0 = USDC, token1 = LINK). Verified addresses: `integrations/uniswap/src/constants.ts`. The raw range-order flow (create pool, mint a one-sided position, swap through it, close and collect) is covered on a local fork by `pnpm test:fork`.

## Rules

- Sepolia only, testnet custodial wallets only. Never print, log, or commit keys (`.env` is gitignored).
- The model proposes, code decides. Only the executor signs as the agent wallet.
