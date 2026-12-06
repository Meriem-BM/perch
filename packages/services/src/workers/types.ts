import type { Address } from "viem";

/** A worker process: its name, its Turnkey signer, and its public base URL. */
export type Worker = { name: string; address: Address; url: string };

export type Lease = { holder: string; epoch: bigint };
