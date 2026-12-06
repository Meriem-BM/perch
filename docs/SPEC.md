# Perch: product spec

Perch is a chat agent for a Uniswap v3 pool on Sepolia. You tell it what to trade and when, check the card it shows, and tap Approve. Perch then watches the price and acts for you. Telegram is the first channel ([@perchai](https://t.me/perchai)).

Built for ETHGlobal Agentic Markets (From Scratch track), Dec 3 to Dec 6, 2026. Target prizes: Uniswap (Build with Uniswap) and ENS (Best Integration of AI Agents with ENSv2).

**Pitch.** A price alert tells you to come back and trade. Perch does the trade you already approved. If the server running it goes down, its ENS name points to a replacement that finishes the order.

## 1. What a user can do

| Ask                                                 | What Perch does                                                                                                                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "swap 0.1 LINK for USDC"                            | Prices it with Uniswap's QuoterV2 and swaps once you approve, never for less than the minimum on the card (quote minus 1%).                                                                                         |
| "sell 0.25 LINK if it reaches 16"                   | A limit order made from a one-sided range position just past the price. Perch watches it and closes it to your wallet once the range is crossed.                                                                    |
| "sell 0.1 LINK if it drops to 14.5"                 | A stop-loss. Once armed, Perch sells from your wallet when the price reaches the trigger, never below the card's minimum (trigger minus 3%).                                                                        |
| "provide liquidity with 0.3 LINK between 14 and 16" | An LP position across a range around the price. Perch reports fees earned and tells you when the price leaves and re-enters the range.                                                                              |
| "how did the market move today?", "how did I do?"   | Reads the pool's trades, depth and your history. Read only.                                                                                                                                                         |
| "I want to sell my LINK, what's the smart move?"    | Compares the pool with Chainlink's LINK/USD, checks a target against the last 24 hours, and offers swap now, a limit order or an LP range with real numbers and one recommendation. Plans nothing until you choose. |
| "is 17 realistic?", "how much can I sell?"          | Whether 17 was reached in the last 24 hours and how often it was crossed; the largest trade within 1% price impact, from the quoter. Read only.                                                                     |
| "tell me when LINK reaches 17"                      | A price alert. Trades nothing; when it fires, the agent follows up with what you could do now.                                                                                                                      |

Plus: a read-only dashboard inside Telegram (position against the price, wallet and history, market), and notices when something happens (fill, reversal, receipt, stop-loss run, expiry), each followed by a short explanation from the agent.

## 2. Scope

**In:** Ethereum Sepolia only (chain ID `11155111`), Uniswap v3's official deployments, one test pool Perch controls, one Turnkey wallet per user, one active order (limit order or LP position) per user plus one stop-loss, the ENS handoff between workers.

**Out:** mainnet and real funds, connecting an external wallet, custom contracts, several orders at once, editing an order.

## 3. The flow

1. **Start.** `/start` creates (or reuses) the user's Turnkey wallet and sends a one-time drip from the faucet wallet (default 0.01 ETH and 1 LINK), to at most 20 new users a day.
2. **Ask.** The user says the trade in their own words. Perch asks only for what is missing.
3. **Card.** Code, not the model, prices the request from the chain and renders the card: amounts, price, minimum out or range, expiry, gas. It can be approved for 10 minutes.
4. **Approve.** The tap is bound to the plan hash, the user and the expiry. Code places the order from the user's wallet. For a limit order or LP position, the user's wallet also makes the current worker the position's operator, so it can close it later.
5. **Watch.** The watcher (plain code, every 12 seconds by default) tracks orders and stops and sends notices. The agent follows a notice with what it means, using read-only tools.
6. **Close.** A crossed limit order closes automatically: remove all liquidity, collect to the owner, post the receipt. Unfilled orders close at expiry; partly filled ones ask. The user can also ask to close, which shows a Close card.
7. **Demo price.** `/testprice 16.05` makes the operator wallet swap the test pool to that price, so a fill or a stop can be shown. Testnet only. One move goes at most 20% from the current price, and each user waits 2 minutes between moves.

## 4. Uniswap v3 reference

Verified on chain (QuoterV2 on 2026-12-05, the rest on 2026-12-03). The data lives in `packages/contracts/src/markets.ts`.

| Contract                   | Sepolia address                              |
| -------------------------- | -------------------------------------------- |
| UniswapV3Factory           | `0x0227628f3F023bb0B980b67D528571c95c6DaC1c` |
| NonfungiblePositionManager | `0x1238536071E1c677A632429e3655c799b22cDA52` |
| SwapRouter02               | `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E` |
| QuoterV2                   | `0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3` |

**Test pool:** USDC/LINK 0.05% (tick spacing 10). token0 = USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` (6 decimals), token1 = LINK `0x779877A7B0D9E8603169DdbD7836e478b4624789` (18 decimals). The operator wallet created it and seeds it with thin liquidity; user orders are the only other liquidity. **The price is controlled for the demo, not a market price. Say so in the demo.**

**Range orders:**

- Sell token0 (target above the price): token0 only, `tickLower > currentTick`; filled when `currentTick >= tickUpper`.
- Sell token1 (target below the price): token1 only, `tickUpper <= currentTick`; filled when `currentTick < tickLower`.
- Ticks are multiples of the spacing, rounded toward the user's side, never a worse price than asked. The card shows the effective range. A target already reached is refused with a swap suggested instead.
- Fill progress comes from the position's token amounts, never from the model. Fees are reported apart from the converted amount.

## 5. Keys and wallets

**Perch never stores, sees or logs a private key.** Keys are created and used inside Turnkey; Postgres holds wallet IDs, addresses, and signed transaction bytes (public) for crash recovery.

- **User wallets:** one per user, created at `/start`.
- **Operator (faucet) wallet:** the drip and `/testprice`.
- **perch-admin:** grants and revokes workers' right to write perch.eth's endpoint record.
- **Worker wallets:** one per worker, never shared. A worker publishes its own URL and closes positions as their operator.
- **Policies (second layer):** the server's API user is not in Turnkey's root quorum, so policies apply. User wallets can only call the position manager, the router and the two tokens. Setup: [turnkey-setup.md](turnkey-setup.md).

## 6. Safety

- The model proposes, code decides. The model can't approve, place, sign or close anything; only a button tap starts an action, checked against the owner, the plan hash and the expiry.
- Every number in a reply must come from a tool result, the user's words or the facts. Otherwise the reply is repaired once or replaced.
- Every transaction has an action ID and is sent at most once. After a timeout or restart, the chain is checked before anything is retried.
- Only the worker holding the orders lease answers, watches or signs.
- Pasted private keys or recovery phrases are refused and never stored.
- Abuse limits: 10 messages a minute per user, the faucet's daily cap and the `/testprice` limits above.

## 7. ENS handoff

- **Name:** `perch.eth` on Sepolia, in the ENSv2 registry, owned by the owner's MetaMask (`0x1312…7f67`). It has its own PermissionedResolver (ENS's official implementation, deployed through ENS's VerifiableFactory) at `0xf502C652810914F3402b1af04a554436d06CAeEe`, so rights from the pre-event name `poolwright.eth` don't carry over.
- **Records (ENSIP-26):** `agent-context` says what Perch does (set by perch-admin). `agent-endpoint[a2a]` is the current worker's URL, written by that worker's own key.
- **Roles:** the owner holds every role. perch-admin may set text records and grant or revoke that right. A worker may set `agent-endpoint[a2a]` only. Owner setup is 2 MetaMask transactions (`pnpm ens:setup --serve`).
- **Routing:** the gateway resolves `agent-endpoint[a2a]` for every message and forwards it there, HMAC-signed. Users keep one conversation whichever worker answers.
- **Workers:** `primary` serves today; `backup` stands by with its own wallet and URL. `/status` in the chat shows which one serves you and that perch.eth points to it.
- **Handoff (`pnpm handoff backup --send`; without `--send` it only prints the plan):**
  1. move the lease to backup (fences primary off; database only);
  2. perch-admin revokes primary's endpoint right and grants backup's;
  3. backup publishes its URL;
  4. each live position's owner wallet calls `approve(backup, tokenId)`, which replaces primary as operator.

  Each write is a recorded action, so a re-run finishes a partial handoff and signs nothing new once done.

- **Automatic failover (`FAILOVER=true` on the backup):** every 15 seconds the backup checks two independent signals: the lease heartbeat (the current worker writes it every watcher tick) has been silent for 60 seconds, and the current worker's `/health` doesn't answer. Only when both agree does it take the lease (only if it is still the silent one, so two standbys or a worker waking up can't both win) and run the same handoff to itself. A failed step is retried until every check passes. A worker that comes back stays fenced; handing back is the operator's call.

- **Proof:** the command ends with on-chain checks. perch.eth resolves to backup; primary can't write the record (`hasRoles` is false and a simulated write reverts with `EACUnauthorizedAccountRoles`); every position names backup as operator; primary's simulated close reverts. Then backup closes the order.

## 8. Demo checklist

- A judge opens the bot and gets a funded Sepolia wallet held in Turnkey.
- A card shows the right range or minimum for the request, and Approve sends real transactions.
- `/testprice` moves the price; Perch reports progress and closes the filled order, or runs the stop, with receipts.
- The primary worker is stopped while an order is open. About a minute later the backup takes over by itself: perch.eth names backup, `/status` shows backup, backup closes the order, and primary's ENS write and close are refused.
- Every number in Perch's messages traces to evidence. No private key exists in Perch's code, database or logs.

## 9. Known limits

- The test pool's price is set by the demo and by outside traders, not a deep market: it sits far from Chainlink's LINK/USD price. Perch treats that as what it is, a mispriced venue, and says so in its advice and on every card.
- Perch doesn't forecast: 24 hours of a thin test pool can't predict anything. It reports facts (the range, whether a target was reached, how often it was crossed) and leaves the decision to the user.
- An approved operator chooses the `collect` recipient. Perch's workers always collect to the owner, checked in code and on the Collect event, but no contract enforces it.
- Turnkey Policy B checks the contract address, not calldata (see [turnkey-setup.md](turnkey-setup.md)).
- Market questions cover at most the last 24 hours: the public Sepolia RPC keeps event logs for about two days.
- The gateway is a single process: if it stops, messages wait in Telegram until it is back. Workers fail over; the gateway doesn't.
- A takeover interrupted by a restart of the backup itself is finished by the operator (`pnpm handoff backup --send`), not resumed automatically.
- The order logic names USDC and LINK; another market would need that generalized.

## 10. Provenance

- Pre-event work: `poolwright.eth` Sepolia registration and an ENS handoff smoke test with local HTTP stubs (A publish, A revoke, B publish transactions confirmed on Sepolia).
- **TODO (owner to confirm):** `../poolwright` contains agent and Uniswap code with Dec 2 timestamps (before kickoff). Perch does not use or copy it. Correct this disclosure before submitting, and confirm reuse rules with the organizer.
