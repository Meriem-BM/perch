// Placing an approved order: the only code that asks Turnkey to sign for a user's wallet to open a
// position. Policy checks run in code first; Turnkey policies are a second, independent layer.

import { type Account, type Address, encodeFunctionData, parseEventLogs } from "viem";

import { hasRecordedTx, retryRevert, sendOnce } from "@perch/chain";
import { deadlineIn, TX_DEADLINE_SECONDS, TxUncertainError } from "@perch/common";
import { erc20Abi, positionManagerAbi } from "@perch/contracts";
import { positionOwner, readTestPool, TEST_POOL, TOKENS, UNISWAP } from "@perch/uniswap";

import { walletAddressOf } from "../wallets/index.ts";
import { holdsLease } from "../workers/index.ts";
import { LP_MINT_MIN_PERCENT, LP_PLACE_GAS, MINT_MIN_PER_MILLE, orderActionId, PLACE_GAS } from "./constants.ts";
import { usdcPerLink } from "./pricing.ts";
import { markFailed, markOpen } from "./repository.ts";
import { isInRange } from "./strategies.ts";
import { counterToken, tokenAmount } from "./tokens.ts";
import type { Order, OrderDeps, PlaceResult, SellToken } from "./types.ts";

const UNCERTAIN_MESSAGE =
  "The transaction is sent but not confirmed yet. I'll check the chain before doing anything else.";

/** Approves the token if needed, then mints the position. Safe to call again after a crash. */
export async function placeOrder(deps: OrderDeps, order: Order): Promise<PlaceResult> {
  const logger = deps.logger.child({ order: order.id });
  if (order.status !== "approved") return { status: "failed", message: `Order is ${order.status}, not approved.` };
  if (!(await holdsLease(deps.db, deps.worker.name))) {
    return {
      status: "uncertain",
      message: "This server is handing over to another one; the order will be placed by the new server.",
    };
  }
  const owner = await walletAddressOf(deps.db, order.userId);
  if (!owner) return fail(deps, order, "No wallet for this user.");

  // If the mint was already signed (crash or timeout earlier), only reconcile it: re-running the
  // price checks now could wrongly fail an order that is already on chain.
  const alreadyMinted = await hasRecordedTx(deps.db, orderActionId.mint(order.id));
  if (!alreadyMinted) {
    const refusal = await policyRefusal(deps, order, owner);
    if (refusal) return fail(deps, order, refusal);
  }

  const account = await deps.wallets.account(owner);
  try {
    const approveHashes: string[] = [];
    if (!alreadyMinted) {
      for (const deposit of deposits(order)) {
        const hash = await approveIfNeeded(deps, order, account, deposit);
        if (hash === false) return await fail(deps, order, `${deposit.token} approval reverted.`);
        if (hash) approveHashes.push(hash);
      }
    }

    const mint = await sendOnce(deps, orderActionId.mint(order.id), account, {
      to: UNISWAP.positionManager,
      data: mintCalldata(order, owner),
    });
    if (mint.status !== "success") {
      return await fail(
        deps,
        order,
        `Placing the order reverted (${mint.hash}). Your ${order.sellToken} stayed in your wallet.`,
      );
    }
    const receipt = await deps.client.getTransactionReceipt({ hash: mint.hash });
    const [increase] = parseEventLogs({ abi: positionManagerAbi, eventName: "IncreaseLiquidity", logs: receipt.logs });
    if (!increase)
      return await fail(deps, order, "Mint succeeded but no position event was found. Needs a manual look.");
    const { tokenId } = increase.args;
    const nftOwner = await retryRevert(() => positionOwner(deps.client, tokenId));
    if (nftOwner.toLowerCase() !== owner.toLowerCase()) {
      return await fail(deps, order, `Position #${tokenId} is not owned by your wallet. Needs a manual look.`);
    }

    // Pre-approved close: the current worker becomes the position's operator (one per position).
    const operator = await sendOnce(deps, orderActionId.operator(order.id, deps.worker.name), account, {
      to: UNISWAP.positionManager,
      data: encodeFunctionData({
        abi: positionManagerAbi,
        functionName: "approve",
        args: [deps.worker.address, tokenId],
      }),
    });
    if (operator.status !== "success")
      logger.warn("operator approval reverted", { worker: deps.worker.name, hash: operator.hash });

    await markOpen(deps.db, order.id, tokenId);
    logger.info("open", { position: tokenId, mint: mint.hash, operator: deps.worker.name });
    return { status: "open", tokenId, mintHash: mint.hash, approveHashes };
  } catch (error) {
    if (error instanceof TxUncertainError) {
      logger.warn("placement uncertain", { error: error.message });
      return { status: "uncertain", message: UNCERTAIN_MESSAGE };
    }
    throw error;
  }
}

/** One token the mint takes from the wallet. The named token first, then an LP position's pair. */
type Deposit = { token: SellToken; amount: bigint; minimum: bigint; actionId: string };

/**
 * What the mint deposits. A range order: the sell token only, at least 99.9% of it. An LP
 * position: both tokens, each at least 97% (the ratio follows the price at mint time).
 */
function deposits(order: Order): Deposit[] {
  if (order.strategy === "range_limit") {
    const minimum = (order.amountInRaw * MINT_MIN_PER_MILLE) / 1000n;
    return [{ token: order.sellToken, amount: order.amountInRaw, minimum, actionId: orderActionId.approve(order.id) }];
  }
  const paired = order.pairedAmountRaw ?? 0n;
  const min = (amount: bigint) => (amount * LP_MINT_MIN_PERCENT) / 100n;
  return [
    {
      token: order.sellToken,
      amount: order.amountInRaw,
      minimum: min(order.amountInRaw),
      actionId: orderActionId.approve(order.id),
    },
    {
      token: counterToken(order.sellToken),
      amount: paired,
      minimum: min(paired),
      actionId: orderActionId.approvePaired(order.id),
    },
  ];
}

/** Returns the approval hash, null if no approval was needed, or false if it reverted. */
async function approveIfNeeded(
  deps: OrderDeps,
  order: Order,
  account: Account,
  deposit: Deposit,
): Promise<string | null | false> {
  const token = TOKENS[deposit.token].address;
  const allowance = await deps.client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account.address, UNISWAP.positionManager],
  });
  if (allowance >= deposit.amount) return null;
  const result = await sendOnce(deps, deposit.actionId, account, {
    to: token,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [UNISWAP.positionManager, deposit.amount],
    }),
  });
  return result.status === "success" ? result.hash : false;
}

function mintCalldata(order: Order, owner: Address) {
  const of = (token: SellToken) => deposits(order).find((deposit) => deposit.token === token);
  const usdc = of("USDC");
  const link = of("LINK");
  return encodeFunctionData({
    abi: positionManagerAbi,
    functionName: "mint",
    args: [
      {
        token0: TEST_POOL.token0.address,
        token1: TEST_POOL.token1.address,
        fee: TEST_POOL.fee,
        tickLower: order.tickLower,
        tickUpper: order.tickUpper,
        amount0Desired: usdc?.amount ?? 0n,
        amount1Desired: link?.amount ?? 0n,
        amount0Min: usdc?.minimum ?? 0n,
        amount1Min: link?.minimum ?? 0n,
        recipient: owner,
        deadline: deadlineIn(TX_DEADLINE_SECONDS),
      },
    ],
  });
}

/** A reason to refuse placing, or null if every check passes. Reads the current block. */
async function policyRefusal(deps: OrderDeps, order: Order, owner: Address): Promise<string | null> {
  const pool = await readTestPool(deps.client);
  if (!pool) return "The test pool does not exist.";
  const price = usdcPerLink(pool.sqrtPriceX96);
  if (order.strategy === "liquidity") {
    if (!isInRange(order, pool)) {
      return `The price moved to ${price} USDC per LINK, outside your range, so the plan no longer works. Nothing was sent.`;
    }
  } else if (order.sellToken === "LINK" ? order.tickUpper > pool.tick : order.tickLower <= pool.tick) {
    return `The price moved to ${price} USDC per LINK, past your target, so the plan no longer works. Nothing was sent.`;
  }
  for (const deposit of deposits(order)) {
    const balance = await deps.client.readContract({
      address: TOKENS[deposit.token].address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
    });
    if (balance < deposit.amount) {
      return `Your wallet has ${tokenAmount(deposit.token, balance)}; the plan needs ${tokenAmount(deposit.token, deposit.amount)}. Nothing was sent.`;
    }
  }
  const [eth, fees] = await Promise.all([deps.client.getBalance({ address: owner }), deps.client.estimateFeesPerGas()]);
  const gas = order.strategy === "liquidity" ? LP_PLACE_GAS : PLACE_GAS;
  if (eth < gas * fees.maxFeePerGas)
    return "Your wallet doesn't have enough Sepolia ETH for network fees. Nothing was sent.";
  return null;
}

async function fail(deps: OrderDeps, order: Order, message: string): Promise<PlaceResult> {
  await markFailed(deps.db, order.id, message);
  deps.logger.warn("placement failed", { order: order.id, reason: message });
  return { status: "failed", message };
}
