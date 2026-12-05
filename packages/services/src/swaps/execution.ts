// Running a swap: the only code that asks Turnkey to sign a swap for a user's wallet. A market
// swap runs right after the user's tap; a stop-loss runs when the watcher sees its trigger. The
// amount and the minimum out were fixed when the user approved, so the swap cannot fill worse.

import { type Account, type Address, encodeFunctionData, isAddressEqual, parseEventLogs } from "viem";

import { hasRecordedTx, sendOnce, simulatedRevert, type TxResult } from "@perch/chain";
import { TxUncertainError } from "@perch/common";
import { erc20Abi, swapRouter02Abi } from "@perch/contracts";
import { TEST_POOL, TOKENS, UNISWAP } from "@perch/uniswap";

import { type OrderDeps, tokenAmount } from "../orders/index.ts";
import { walletAddressOf } from "../wallets/index.ts";
import { holdsLease } from "../workers/index.ts";
import { SWAP_GAS, swapActionId } from "./constants.ts";
import { markSwapDone, markSwapFailed, moveSwap } from "./repository.ts";
import type { Swap, SwapResult } from "./types.ts";

export type SwapDeps = OrderDeps;

const UNCERTAIN = "The swap is sent but not confirmed yet. I'll check the chain before doing anything else.";

// Swaps this process is running now: the watcher's resume pass skips them, so a swap a tap is
// still running is not reported twice.
const running = new Set<bigint>();

/**
 * Arms an approved stop-loss: approves the router for its amount now, so the trigger needs one
 * transaction. approved -> armed, or failed.
 */
export async function armStop(deps: SwapDeps, swap: Swap): Promise<SwapResult | { status: "armed" }> {
  if (running.has(swap.id)) return { status: "uncertain", message: "Already arming." };
  running.add(swap.id);
  try {
    const owner = await walletAddressOf(deps.db, swap.userId);
    if (!owner) return await fail(deps, swap, "No wallet for this user.");
    const approved = await approveRouter(deps, swap, await deps.wallets.account(owner), "arm");
    if (!approved) return await fail(deps, swap, "Approving the swap router reverted. Nothing is armed.");
    // A revoke that landed meanwhile wins: the stop stays revoked.
    return (await moveSwap(deps.db, swap.id, ["approved"], "armed"))
      ? { status: "armed" }
      : { status: "failed", message: "It was revoked before it was armed." };
  } catch (error) {
    if (error instanceof TxUncertainError) return { status: "uncertain", message: UNCERTAIN };
    throw error;
  } finally {
    running.delete(swap.id);
  }
}

/**
 * Runs a swap the caller has moved to `executing`. Safe to call again after a crash: every
 * transaction is keyed by an action ID, so a re-run only reconciles what was already sent.
 */
export async function executeSwap(deps: SwapDeps, swap: Swap): Promise<SwapResult> {
  if (running.has(swap.id)) return { status: "uncertain", message: "Already running." };
  running.add(swap.id);
  try {
    return await execute(deps, swap);
  } catch (error) {
    if (error instanceof TxUncertainError) {
      deps.logger.warn("swap uncertain", { swap: swap.id, error: error.message });
      return { status: "uncertain", message: UNCERTAIN };
    }
    throw error;
  } finally {
    running.delete(swap.id);
  }
}

async function execute(deps: SwapDeps, swap: Swap): Promise<SwapResult> {
  if (swap.status !== "executing") return { status: "failed", message: `Swap is ${swap.status}, not executing.` };
  if (!(await holdsLease(deps.db, deps.worker.name))) {
    return { status: "uncertain", message: "This server is handing over; the new one will finish the swap." };
  }
  const owner = await walletAddressOf(deps.db, swap.userId);
  if (!owner) return fail(deps, swap, "No wallet for this user.");
  const account = await deps.wallets.account(owner);

  // Checks run only before the swap is signed; afterwards, only reconcile what was sent.
  if (!(await hasRecordedTx(deps.db, swapActionId.swap(swap.id)))) {
    const refusal = await fundsRefusal(deps, swap, owner);
    if (refusal) return fail(deps, swap, refusal);
    if (!(await approveRouter(deps, swap, account, "execute"))) {
      return fail(deps, swap, "Approving the swap router reverted. Nothing was swapped.");
    }
  }

  let sent: TxResult;
  try {
    sent = await sendOnce(deps, swapActionId.swap(swap.id), account, swapRequest(swap, owner));
  } catch (error) {
    // A revert in simulation means nothing was signed: almost always "Too little received", the
    // price having moved past the minimum since the quote or the trigger.
    const reason = simulatedRevert(error);
    if (!reason || (await hasRecordedTx(deps.db, swapActionId.swap(swap.id)))) throw error;
    deps.logger.info("swap refused in simulation", { swap: swap.id, reason });
    return fail(
      deps,
      swap,
      `The pool can't give at least ${tokenAmount(swap.tokenOut, swap.minOutRaw)} right now (the price moved past ` +
        `your limit), so nothing was sent and your ${swap.tokenIn} stayed in your wallet.` +
        (swap.kind === "stop" ? " This stop-loss is off; ask me for a new one if you still want it." : ""),
    );
  }
  if (sent.status !== "success") {
    return fail(
      deps,
      swap,
      `The swap reverted (${sent.hash}): the pool could not give at least ` +
        `${tokenAmount(swap.tokenOut, swap.minOutRaw)}. Your ${swap.tokenIn} stayed in your wallet.`,
    );
  }
  const tokenOut = TOKENS[swap.tokenOut];
  const receipt = await deps.client.getTransactionReceipt({ hash: sent.hash });
  const amountOutRaw = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .filter((log) => isAddressEqual(log.address, tokenOut.address) && isAddressEqual(log.args.to, owner))
    .reduce((sum, log) => sum + log.args.value, 0n);
  await markSwapDone(deps.db, swap.id, amountOutRaw, sent.hash);
  deps.logger.info("swap done", { swap: swap.id, kind: swap.kind, hash: sent.hash });
  return { status: "done", amountOutRaw, hash: sent.hash };
}

/** exactInputSingle on SwapRouter02, to the owner, never below the approved minimum. */
function swapRequest(swap: Swap, owner: Address) {
  return {
    to: UNISWAP.swapRouter02,
    data: encodeFunctionData({
      abi: swapRouter02Abi,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: TOKENS[swap.tokenIn].address,
          tokenOut: TOKENS[swap.tokenOut].address,
          fee: TEST_POOL.fee,
          recipient: owner,
          amountIn: swap.amountInRaw,
          amountOutMinimum: swap.minOutRaw,
          sqrtPriceLimitX96: 0n,
        },
      ],
    }),
  };
}

/**
 * Approves the router for exactly the swap's amount when the allowance is short. Approvals
 * replace each other, so a later swap can use up what arming approved: `stage` gives the
 * execution its own approval, each sent at most once. False if the approval reverted.
 */
async function approveRouter(deps: SwapDeps, swap: Swap, account: Account, stage: "arm" | "execute"): Promise<boolean> {
  const token = TOKENS[swap.tokenIn].address;
  const allowance = await deps.client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account.address, UNISWAP.swapRouter02],
  });
  if (allowance >= swap.amountInRaw) return true;
  const result = await sendOnce(deps, `${swapActionId.approve(swap.id)}:${stage}`, account, {
    to: token,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [UNISWAP.swapRouter02, swap.amountInRaw],
    }),
  });
  return result.status === "success";
}

async function fundsRefusal(deps: SwapDeps, swap: Swap, owner: Address): Promise<string | null> {
  const [balance, eth, fees] = await Promise.all([
    deps.client.readContract({
      address: TOKENS[swap.tokenIn].address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
    }),
    deps.client.getBalance({ address: owner }),
    deps.client.estimateFeesPerGas(),
  ]);
  if (balance < swap.amountInRaw) {
    return (
      `Your wallet has ${tokenAmount(swap.tokenIn, balance)}; the swap needs ` +
      `${tokenAmount(swap.tokenIn, swap.amountInRaw)}. Nothing was sent.`
    );
  }
  if (eth < SWAP_GAS * fees.maxFeePerGas) {
    return "Your wallet doesn't have enough Sepolia ETH for network fees. Nothing was sent.";
  }
  return null;
}

async function fail(deps: SwapDeps, swap: Swap, message: string): Promise<SwapResult> {
  await markSwapFailed(deps.db, swap.id, message);
  deps.logger.warn("swap failed", { swap: swap.id, reason: message });
  return { status: "failed", message };
}
