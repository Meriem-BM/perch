/** Turnkey wallet name for a Perch user. Deterministic, so a crash never creates two. */
export const walletNameFor = (userId: bigint) => `perch-tg-${userId}`;

export const faucetActionId = (userId: bigint, asset: "ETH" | "LINK") => `faucet:${userId}:${asset}`;

/** New users the faucet funds per 24 hours, so scripted accounts can't empty it. */
export const FAUCET_USERS_PER_DAY = 20;
