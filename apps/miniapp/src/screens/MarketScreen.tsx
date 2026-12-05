// Screen (c): the pool's market: price, trend, depth, and the latest trades.

import { ArrowDownRight, ArrowUpRight, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";

import type { Market } from "@perch/worker/miniapp-contract";

import { useMarket } from "../api.ts";
import { PriceChart } from "../components/PriceChart.tsx";
import {
  Card,
  clockTime,
  Failed,
  Loading,
  Pill,
  price2,
  Segmented,
  Stat,
  TokenPair,
  toneOf,
} from "../components/ui.tsx";

const WINDOWS = [
  { value: 1, label: "1h" },
  { value: 6, label: "6h" },
  { value: 24, label: "24h" },
] as const;
type Hours = (typeof WINDOWS)[number]["value"];
/** Depth bars are full at this price impact, percent. */
const DEPTH_SCALE = 10;

export function MarketScreen() {
  const [hours, setHours] = useState<Hours>(24);
  const market = useMarket(hours);

  return (
    <div className="screen">
      <Segmented label="Time window" options={WINDOWS} value={hours} onChange={setHours} />
      {market.isPending ? (
        <Loading />
      ) : market.isError ? (
        <Failed error={market.error} />
      ) : (
        <MarketBody market={market.data} />
      )}
    </div>
  );
}

function MarketBody({ market }: { market: Market }) {
  const tone = toneOf(market.change);
  return (
    <>
      <section className="card">
        <span className="hero-kicker">
          <TokenPair />
          LINK in USDC, Perch test pool
        </span>
        <div className="row" style={{ marginTop: 6, alignItems: "baseline" }}>
          <span className="price-big grow">{price2(market.price)}</span>
          {market.change && (
            <Pill tone={tone} icon={tone === "down" ? <TrendingDown size={14} /> : <TrendingUp size={14} />}>
              {market.change}%
            </Pill>
          )}
        </div>
        {market.trades > 0 ? (
          <PriceChart points={market.points} />
        ) : (
          <div className="empty-chart" style={{ marginTop: 14 }}>
            No trades in this window. The price held at {price2(market.price)}.
          </div>
        )}
      </section>

      <div className="stats">
        <Stat label="Low" value={price2(market.low)} />
        <Stat label="High" value={price2(market.high)} />
        <Stat label="Trades" value={String(market.trades)} />
        <Stat label="Volume" value={`${market.volumeUsdc} USDC`} />
      </div>

      <Card title="Depth" note="How far a single trade of each size moves the price now, the 0.05% pool fee included.">
        <DepthGroup title="Selling LINK" rows={market.depth.filter((probe) => probe.label.endsWith("LINK"))} />
        <DepthGroup title="Selling USDC" rows={market.depth.filter((probe) => probe.label.endsWith("USDC"))} />
      </Card>

      <Card title="Latest trades" note="Test pool on Sepolia: thin, and moved by /testprice. Not a real market.">
        {market.recent.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            No trades in this window.
          </p>
        ) : (
          <div className="list">
            {market.recent.map((trade, index) => (
              <div className="list-item" key={`${trade.time}-${index}`}>
                <span className={`icon-tile ${trade.side === "buy" ? "up" : "warm"}`}>
                  {trade.side === "buy" ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
                </span>
                <div className="grow">
                  <div className="item-title">
                    {trade.side === "buy" ? "Bought" : "Sold"} {trade.link} LINK
                  </div>
                  <div className="item-sub">for {trade.usdc} USDC</div>
                </div>
                <div className="item-end">
                  <div className="num" style={{ fontWeight: 600 }}>
                    {price2(trade.price)}
                  </div>
                  <div className="item-sub">{clockTime(trade.time)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function DepthGroup({ title, rows }: { title: string; rows: Market["depth"] }) {
  return (
    <div className="depth-group">
      <div className="depth-head">{title}</div>
      {rows.map((probe) => (
        <div className="depth-row" key={probe.label}>
          <span className="num">{probe.label.replace("Sell ", "").replace(/ (LINK|USDC)$/, "")}</span>
          <div className="depth-bar" aria-hidden>
            <div style={{ width: `${Math.min(100, (Number(probe.impact ?? DEPTH_SCALE) / DEPTH_SCALE) * 100)}%` }} />
          </div>
          <span className="num" style={{ textAlign: "right", fontWeight: 600 }}>
            {probe.impact === null ? "n/a" : `${probe.impact}%`}
          </span>
        </div>
      ))}
    </div>
  );
}
