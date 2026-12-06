# Uniswap feedback

Perch is a Telegram trading agent built on Uniswap v3 on Sepolia during ETHGlobal Agentic Markets (Dec 3 to 6, 2026). It places limit orders as one-sided range orders, prices swaps with QuoterV2, watches the pool for fills, and closes positions for the user. This is what worked, what slowed us down, and what would help the next builder.

## What we used

| Piece                      | How Perch uses it                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| UniswapV3Factory           | Created our own USDC/LINK 0.05% test pool (`pnpm pool:create`).                                                                                        |
| NonfungiblePositionManager | Mints one-sided positions as limit orders; `decreaseLiquidity` + `collect` to close; `approve` to hand a position's operator right to a backup worker. |
| QuoterV2                   | Prices every swap card and finds the largest trade within a price-impact limit (binary search).                                                        |
| SwapRouter02               | Market swaps and stop-losses, with a minimum out taken from the quote.                                                                                 |
| Pool `Swap` events         | 24-hour market summary, target history, and fill detection.                                                                                            |

Code: [`integrations/uniswap/src`](integrations/uniswap/src) (tick math, positions, quotes, swaps) and [`packages/services/src/orders`](packages/services/src/orders) (planning and closing orders).

## What worked well

- **Range orders are a solid limit-order primitive.** A one-sided position above the price is a sell order that fills as the price crosses it, and earns the pool fee while it does. It needed no custom contract and no keeper network: our watcher only reads the tick and closes the position.
- **QuoterV2 is the right tool for an agent.** Every number Perch shows comes from a quote, never from the model. Because a quote is cheap, the agent can binary-search it to answer "how much can I sell without moving the price more than 1%?" in about a dozen calls.
- **Positions as NFTs made failover clean.** When Perch's primary worker died, the backup took over each open order by becoming the position's approved operator: one on-chain transaction per order, verifiable by anyone.
- **The v3 math is well specified.** `getSqrtRatioAtTick`, tick spacing and liquidity amounts were straightforward to port to TypeScript and test against the contracts on a fork.

## What slowed us down

1. **No usable liquidity for standard test tokens on Sepolia.** We found no USDC/LINK pool with liquidity, so we created and seeded our own. Its price is far from the real market (about twice Chainlink's LINK/USD), which then needed explaining in the product. A few officially seeded Sepolia pools with standard test tokens would make demos realistic.
2. **Limit orders are a pattern, not a documented feature.** We had to work out the details ourselves:
   - rounding ticks to the spacing toward the user's side, so a fill is never at a worse price than asked;
   - which side must be empty for a one-sided mint, and refusing a target the price has already passed;
   - that a partly filled order converts back if the price returns, so it must be closed as soon as it fills;
   - how to detect a fill from the current tick and close it with `decreaseLiquidity` and `collect`.

   A short official guide for "limit orders with range orders" covering these four points would save every builder a day.

3. **QuoterV2 is not a view function.** It is called with `eth_call` and reverts internally to return data. That surprises typed clients (a "write" in the ABI used as a read) and makes errors harder to tell apart from real reverts. A note and a typed example in the docs would help.
4. **Address verification.** We checked each Sepolia periphery address on chain before trusting it. One table per testnet with the deploy block and a link to the verified source would remove the guesswork.
5. **Public RPC lag hits position flows.** Right after minting, reading `ownerOf` or estimating gas for the next step sometimes reached an RPC node that hadn't seen the new block, so it reverted. We now retry simulated reverts briefly before failing. This isn't Uniswap's bug, but a line in the docs about read-after-write on load-balanced RPCs would help agent builders, whose transactions run back to back.

## Ideas

- An official SDK helper that turns "sell X at price P" into a valid one-sided range (ticks, amounts, the effective price range) would make Uniswap the default answer for agent limit orders.
- A v4 hook example for limit orders that close themselves on fill would remove the need for a watcher entirely. We stayed on v3 for this build because its Sepolia deployments and tooling were easier to verify in the time we had.

## Rating

7/10. The core protocol and the quoter were a pleasure to build on; the time went into testnet liquidity and patterns that aren't documented yet.
