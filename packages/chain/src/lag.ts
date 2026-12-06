// A public RPC spreads requests over several nodes, and one may not have the latest block yet. A read
// or simulation made right after a mined transaction can then revert as if that transaction never
// happened. Reverts are tried again a few times; any other error, or a revert that persists, is thrown.

import { sleep } from "@perch/common";

import { simulatedRevert } from "./errors.ts";

export const LAG_RETRIES = 2;
export const LAG_WAIT_MS = 2_000;

export async function retryRevert<T>(task: () => Promise<T>, retries = LAG_RETRIES, waitMs = LAG_WAIT_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= retries || simulatedRevert(error) === null) throw error;
      await sleep(waitMs);
    }
  }
}
