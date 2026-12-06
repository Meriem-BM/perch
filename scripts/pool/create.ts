// Creates and initializes the USDC/LINK 0.05% test pool from the operator (faucet) wallet.
//   pnpm pool:create --price 15          dry run: simulates only
//   pnpm pool:create --price 15 --send   signs through Turnkey and broadcasts (records the hash first)

import { encodeFunctionData } from "viem";

import { publicClient, sendOnce, txUrl } from "@perch/chain";
import { createLogger } from "@perch/common";
import { faucetConfig, turnkeyConfig } from "@perch/config";
import { positionManagerAbi } from "@perch/contracts";
import { connect } from "@perch/db";
import { usdcPerLink, usdcPerLinkToRatio } from "@perch/services/orders";
import { turnkeyWallets } from "@perch/turnkey";
import { getTickAtSqrtRatio, readTestPool, sqrtPriceX96OfRatio, TEST_POOL, UNISWAP } from "@perch/uniswap";

import { dryRunExit, isSend, option, usage } from "../lib/cli.ts";

const price = option("price") ?? usage("pnpm pool:create --price <USDC per LINK> [--send]");
const faucet = faucetConfig();
if (!faucet.enabled)
  throw new Error("set FAUCET_ENABLED=true and FAUCET_ADDRESS: the faucet wallet is the pool operator");

const client = publicClient();
const existing = await readTestPool(client);
if (existing) {
  console.log(
    `pool already exists at ${existing.address}: 1 LINK = ${usdcPerLink(existing.sqrtPriceX96)} USDC (block ${existing.blockNumber})`,
  );
  process.exit(0);
}
const sqrtPriceX96 = sqrtPriceX96OfRatio(usdcPerLinkToRatio(price));
const call = {
  abi: positionManagerAbi,
  functionName: "createAndInitializePoolIfNecessary",
  args: [TEST_POOL.token0.address, TEST_POOL.token1.address, TEST_POOL.fee, sqrtPriceX96],
} as const;
console.log(
  `create USDC/LINK fee ${TEST_POOL.fee} at 1 LINK = ${usdcPerLink(sqrtPriceX96)} USDC (tick ${getTickAtSqrtRatio(sqrtPriceX96)}) from ${faucet.address}`,
);
const simulation = await client.simulateContract({
  ...call,
  address: UNISWAP.positionManager,
  account: faucet.address,
});
console.log(`simulation ok: pool would be ${simulation.result}`);
if (!isSend()) dryRunExit();

const turnkey = turnkeyWallets(turnkeyConfig());
await turnkey.assertNotRoot();
const db = connect();
try {
  const result = await sendOnce(
    { db, client, logger: createLogger("pool:create") },
    "pool:create",
    await turnkey.provider.account(faucet.address),
    { to: UNISWAP.positionManager, data: encodeFunctionData(call) },
  );
  console.log(`${result.status}: ${txUrl(result.hash)}`);
} finally {
  await db.destroy();
}
