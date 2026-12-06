# Architecture

Perch is two processes (a chat **gateway** and one or more **workers**) over one Postgres database and Sepolia. The repository is a pnpm workspace in the style of Mastra: `db/` and every folder under `apps/`, `packages/`, `channels/` and `integrations/` is a package with its own `package.json` and `src/`, named `@perch/<name>`. Packages import each other by name (`@perch/services/orders`), point their `exports` straight at TypeScript source (Node strips types; no build step), and declare every package and library they use.

## Layout

```
db/              @perch/db               Kysely client (pg), typed schema, migrations runner; migrations/ holds the SQL, scripts/migrate.ts applies it
apps/
  gateway/       @perch/gateway          chat ingress, forwarding to the current worker, outbox delivery
  worker/        @perch/worker           Fastify server (landing page, agent card, health, signed events, mini app API), bot (commands, buttons, cards), background jobs
  miniapp/       @perch/miniapp          Telegram mini app (Vite, React, Lucide, web3icons, lightweight-charts): read-only dashboard
  landing/       @perch/landing          the public landing page (Astro, built to static HTML in dist/) and the brand mark, served by the worker at /
packages/
  core/          @perch/core             generic agent runtime: model adapters (retry, fallback), model router, processors, tools, loop, grounding
  agent/         @perch/agent            Perch's agent: prompt, tools, turn, processors, AgentServices, memory, telemetry
  services/      @perch/services         ./orders (planner, strategies, placement, closing, watcher), ./swaps (market swaps, stop-losses, stop watcher), ./plans (approval window, plan-bound buttons, shared by orders and swaps), ./follow-ups (events for the agent), ./insights (market summary, order and swap history), ./wallets, ./workers (lease, handoff), ./price-mover
  channels/      @perch/channels         channel-neutral core: messages and buttons, identities, linking, outbox, event validation
  chain/         @perch/chain            viem client, crash-safe sendOnce, simulation, explorer links
  config/        @perch/config           environment parsing, one file per concern
  contracts/     @perch/contracts        on-chain data: chains, market addresses, ENS addresses, ABIs
  common/        @perch/common           cross-cutting constants, errors, types, utils, job runner, process bootstrap
channels/
  telegram/      @perch/channel-telegram the Telegram adapter: Bot API client, parsing, ingress, delivery, formatting
integrations/
  ens/           @perch/ens              ENSv2 setup, registry, resolver records, roles
  uniswap/       @perch/uniswap          tokens and pool for the active market, exact tick and liquidity math, pool/position reads, Swap event logs, QuoterV2 quotes
  turnkey/       @perch/turnkey          key custody: wallet creation, signers, the WalletProvider contract
scripts/         operator CLIs grouped by area (pool, ens, turnkey, agent, test)
evals/           agent eval harness and scenarios
tests/           unit/ (offline), integration/ (Postgres + anvil), fork/ (Sepolia fork), helpers/
```

`db/src/schema.ts` mirrors `db/migrations`; update both together.

## Dependency rules

Each package lists the `@perch` packages it may use in its `package.json`. ESLint (`eslint.config.js`) reads those files and rejects any other `@perch` import, and any relative import into another package. The resulting order, bottom to top:

`common` → `contracts` → `config` → `db` → `chain` → `uniswap`, `turnkey`, `ens` → `channels` → `channel-telegram`, `services` → `core` → `agent` → `worker`, `gateway`

`@perch/core` depends only on `common` and `config`, so the agent runtime stays generic. Inside `@perch/agent`, tools may not import `chain`, `db` or `channels`: they reach those through `AgentServices`.

## Channels

Telegram is one channel. Nothing outside `channels/telegram` and the gateway's Telegram ingress knows Telegram exists.

- **Identity.** A person is a Perch user (`users.id`). Each channel account is a row in `user_identities` (`channel`, `external_id`) pointing at that user, with the address to reach it (`reply_address`). The first message from an unknown account creates the user (`packages/channels/src/identity.ts`). Telegram users from before migration 0005 kept their IDs; new users get IDs from 2^52 up.
- **Inbound.** A channel's ingress turns its updates into an `InboundEvent` (`message` or `button`, plus channel, address, external user ID). The gateway signs it and forwards it to the current worker; the worker validates it (`packages/channels/src/events.ts`), identifies the user and hands a `UserMessage` or `ButtonPress` to the bot.
- **Outbound.** Messages are `{ text, buttons? }`, a button being `{ label, data }` (comes back as a press) or `{ label, app }` (opens a page of the app view: Telegram's mini app; dropped by channels without one). Replies go to the conversation they answer (`queueReply`); notices such as fills and receipts go to the identity the user was last seen on (`notifyUser`). Gateways deliver the outbox through each `Channel` they run, and leave messages for channels they do not run.
- **Formatting.** Outbound text may use `**bold**`, `_italic_`, `` `code` ``, `[label](https://url)`, and quote lines (`> `, or `>> ` for a quote that starts collapsed). Message code builds it with `md` (`title`, `field`, `details`, `footer`, ...) rather than by hand. Telegram renders it as HTML (everything else escaped, `>>` as an expandable blockquote); a channel without formatting uses `toPlainText`. Cards follow one layout: an icon and bold title, a few `**Label:** value` lines, one plain sentence on the risk, secondary facts collapsed, a small footer.
- **Linking.** `/link` on one account gives a one-time code (10 minutes, stored hashed in `link_codes`); `/link CODE` from another account moves that account to the same user. Refused when the second account already has a wallet or orders, so nothing is orphaned.
- **Limits.** Button payloads stay under the strictest channel's limit (`MAX_BUTTON_DATA`, Telegram's 64 bytes).

### Adding a channel (e.g. email or WhatsApp)

1. Add its ID to `CHANNEL_IDS` (`packages/channels/src/constants.ts`).
2. Write the adapter in a new package in `channels/<name>/`: a `Channel` (`send(address, message)`, rendering buttons its own way: WhatsApp interactive buttons, email links) and an ingress that produces `InboundEvent`s (polling or a webhook).
3. Add its credentials to `packages/config/src/channels.ts`, and start its ingress and register its `Channel` in `apps/gateway/src/main.ts`.
4. Test it like the telegram block in `tests/unit/channels.test.ts`: parsing, ingress events (they must pass `parseInboundEvent`), delivery.

Nothing in `bot`, `agent`, `orders` or the worker changes.

## The agent turn

`agentTurn` (`packages/agent/src/turn/turn.ts`) handles one user message:

1. **Input processors** (`packages/agent/src/processors/input.ts`): normalize whitespace, length limit, and a secret guard that refuses a pasted private key or recovery phrase. A rejected message is never stored or shown to a model.
2. Load recent conversation and facts (current order).
3. **Fast model first** (`models.fast`, `MODEL_FAST_ID`; without it the strong model, `MODEL_ID`): `runAgent` (`packages/core/src/runtime/loop.ts`) runs model, tools, model, bounded by turns, tool calls and a deadline. Tool arguments are validated by the same zod schema that is advertised to the model. Tool failures become structured results, never exceptions.
4. **Escalation**: if the fast run failed objectively (model error, timeout, turn or tool-call budget spent, no reply), the strong model continues the same transcript with the budget left (`turn/repair.ts`, `escalationPlan`). An unfinished tool round is trimmed first (`settledMessages`). The work already done is not redone, so an escalation costs only the strong model's extra calls.
5. **Output processors** (`packages/agent/src/processors/output.ts`), in order: a secret-leak guard (an unknown 64-hex value replaces the reply); a card check (a reply that says "tap Approve" when no card was sent this turn asks for a repair that calls the plan and approval tools); grounding (every number must appear in a tool result, the user's words or the facts). A repair runs once, always on the strong model; if it still fails, a fixed reply is sent.
6. Choose the reply. A plan tool offers its card as soon as it saves the plan; if the model forgets to request approval, code sends the offered card itself (outcome `card_by_code`). A card is the whole answer in chat; the model's line about it only goes into the history.
7. Save the reply to memory, log one summary line, and record the turn (every model call with its role, tool call and processor verdict) in `agent_runs`.

Processors are generic (`packages/core/src/processors.ts`): an input processor continues (possibly rewriting) or rejects; an output processor passes, asks for a repair, or replaces. Adding a check is one object in Perch's processor list.

The model never approves, places or closes anything. Those happen only on a button press, handled by code in `apps/worker/src/bot/buttons.ts` and checked against the order's owner and plan hash.

## Mini app

A read-only dashboard inside Telegram (`apps/miniapp`), opened from the bot's menu button or the "Open dashboard" buttons on cards and notices. Three tabs: **Now** (the open order or LP position against the price, the stop-loss, and the last day's price chart with their range and trigger lines), **Wallet** (balances and history with results against the plan), **Market** (price chart from the window's opening price, low and high, volume, depth at six trade sizes, latest trades). It uses Uniswap's palette in light or dark, following the user's Telegram theme, and paints Telegram's header and bottom bar to match.

- **Nothing signs here.** Every approval, close and revoke stays a button in chat; the app only reads.
- **Auth.** Telegram signs the launch data with the bot token; the worker checks it (`@tma.js/init-data-node`, at most a day old), maps the Telegram account to an existing Perch user, and answers only with that user's data (`apps/worker/src/miniapp`).
- **One origin.** The worker serves the build under `/app/` and the API under `/api/miniapp/`; the contract both sides share is `apps/worker/src/miniapp/contract.ts`. Amounts are strings computed server-side with exact math.
- **Config.** Off unless `MINIAPP_URL` (https) is set. The gateway puts it on buttons and the menu button; channels and the worker without it behave as before.

## LP positions

An LP position is a second order strategy, `liquidity` (`packages/services/src/orders/strategies.ts`), so it shares the order table, the approval card, placement, the watcher, lease fencing, closing and the receipt with range orders. Only what differs is per strategy:

- **Plan** (`planLiquidity`, tool `plan_liquidity`): the user gives one token's amount and a low and high price; code widens the range outward to the tick spacing, refuses a range that does not contain the price (that would be a limit order), and computes the other token's amount for the same liquidity with exact tick math (`paired_amount_raw`).
- **Place**: approves both tokens (one action ID each) and mints with both amounts, each at least 97% (the ratio follows the price at mint time).
- **Watch**: never complete, so never closed automatically. One notice when the price leaves the range and one when it returns (both become follow-ups); at the time limit it asks.
- **Status**: in range or not, what it holds now, and fees earned so far from a simulated `collect` from the owner (an `eth_call`; nothing sent).
- **Close**: the shared close (decrease, collect to the owner) and receipt; no average price, since it is not a sale.

It counts as the user's one active order (a stop-loss can sit beside it).

## Market and history tools

Two read-only tools give the agent something to reason with (`@perch/services/insights`, exact integer math):

- `get_market` reads the pool's Swap events over a window (at most 24 hours: the public Sepolia RPC keeps logs for about two days) for the low, the high, the trade count, the volume, and the change from the price when the window opened (`slot0` at the window's first block, else just before its first trade). It also asks QuoterV2 how far selling 1 LINK or 15 USDC would move the price.
- `get_history` reads the user's orders and swaps from Postgres. For each settled order: what came back, the fees earned, the average price, and how it did against the price when it was planned, from the seller's side (`vsPlanBps`). Fees are totalled over the orders listed.

## Follow-ups

When something happens without the user asking (an order fills, the price reverses, a receipt, a stop-loss runs or fails, an order nears expiry), the watcher sends the fixed notice and, in the same transaction, queues it in `follow_ups`. Each tick the current worker claims pending notes and runs a follow-up turn in that user's queue, so it never lands in the middle of their own message.

A follow-up turn (`packages/agent/src/turn/follow-up.ts`) shares the cascade, grounding and run record with a user turn (`turn/session.ts`). The difference: the event reaches the model as a message marked as Perch's, the model gets only read tools (wallet, pool, market, history, order status), and a reply that fails grounding is dropped instead of replaced, because the notice already said what happened. It can explain and suggest the next step; anything that moves funds still starts with the user's own message and a card. Notes older than 10 minutes are dropped unanswered, and a crash between claim and reply loses only the follow-up.

## Swaps and stop-losses

`@perch/services/swaps` keeps them apart from range orders (table `swaps`, migration 0009), so a stop-loss can sit beside an open limit order.

- **Market swap.** `plan_swap` prices it with Uniswap's QuoterV2 (a simulated swap, nothing sent), refuses more than 10% price impact, and fixes the minimum out (quote minus slippage, default 1%). Approve runs `exactInputSingle` with that minimum, once.
- **Stop-loss.** `plan_stop_loss` fixes the amount, the trigger and the minimum out from the trigger price (default slippage 3%). Approve is a mandate: Perch approves the router for that amount and arms the stop. The worker's job checks the pool each tick; once the price reaches the trigger (exact square-root price comparison) it moves the stop `armed -> executing` with a conditional update and swaps from the user's wallet without asking again. A Revoke that lands first wins.
- **Bounds.** The swap can never return less than the minimum on the card: a price that gapped past it is refused in simulation, nothing is signed, the stop is off and the user is told. Every transaction has an action ID (sent at most once); only the lease holder runs swaps; Turnkey policy B limits user wallets to the router, the position manager and the two tokens.

## Extension points

- **Markets** (`packages/contracts/src/markets.ts`): chain, Uniswap addresses, pool fee and spacing, tokens and their balance slots, as data; `@perch/uniswap` derives from the active market. Honest limit: the order logic still names USDC and LINK, so a market with other tokens also needs that generalized.
- **Order strategies** (`packages/services/src/orders/strategies.ts`): a strategy judges an open order (fill, complete, what to do at expiry); planning stays with the agent tool for that kind of order. The watcher dispatches through `strategyFor(order)`; execution is shared. `orders.strategy` records it (migration 0007).
- **Jobs** (`packages/common/src/jobs.ts`): `{ name, intervalMs, run(signal) }`. The worker registers the watcher, the gateway the outbox delivery.

## ENS handoff

The gateway never knows a worker's address: for every update it resolves perch.eth's `agent-endpoint[a2a]` record (`@perch/ens`) and forwards the event there. Moving order management to another worker is `pnpm handoff <name>` (`packages/services/src/workers/handoff.ts`): move the lease, swap the endpoint rights (perch-admin), publish the new URL (the new worker's key), move each live position's operator (the owner's wallet), then verify on chain (`handoff-proof.ts`). Steps already true on chain are skipped, so it is safe to re-run. Product view and proof: [SPEC.md, section 7](SPEC.md#7-ens-handoff).

## Reliability patterns

- **Crash-safe sending** (`packages/chain/src/sender.ts`): every transaction has an action ID; signed bytes are stored before broadcast, and an unresolved one is reconciled from chain state, never re-signed.
- **Lease fencing** (`packages/services/src/workers/lease.ts`): only the worker that holds the orders lease answers, watches or signs.
- **Outbox** (`packages/channels/src/outbox.ts`): workers never call a channel; gateways deliver queued messages in order per conversation.
- **Signed forwarding** (`packages/services/src/workers/request-signing.ts`): the gateway signs each update with HMAC; workers reject stale or forged requests.
- **Typed queries** (`@perch/db`): every query goes through Kysely and is checked against `schema.ts` at compile time. Postgres `bigint` columns are JS `bigint`; `numeric(78,0)` token amounts are exact decimal strings, converted to `bigint` in the repositories. Raw SQL (`sql` from Kysely) is kept for what the builder does not express: advisory locks, intervals, aggregate reports.
