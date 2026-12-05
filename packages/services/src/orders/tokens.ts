import { formatAmount } from "@perch/common";
import { TOKENS } from "@perch/uniswap";

import type { SellToken } from "./types.ts";

export const tokenDecimals = (token: SellToken) => TOKENS[token].decimals;

/** The token received when `sellToken` is sold. */
export const counterToken = (sellToken: SellToken): SellToken => (sellToken === "LINK" ? "USDC" : "LINK");

/** A raw amount as a short decimal string, rounded down. */
export const formatToken = (token: SellToken, raw: bigint, maxDecimals = 6) =>
  formatAmount(raw, tokenDecimals(token), maxDecimals);

/** "0.25 LINK" */
export const tokenAmount = (token: SellToken, raw: bigint) => `${formatToken(token, raw)} ${token}`;
