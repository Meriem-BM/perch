// Seeds the test pool from the operator wallet, so swaps always have liquidity to trade against
// (Uniswap's router reverts a swap that trades nothing). Full range by default; --low and --high
// (USDC per LINK) concentrate it around the price, which gives far more depth for the same tokens.
//   pnpm pool:seed --link 1 --usdc 15 --low 12 --high 18          dry run: shows the plan, signs nothing
//   pnpm pool:seed --link 1 --usdc 15 --low 12 --high 18 --send   approves both tokens and mints, through Turnkey

import { encodeFunctionData, formatUnits, parseUnits } from "viem";

import { publicClient, sendOnce, txUrl } from "@perch/chain";
import { createLogger, deadlineIn, TX_DEADLINE_SECONDS } from "@perch/common";
import { operatorAddress, turnkeyConfig } from "@perch/config";
import { erc20Abi, positionManagerAbi } from "@perch/contracts";
import { connect } from "@perch/db";
import { rangePrices, usdcPerLink, usdcPerLinkToRatio } from "@perch/services/orders";
import { turnkeyWallets } from "@perch/turnkey";
import {
  getSqrtRatioAtTick,
  liquidityForAmount0,
  liquidityForAmount1,
  liquidityRange,
  MAX_TICK,
  positionAmounts,
  readTestPool,
  TEST_POOL,
  UNISWAP,
} from "@perch/uniswap";

import { dryRunExit, isSend, option, usage } from "../lib/cli.ts";

const USAGE = "pnpm pool:seed --link <amount> --usdc <amount> [--low <price> --high <price>] [--send] [--id n]";
const MINT_MIN_PERCENT = 99n;
const decimalOption = (name: string) => {
  const value = option(name);
  return value && /^\d+(\.\d+)?$/.test(value) ? value : usage(USAGE);
};
const concentrated = option("low") !== undefined || option("high") !== undefined;
const link = parseUnits(decimalOption("link"), TEST_POOL.token1.decimals);
const usdc = parseUnits(decimalOption("usdc"), TEST_POOL.token0.decimals);
const seedId = option("id") ?? "1";
const operator = operatorAddress();
if (!operator) throw new Error("FAUCET_ADDRESS (the operator wallet) is not set");

const client = publicClient();
const pool = await readTestPool(client);
if (!pool) throw new Error("create the pool first: pnpm pool:create --price <usdc per link>");
const edge = Math.floor(MAX_TICK / TEST_POOL.tickSpacing) * TEST_POOL.tickSpacing;
// USDC is token0, so a higher USDC price is a lower pool ratio: the high price gives the lower tick.
const { tickLower, tickUpper } = concentrated
  ? liquidityRange({
      low: usdcPerLinkToRatio(decimalOption("high")),
      high: usdcPerLinkToRatio(decimalOption("low")),
      tickSpacing: TEST_POOL.tickSpacing,
    })
  : { tickLower: -edge, tickUpper: edge };
const lower = getSqrtRatioAtTick(tickLower);
const upper = getSqrtRatioAtTick(tickUpper);
if (pool.sqrtPriceX96 <= lower || pool.sqrtPriceX96 >= upper) throw new Error("the range must contain the price");
// The mint adds the most liquidity both amounts allow; the other side is only partly used.
const liquidity = [
  liquidityForAmount0(pool.sqrtPriceX96, upper, usdc),
  liquidityForAmount1(lower, pool.sqrtPriceX96, link),
].reduce((a, b) => (a < b ? a : b));
const uses = positionAmounts(pool.sqrtPriceX96, tickLower, tickUpper, liquidity);
const [low, high] = rangePrices({ tickLower, tickUpper });
const [heldUsdc, heldLink] = await Promise.all(
  [TEST_POOL.token0, TEST_POOL.token1].map((token) =>
    client.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [operator] }),
  ),
);
console.log(`pool price: 1 LINK = ${usdcPerLink(pool.sqrtPriceX96)} USDC`);
console.log(
  concentrated
    ? `range: ${low} to ${high} USDC per LINK (ticks [${tickLower}, ${tickUpper}))`
    : `range: full (ticks [${tickLower}, ${tickUpper}))`,
);
console.log(`mint uses about ${formatUnits(uses.amount0, 6)} USDC + ${formatUnits(uses.amount1, 18)} LINK`);
console.log(
  `operator ${operator} holds ${formatUnits(heldUsdc ?? 0n, 6)} USDC, ${formatUnits(heldLink ?? 0n, 18)} LINK`,
);
if ((heldUsdc ?? 0n) < usdc || (heldLink ?? 0n) < link) throw new Error("operator balance too low");
if (!isSend()) dryRunExit();

const turnkey = turnkeyWallets(turnkeyConfig());
await turnkey.assertNotRoot();
const account = await turnkey.provider.account(operator);
const db = connect();
const deps = { db, client, logger: createLogger("pool:seed") };
try {
  for (const [token, amount] of [
    [TEST_POOL.token0, usdc],
    [TEST_POOL.token1, link],
  ] as const) {
    const approval = await sendOnce(deps, `seed:${seedId}:approve:${token.symbol}`, account, {
      to: token.address,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [UNISWAP.positionManager, amount] }),
    });
    console.log(`approve ${token.symbol}: ${approval.status} ${txUrl(approval.hash)}`);
  }
  const mint = await sendOnce(deps, `seed:${seedId}:mint`, account, {
    to: UNISWAP.positionManager,
    data: encodeFunctionData({
      abi: positionManagerAbi,
      functionName: "mint",
      args: [
        {
          token0: TEST_POOL.token0.address,
          token1: TEST_POOL.token1.address,
          fee: TEST_POOL.fee,
          tickLower,
          tickUpper,
          amount0Desired: usdc,
          amount1Desired: link,
          amount0Min: (uses.amount0 * MINT_MIN_PERCENT) / 100n,
          amount1Min: (uses.amount1 * MINT_MIN_PERCENT) / 100n,
          recipient: operator,
          deadline: deadlineIn(TX_DEADLINE_SECONDS),
        },
      ],
    }),
  });
  console.log(`seed mint: ${mint.status} ${txUrl(mint.hash)}`);
} finally {
  await db.destroy();
}
