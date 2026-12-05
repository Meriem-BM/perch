// The pool price over time (TradingView lightweight-charts): a stepped area, since the pool price
// only changes when someone trades, with dashed lines for the user's range, target or stop. The
// parent draws the legend; the chart stays clean. Colors follow Telegram's theme.

import {
  AreaSeries,
  ColorType,
  createChart,
  LineStyle,
  LineType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef } from "react";

import type { PricePoint } from "@perch/worker/miniapp-contract";

export type Marker = { price: number; color: string; dashed?: boolean };

const NO_MARKERS: Marker[] = [];
/** A theme color as a hex string, for the chart library (which can't read CSS variables). */
export const cssVar = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const hhmm = (time: Time) =>
  typeof time === "number"
    ? new Date(time * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : "";

export function PriceChart({
  points,
  markers = NO_MARKERS,
  height = 190,
}: {
  points: PricePoint[];
  markers?: Marker[];
  height?: number;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const hint = cssVar("--hint", "#9b9b9b");
    const accent = cssVar("--accent", "#fc72ff");
    const chart = createChart(element, {
      height,
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: hint,
        fontSize: 11,
        fontFamily: '"Manrope Variable", system-ui, sans-serif',
        attributionLogo: false,
      },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.18, bottom: 0.12 } },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        tickMarkFormatter: hhmm,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      localization: { timeFormatter: hhmm },
      handleScroll: false,
      handleScale: false,
      crosshair: {
        vertLine: { color: `${hint}66`, labelVisible: false },
        horzLine: { visible: false, labelVisible: false },
      },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: accent,
      topColor: `${accent}55`,
      bottomColor: `${accent}00`,
      lineWidth: 2,
      lineType: LineType.WithSteps,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerRadius: 5,
    });
    series.setData(points.map((point) => ({ time: point.time as UTCTimestamp, value: point.price })));
    for (const marker of markers) {
      series.createPriceLine({
        price: marker.price,
        color: marker.color,
        lineWidth: 1,
        lineStyle: marker.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: false,
      });
    }
    // Keep every marker in view, not only the traded prices.
    const prices = [...points.map((point) => point.price), ...markers.map((marker) => marker.price)];
    const [low, high] = [Math.min(...prices), Math.max(...prices)];
    series.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: low, maxValue: high } }) });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, markers, height]);

  return <div ref={container} className="chart" style={{ height }} />;
}
