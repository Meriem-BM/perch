// The mini app's API contract, shared with apps/miniapp. Read-only: nothing here moves funds.
// Amounts and prices are display strings computed server-side with exact integer math; chart
// points carry a float price because a chart needs one.

export type PricePoint = { time: number; price: number };

export type Trade = { time: number; side: "buy" | "sell"; link: string; usdc: string; price: string };

export type Market = {
  hours: number;
  block: string;
  price: string;
  low: string;
  high: string;
  trades: number;
  /** Signed percent since the first trade in the window; null without trades. */
  change: string | null;
  volumeUsdc: string;
  volumeLink: string;
  /** Price impact of one trade of each size, percent; null when the pool can't fill it. */
  depth: { label: string; impact: string | null }[];
  points: PricePoint[];
  recent: Trade[];
};

export type Position = {
  kind: "limit" | "liquidity";
  id: string;
  status: string;
  title: string;
  /** What the order sells: selling LINK fills as the price rises, selling USDC as it falls. */
  sellToken: "LINK" | "USDC";
  /** The range in USDC per LINK. */
  low: string;
  high: string;
  target: string | null;
  /** Live reads, only while the position is open. */
  inRange: boolean | null;
  filledPercent: string | null;
  holds: string | null;
  fees: string | null;
  expiresAt: string | null;
};

export type Stop = { id: string; status: string; sell: string; trigger: string; atLeast: string; expiresAt: string };

export type HistoryItem = {
  kind: "swap" | "stop" | "limit" | "liquidity";
  id: string;
  title: string;
  result: string;
  /** Against the plan price, signed percent, when it applies. */
  vsPlan: string | null;
  when: string | null;
  txUrl: string | null;
};

export type Wallet = { address: string; link: string; usdc: string; eth: string; explorerUrl: string };

export type Me = {
  wallet: Wallet | null;
  position: Position | null;
  stop: Stop | null;
  history: HistoryItem[];
  feesEarned: { usdc: string; link: string };
};
