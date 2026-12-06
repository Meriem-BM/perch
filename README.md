# Perch

Chat agent for a Uniswap v3 pool on Sepolia: swaps, limit orders made from range orders, stop-losses and LP positions. People reach it through chat channels: Telegram today, built so email or WhatsApp can be added as adapters. Spec: [docs/SPEC.md](docs/SPEC.md).

**Market sense:** a venue's price is only meaningful next to a reference. Perch compares the pool with Chainlink's LINK/USD feed (read on chain) and spots mispricing: today the Sepolia pool trades LINK at about twice Chainlink's price, so Perch says selling here is a great deal and warns before you overpay to buy. It also checks a target against the last 24 hours (reached or not, how many times it was crossed), finds the largest trade the thin pool takes within a price-impact limit (by binary search over Uniswap's quoter), and values your LINK both ways. Asked "what's the smart move?", it lays out swap now, a limit order or an LP range with real numbers and recommends one. Every swap and order card comes with one line, written by code, on how its price compares with Chainlink.

**It speaks first:** "tell me when LINK reaches 17" sets a price alert. It trades nothing; when the price gets there, the watcher sends the alert and the agent follows up with what you could do now.

Code computes every number; the model only explains, and every number it says is checked against tool results.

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

## For judges

**Live demo:** chat with [@perchai](https://t.me/perchai) on Telegram (Sepolia, free test tokens from `/start`). Landing page: [perch-pied-psi.vercel.app](https://perch-pied-psi.vercel.app). The ENS name: [perch.eth on Sepolia](https://sepolia.app.ens.domains/perch.eth). Nothing in the demo is hard-coded: prices come from the pool and Chainlink, orders are real positions, and the gateway finds the worker through ENS on every message.

### Uniswap

Uniswap feedback: [FEEDBACK.md](FEEDBACK.md).

Contracts (Uniswap v3, Ethereum Sepolia; addresses in [`packages/contracts/src/markets.ts`](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/contracts/src/markets.ts#L39-L47)):

| Contract                     | Address                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| UniswapV3Factory             | [`0x0227…dAC1c`](https://sepolia.etherscan.io/address/0x0227628f3F023bb0B980b67D528571c95c6DaC1c)                                   |
| NonfungiblePositionManager   | [`0x1238…cDA52`](https://sepolia.etherscan.io/address/0x1238536071E1c677A632429e3655c799b22cDA52)                                   |
| QuoterV2                     | [`0xEd1f…f2FB3`](https://sepolia.etherscan.io/address/0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3)                                   |
| SwapRouter02                 | [`0x3bFA…Ae48E`](https://sepolia.etherscan.io/address/0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E)                                   |
| Perch's USDC/LINK 0.05% pool | [`0x237F…5203f`](https://sepolia.etherscan.io/address/0x237F043f3623B5a9F9Ea887eF04b4defdB15203f) (found through `Factory.getPool`) |

Where the integration lives:

| What                                                     | Code                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create the test pool                                     | [create.ts:34](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/scripts/pool/create.ts#L34) `createAndInitializePoolIfNecessary`                                                                                                                                                             |
| Read the pool (`getPool`, `slot0`)                       | [pool.ts:14-19](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/uniswap/src/pool.ts#L14-L19)                                                                                                                                                                                   |
| Quote every swap card                                    | [quote.ts:20-23](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/uniswap/src/quote.ts#L20-L23) QuoterV2 `quoteExactInputSingle`                                                                                                                                                |
| Size a trade within a price-impact limit (binary search) | [sizing.ts:11](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/swaps/sizing.ts#L11) `largestWithinImpact`                                                                                                                                                             |
| Market swaps and stop-losses                             | [execution.ts:130](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/swaps/execution.ts#L130) SwapRouter02 `exactInputSingle`                                                                                                                                           |
| Place a limit order: a one-sided range position          | [placement.ts:149-162](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/orders/placement.ts#L149-L162) approve, then `mint`                                                                                                                                            |
| Range math (ticks on the spacing, never a worse price)   | [`integrations/uniswap/src/math`](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/uniswap/src/math), [`planner.ts`](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/orders/planner.ts)                                  |
| Pool history and fills from `Swap` events                | [swaps.ts:23](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/uniswap/src/swaps.ts#L23), [fill.ts:10](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/orders/fill.ts#L10) `fillOf`                                      |
| Close a filled order                                     | [closing.ts:87](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/orders/closing.ts#L87) `decreaseLiquidity`, [closing.ts:121](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/orders/closing.ts#L121) `collect` |
| Hand a position to the backup worker                     | [handoff.ts:153](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/workers/handoff.ts#L153) position `approve`                                                                                                                                                          |

### ENS

**Why ENS:** perch.eth is the agent's identity, and the gateway uses it for discovery, not decoration. Its `agent-endpoint[a2a]` text record (ENSIP-26) names the worker currently serving Perch, and the gateway resolves it through the Universal Resolver on every incoming message. Changing the server behind the bot is therefore an on-chain act that anyone can verify: the outgoing worker's right to write the record is revoked, the new worker is granted it and publishes itself, and users keep the same chat and the same orders. `agent-context` describes what the agent does, for any client that finds the name. The bot's `/status` reads the same record to tell you which worker answered and whether perch.eth points to it.

perch.eth is registered in the ENSv2 registry on Sepolia with its own PermissionedResolver ([`0xf502…CAeEe`](https://sepolia.etherscan.io/address/0xf502C652810914F3402b1af04a554436d06CAeEe)) and resolves today: `agent-endpoint[a2a]` returns the live backup worker's URL. The live failover above is the proof.

| What                                                         | Code                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record keys (`agent-endpoint[a2a]`, `agent-context`)         | [constants.ts:4-5](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/ens/src/constants.ts#L4-L5)                                                                                                                                                                      |
| Resolve the worker, as any client does                       | [resolver.ts:76-81](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/ens/src/resolver.ts#L76-L81) `getEnsText` via the Universal Resolver                                                                                                                            |
| The gateway routes each message to that worker               | [forwarder.ts:17](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/apps/gateway/src/forwarder.ts#L17)                                                                                                                                                                             |
| Grant and revoke one record's write right, per worker        | [resolver.ts:13](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/ens/src/resolver.ts#L13) `grantSetterRoles`, [resolver.ts:30](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/ens/src/resolver.ts#L30) `revokeRoles` |
| Publish the endpoint                                         | [resolver.ts:47](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/ens/src/resolver.ts#L47) `setText`                                                                                                                                                                 |
| The handoff (revoke, grant, publish, move positions, verify) | [handoff.ts:62](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/workers/handoff.ts#L62) `handoff`                                                                                                                                                          |
| Automatic failover when the current worker goes silent       | [failover.ts:29](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/packages/services/src/workers/failover.ts#L29) `failoverTick`                                                                                                                                                   |
| Owner setup on the real ENSv2 contracts                      | [`integrations/ens/src/setup.ts`](https://github.com/Meriem-BM/perch/blob/5d746d0ba55cd2aa77d26ea3e8a83c5692980d9b/integrations/ens/src/setup.ts), `pnpm ens:setup`                                                                                                                                               |

#### Test the handoff yourself

Nothing below needs keys or sends a transaction.

**1. Check the name and the live worker (1 minute, no install).**

- Open [perch.eth in the ENS app](https://sepolia.app.ens.domains/perch.eth) and read the `agent-endpoint[a2a]` record. It holds the URL of the worker serving Perch right now.
- Open that URL with `/health` at the end. The worker says who it is and whether it holds the lease, for example `{"worker":"backup","current":true}`.
- Open `/.well-known/agent-card.json` on the same URL: the A2A agent card names the same URL.
- Send `/status` to [@perchai](https://t.me/perchai). The bot reads the same record and tells you which worker answered and whether perch.eth points to it.

Or run all of it, plus the on-chain permission check, in one command from a clone (Node 24 and pnpm, no `.env`):

```sh
pnpm install
pnpm ens:check
```

```text
ok    agent-endpoint[a2a] = https://worker-production-a7f34716.up.railway.app
ok    agent-context = "Perch: a Telegram agent that places Uniswap v3 limit orders (range orders) on Se..."
ok    the worker at that URL answers: backup (0xd576C4Bd8bb694D54748B5800e907747cbfC2602)
ok    it holds the lease and is serving orders: yes
ok    its agent card names the same URL: https://worker-production-a7f34716.up.railway.app
ok    on chain, backup may write agent-endpoint[a2a] on resolver 0xf502C652810914F3402b1af04a554436d06CAeEe: yes
```

**2. Read the live failover on Etherscan (2 minutes).** The [table at the top](#perch) is the Dec 6 failover, in order. What to look for:

- the revoke: the primary loses the `SET_TEXT` role on the `agent-endpoint[a2a]` record, so it can no longer point perch.eth anywhere;
- the grant: the backup gets that role, for that one record only;
- the publish: the backup itself (not an admin) writes its own URL with `setText`;
- the operator move: the order's position NFT gets the backup as its approved operator, which replaces the primary;
- the close: the backup removes the liquidity and collects to the user's wallet, not to itself.

**3. Run the whole handoff on your machine (5 minutes).** This runs the full flow on a local fork of Sepolia against the real ENSv2 contracts and the real Uniswap pool. It needs Docker and [Foundry](https://getfoundry.sh) (`anvil`), uses anvil's public test keys in place of Turnkey, and sends nothing to Sepolia.

```sh
pnpm test:handoff
```

```text
✔ owner setup: perch.eth gets its own PermissionedResolver (MetaMask txs, owner impersonated)
✔ first handoff makes the primary worker current: lease, grant, primary publishes its own URL; context set by admin
✔ an order placed while primary is current makes primary the position's operator
✔ handoff primary -> backup: ENS points to backup, primary's endpoint write and primary's close are refused on chain
✔ primary's process is fenced: it neither watches nor closes once the lease moved
✔ backup closes the order as operator, collecting to the user's wallet
✔ handing back to primary and re-running a handoff are idempotent
✔ failover: backup leaves a live primary alone, and a silent one that still answers /health
✔ failover: primary silent and not answering; backup takes over by itself and closes its order
```

The test: [`tests/fork/ens-handoff.test.ts`](tests/fork/ens-handoff.test.ts). The check: [`scripts/ens/check.ts`](scripts/ens/check.ts).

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
