import { BaseError, ContractFunctionRevertedError, ExecutionRevertedError } from "viem";

import { errorMessage } from "@perch/common";

/** The custom error name or revert reason of a failed call, if viem could decode one. */
export function revertReason(error: unknown): string {
  const reverted = error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
  if (reverted instanceof ContractFunctionRevertedError)
    return reverted.data?.errorName ?? reverted.reason ?? "reverted";
  return errorMessage(error);
}

/**
 * The revert a call hit in simulation (gas estimation), or null for any other error. The sender
 * estimates gas before signing, so a revert here means nothing was signed or sent.
 */
export function simulatedRevert(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((e) => e instanceof ExecutionRevertedError || e instanceof ContractFunctionRevertedError);
  return reverted instanceof BaseError ? reverted.shortMessage : null;
}
