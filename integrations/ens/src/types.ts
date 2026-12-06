import type { Address, Hex, PublicClient } from "viem";

import type { Logger } from "@perch/common";
import type { Db } from "@perch/db";

/** A name and its dedicated resolver. */
export type EnsTarget = { name: string; resolver: Address };

export type EnsDeps = { db: Db; client: PublicClient; logger?: Logger };

/** A transaction for the owner to sign in their own wallet (MetaMask). */
export type OwnerTx = { title: string; to: Address; data: Hex };

/** One verified claim at the end of a handoff. */
export type Check = { what: string; ok: boolean; detail: string };
