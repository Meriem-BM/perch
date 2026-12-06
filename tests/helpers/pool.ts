// Seeds the test pool on a fork: creates it at 15 USDC per LINK if absent, then adds full-range
// liquidity from `account` (what pool:seed does on Sepolia). Fork tests only.

import assert from "node:assert/strict";

import { type Account, createWalletClient, type Hash, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

import { deadlineIn } from "@perch/common";
import { erc20Abi, positionManagerAbi } from "@perch/contracts";
import { usdcPerLinkToRatio } from "@perch/services/orders";
import { MAX_TICK, readTestPool, sqrtPriceX96OfRatio, TEST_POOL, TOKENS, UNISWAP } from "@perch/uniswap";

export async function seedTestPool(
  client: PublicClient,
  rpcUrl: string,
  account: Account,
  amounts: { usdcRaw: bigint; linkRaw: bigint },
): Promise<void> {
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) });
  const wait = async (hash: Hash) => assert.equal((await client.waitForTransactionReceipt({ hash })).status, "success");
  if (!(await readTestPool(client))) {
    await wait(
      await wallet.writeContract({
        address: UNISWAP.positionManager,
        abi: positionManagerAbi,
        functionName: "createAndInitializePoolIfNecessary",
        args: [
          TEST_POOL.token0.address,
          TEST_POOL.token1.address,
          TEST_POOL.fee,
          sqrtPriceX96OfRatio(usdcPerLinkToRatio("15")),
        ],
      }),
    );
  }
  for (const token of [TOKENS.USDC.address, TOKENS.LINK.address]) {
    await wait(
      await wallet.writeContract({
        address: token,
        abi: erc20Abi,
        functionName: "approve",
        args: [UNISWAP.positionManager, 10n ** 30n],
      }),
    );
  }
  const edge = Math.floor(MAX_TICK / TEST_POOL.tickSpacing) * TEST_POOL.tickSpacing;
  await wait(
    await wallet.writeContract({
      address: UNISWAP.positionManager,
      abi: positionManagerAbi,
      functionName: "mint",
      args: [
        {
          token0: TEST_POOL.token0.address,
          token1: TEST_POOL.token1.address,
          fee: TEST_POOL.fee,
          tickLower: -edge,
          tickUpper: edge,
          amount0Desired: amounts.usdcRaw,
          amount1Desired: amounts.linkRaw,
          amount0Min: 0n,
          amount1Min: 0n,
          recipient: account.address,
          deadline: deadlineIn(600),
        },
      ],
    }),
  );
}
