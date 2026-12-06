# Uniswap feedback

Perch is a Telegram agent that trades on Uniswap v3 on Sepolia: swaps, stop-losses, LP ranges, and limit orders built from range orders. Built solo at ETHGlobal Agentic Markets, Dec 3 to 6, 2026.

## What we used

| Contract                   | Use                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| UniswapV3Factory           | Created the USDC/LINK 0.05% test pool.                                                                                                               |
| NonfungiblePositionManager | Mint one-sided positions as limit orders, `decreaseLiquidity` + `collect` to close them, `approve` to move a position's operator to a backup worker. |
| QuoterV2                   | Price every swap card; find the largest trade under a price-impact limit.                                                                            |
| SwapRouter02               | Swaps and stop-losses, with `amountOutMinimum` from the quote.                                                                                       |
| Pool `Swap` events         | 24-hour summary, target history, fill detection.                                                                                                     |

Code: [`integrations/uniswap/src`](integrations/uniswap/src), [`packages/services/src/orders`](packages/services/src/orders).

## What worked

- **Range orders work as limit orders.** No custom contract and no keeper: the watcher reads the pool's tick and closes the position once it is crossed.
- **QuoterV2 is cheap enough to search.** Perch finds the largest sell under 1% price impact (the default) by binary search, capped at 12 quotes ([`sizing.ts`](packages/services/src/swaps/sizing.ts)). Swap cards are priced from quotes, never by the model.
- **Positions as NFTs made failover one transaction per order.** In the live failover on Dec 6, the backup worker took over order #1 with a single `approve` ([0xa72b…bd06](https://sepolia.etherscan.io/tx/0xa72bbfed52c2a84261367b8298961e4f8077a32e1df599d1837516769ec9bd06)), then closed it to the user's wallet.

## What slowed us down

1. **No liquidity for standard test tokens on Sepolia.** We found no USDC/LINK pool with liquidity, so we created and seeded our own. At block 12284084 it prices LINK at 16.52 USDC while Chainlink's LINK/USD feed reads 7.55: 2.19x off, with only 2.07e15 of liquidity in range. Perch has to flag that gap on every card. Officially seeded Sepolia pools for standard test tokens would fix it.
2. **Limit orders are a pattern, not a documented feature.** We worked out four details ourselves:
   - round the tick toward the user's side, so a fill is never worse than the price asked;
   - which side must be empty for a one-sided mint, and refusing a target the price has already passed;
   - a partly filled position converts back if the price returns, so it must be closed as soon as it fills;
   - detect the fill from the current tick, then close with `decreaseLiquidity` and `collect`.
3. **QuoterV2 is not a view function.** It is called with `eth_call` and reverts internally to return its result. Typed clients see a write used as a read, and its errors are hard to tell apart from real reverts.
4. **No single table of testnet addresses.** We checked the Factory, NonfungiblePositionManager, QuoterV2 and SwapRouter02 on chain before trusting them.
5. **Read-after-write on public RPCs.** During the live failover, a grant transaction reverted out of gas ([0x9d66…8d05](https://sepolia.etherscan.io/tx/0x9d6632480c46de6270160e6dfdb070f0e3c1a73858666d2e1529b875244b8d05)): its gas was estimated on a node that had not seen the previous transaction yet. We now retry a simulated revert twice, 2 seconds apart, before failing. Not a Uniswap bug, but agents send transactions back to back and hit it often.

## Requests

- A docs guide for limit orders with range orders, covering the four points in 2.
- An SDK helper that turns "sell X at price P" into valid ticks, amounts and the effective price range.
- A QuoterV2 note with a typed example of calling it as a read.
- One address table per testnet, with deploy block and verified source.
- A v4 hook example for a limit order that closes itself on fill, so no watcher is needed. We stayed on v3 because its Sepolia deployments were easier to verify in four days.
