// Screen (a): what the user has running now, drawn against the price.

import { Clock, Coins, Crosshair, Droplets, Gauge, Layers, ShieldCheck } from "lucide-react";
import { useMemo } from "react";

import type { Market, Position, Stop } from "@perch/worker/miniapp-contract";

import { useMarket, useMe } from "../api.ts";
import { Perch } from "../components/Perch.tsx";
import { cssVar, type Marker, PriceChart } from "../components/PriceChart.tsx";
import { Card, Failed, Loading, Message, Pill, price2, shortTime, Stat, usdc } from "../components/ui.tsx";

// Marker colors come from the theme: amber for a range not yet reached, green inside it, red for a stop.
const RANGE = "var(--warm)";
const IN_RANGE = "var(--up)";
const STOP = "var(--down)";
const resolved = (color: string) => cssVar(color.slice(4, -1), "#9b9b9b");

export function PositionScreen() {
  const me = useMe();
  const market = useMarket(24);
  const position = me.data?.position ?? null;
  const stop = me.data?.stop ?? null;
  const price = market.data ? Number(market.data.price) : null;
  const markers = useMemo(() => markersFor(position, stop, price), [position, stop, price]);

  if (me.isPending) return <Loading />;
  if (me.isError) return <Failed error={me.error} />;
  if (!position && !stop) {
    return (
      <Message title="Nothing running">
        Tell Perch in chat what you want, like &quot;sell 0.25 LINK if it reaches 16&quot; or &quot;provide liquidity
        with 1 LINK between 14 and 16&quot;.
      </Message>
    );
  }

  return (
    <div className="screen">
      {position && <PositionHero position={position} price={price} />}
      {position && <PositionStats position={position} />}
      {stop && <StopCard stop={stop} />}
      <Card title="Last 24 hours" note={market.data && chartNote(market.data)}>
        {market.data && market.data.trades > 0 ? (
          <>
            <PriceChart points={market.data.points} markers={markers} />
            <Legend position={position} stop={stop} />
          </>
        ) : (
          <div className="empty-chart">
            <span>
              No trades yet. LINK has held at <b className="num">{market.data ? price2(market.data.price) : "..."}</b>.
            </span>
          </div>
        )}
      </Card>
    </div>
  );
}

function PositionHero({ position, price }: { position: Position; price: number | null }) {
  const lp = position.kind === "liquidity";
  const status =
    position.status !== "open" ? (
      <Pill tone="warm">{STATUS[position.status] ?? position.status}</Pill>
    ) : lp ? (
      position.inRange ? (
        <Pill tone="up">In range</Pill>
      ) : (
        <Pill tone="warm">Out of range</Pill>
      )
    ) : (
      <Pill tone="accent">Watching</Pill>
    );
  return (
    <section className="card">
      <div className="row">
        <span className="hero-kicker grow">
          {lp ? <Droplets size={16} /> : <Crosshair size={16} />}
          {lp ? `LP position #${position.id}` : `Limit order #${position.id}`}
        </span>
        {status}
      </div>
      <h1 className="hero-title">{position.title}</h1>
      {price !== null && <Perch position={position} price={price} />}
    </section>
  );
}

function PositionStats({ position }: { position: Position }) {
  return (
    <div className="stats">
      {position.kind === "limit" ? (
        <Stat icon={<Gauge size={14} />} label="Filled" value={`${position.filledPercent ?? "0"}%`} />
      ) : (
        <Stat icon={<Gauge size={14} />} label="Range" value={`${price2(position.low)} to ${price2(position.high)}`} />
      )}
      <Stat icon={<Layers size={14} />} label="Holds now" value={position.holds ?? "..."} />
      <Stat icon={<Coins size={14} />} label="Fees so far" value={position.fees ?? "..."} />
      <Stat
        icon={<Clock size={14} />}
        label="Open until"
        value={position.expiresAt ? shortTime(position.expiresAt) : "..."}
      />
    </div>
  );
}

function StopCard({ stop }: { stop: Stop }) {
  return (
    <Card
      title={
        <span className="row" style={{ gap: 8 }}>
          <ShieldCheck size={18} color={STOP} />
          Stop-loss #{stop.id}
        </span>
      }
      action={<Pill tone="down">{STATUS[stop.status] ?? stop.status}</Pill>}
      note="Perch sells on its own when LINK reaches the trigger, never for less than the minimum. Revoke it in chat."
    >
      <div className="stats" style={{ margin: "0 -16px", borderRadius: 0 }}>
        <Stat label="Sells" value={stop.sell} />
        <Stat label="When LINK hits" value={usdc(stop.trigger)} />
        <Stat label="At least" value={stop.atLeast} />
        <Stat label="Armed until" value={shortTime(stop.expiresAt)} />
      </div>
    </Card>
  );
}

function Legend({ position, stop }: { position: Position | null; stop: Stop | null }) {
  return (
    <div className="legend">
      <span style={{ color: "var(--accent)" }}>
        <i className="solid" />
        LINK price
      </span>
      {position && (
        <span style={{ color: position.inRange ? IN_RANGE : RANGE }}>
          <i />
          {position.kind === "liquidity" ? "Your range" : "Fills here"}
        </span>
      )}
      {stop && (
        <span style={{ color: STOP }}>
          <i />
          Stop at {stop.trigger}
        </span>
      )}
    </div>
  );
}

function markersFor(position: Position | null, stop: Stop | null, price: number | null): Marker[] {
  const markers: Marker[] = [];
  if (position) {
    const color = price !== null && price > Number(position.low) && price < Number(position.high) ? IN_RANGE : RANGE;
    markers.push({ price: Number(position.low), color: resolved(color), dashed: true });
    // A limit order's range is one tick spacing wide: one line reads better than two touching ones.
    if (position.kind === "liquidity")
      markers.push({ price: Number(position.high), color: resolved(color), dashed: true });
  }
  if (stop) markers.push({ price: Number(stop.trigger), color: resolved(STOP), dashed: true });
  return markers;
}

const chartNote = (market: Market) => `${market.trades} trades. Refreshes every 15 seconds.`;

const STATUS: Record<string, string> = {
  approved: "Placing",
  closing: "Closing",
  armed: "Armed",
  executing: "Selling",
};
