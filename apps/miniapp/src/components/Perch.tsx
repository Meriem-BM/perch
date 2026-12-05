// The hero visual: the price as a dot perched on a rail, the user's range as a band on the same
// scale, and in words how far the price has to move.

import type { Position } from "@perch/worker/miniapp-contract";

import { price2 } from "./ui.tsx";

export function Perch({ position, price }: { position: Position; price: number }) {
  const low = Number(position.low);
  const high = Number(position.high);
  const span = Math.max(high, price) - Math.min(low, price) || 1;
  const min = Math.min(low, price) - span * 0.12;
  const max = Math.max(high, price) + span * 0.12;
  const at = (value: number) => `${(((value - min) / (max - min)) * 100).toFixed(2)}%`;
  const inside = price > low && price < high;

  return (
    <div className="perch">
      <div className="perch-track" role="img" aria-label={`Price ${price} against range ${low} to ${high}`}>
        <div className="perch-rail" />
        <div
          className={`perch-band ${inside ? "is-in" : ""}`}
          style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }}
        />
        <div className="perch-dot" style={{ left: at(price) }} />
      </div>
      <div className="perch-legend">
        <span className="muted">
          Price now
          <b>{price2(price)}</b>
        </span>
        <span className="muted end">
          {position.kind === "liquidity" ? "Your range" : "Fills between"}
          <b>
            {price2(low)} to {price2(high)}
          </b>
        </span>
      </div>
      <p className="perch-gap">{gapText(position, price, low, high)}</p>
    </div>
  );
}

function gapText(position: Position, price: number, low: number, high: number): string {
  const percent = (to: number) => `${(((to - price) / price) * 100).toFixed(1)}%`;
  if (position.kind === "liquidity") {
    if (price > low && price < high) return "In range: earning 0.05% of every trade that passes through.";
    return price <= low
      ? `Below your range: it holds only LINK and earns nothing until LINK rises ${percent(low)}.`
      : `Above your range: it holds only USDC and earns nothing until LINK falls ${percent(high).replace("-", "")}.`;
  }
  if (position.sellToken === "LINK") {
    if (price >= high) return "Fully filled. Perch is closing it to your wallet.";
    if (price > low) return "Filling now, as LINK moves up through your range.";
    return `LINK needs to rise ${percent(low).replace("-", "")} to reach your range.`;
  }
  if (price <= low) return "Fully filled. Perch is closing it to your wallet.";
  if (price < high) return "Filling now, as LINK moves down through your range.";
  return `LINK needs to fall ${percent(high).replace("-", "")} to reach your range.`;
}
