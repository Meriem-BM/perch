// Small building blocks shared by the screens.

import TokenETH from "@web3icons/react/icons/tokens/TokenETH";
import TokenLINK from "@web3icons/react/icons/tokens/TokenLINK";
import TokenUSDC from "@web3icons/react/icons/tokens/TokenUSDC";
import { Bird, TriangleExclamationPoint } from "lucide-react";
import type { ReactNode } from "react";

export const Card = ({
  title,
  action,
  note,
  children,
}: {
  title?: ReactNode;
  action?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}) => (
  <section className="card">
    {(title ?? action) && (
      <h2 className="card-title">
        <span>{title}</span>
        {action}
      </h2>
    )}
    {children}
    {note && <p className="card-note">{note}</p>}
  </section>
);

export const Stat = ({ icon, label, value }: { icon?: ReactNode; label: string; value: ReactNode }) => (
  <div className="stat">
    <div className="stat-label">
      {icon}
      {label}
    </div>
    <div className="stat-value">{value}</div>
  </div>
);

export type Tone = "accent" | "warm" | "up" | "down";

export const Pill = ({ tone, icon, children }: { tone: Tone; icon?: ReactNode; children: ReactNode }) => (
  <span className={`pill ${tone}`}>
    {icon}
    {children}
  </span>
);

const TOKEN_LOGOS = { LINK: TokenLINK, USDC: TokenUSDC, ETH: TokenETH } as const;
export type TokenSymbol = keyof typeof TOKEN_LOGOS;

/** The token's official logo in a circle. */
export function TokenBadge({ symbol, size = 40 }: { symbol: TokenSymbol; size?: number }) {
  const Logo = TOKEN_LOGOS[symbol];
  return (
    <span className="token" style={{ width: size, height: size }} aria-hidden>
      <Logo variant="background" size={size} />
    </span>
  );
}

/** Two overlapping logos for the pool's pair. */
export const TokenPair = ({ size = 22 }: { size?: number }) => (
  <span className="token-pair" aria-hidden>
    <TokenBadge symbol="LINK" size={size} />
    <TokenBadge symbol="USDC" size={size} />
  </span>
);

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export const Loading = () => (
  <div className="screen" aria-busy>
    <div className="skeleton" style={{ height: 210 }} />
    <div className="skeleton" />
    <div className="skeleton" style={{ height: 180 }} />
  </div>
);

export const Message = ({ title, children, warn = false }: { title: string; children: ReactNode; warn?: boolean }) => (
  <div className="center">
    <span className={`icon-tile ${warn ? "warm" : ""}`} style={{ width: 56, height: 56, borderRadius: 18 }}>
      {warn ? <TriangleExclamationPoint size={26} /> : <Bird size={26} />}
    </span>
    <h2>{title}</h2>
    <p>{children}</p>
  </div>
);

export const Failed = ({ error }: { error: Error }) => (
  <Message title="Can't load this" warn>
    {error.message}
  </Message>
);

// Formatting

export const usdc = (price: string) => `${price} USDC`;

/** Prices to two decimals for display ("16.0108" -> "16.01"), rounded toward zero. */
export const price2 = (price: string | number) => {
  const [whole, fraction = ""] = String(price).split(".");
  return `${whole ?? "0"}.${fraction.padEnd(2, "0").slice(0, 2)}`;
};

export const shortTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const clockTime = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** "up" for a gain, "down" for a loss, by the sign of a signed percent like "+0.42" or "-1.10". */
export const toneOf = (signed: string | null): Tone => (signed?.startsWith("-") ? "down" : "up");
