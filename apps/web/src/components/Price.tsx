import { useSyncExternalStore } from "react";
import { bestUnit, formatPrice } from "@poe-nav/core";

// Display currency preference, shared by every price on the page and kept between visits.
export type UnitPref = "auto" | "divine" | "exalted" | "chaos";
const listeners = new Set<() => void>();
let pref: UnitPref = (localStorage.getItem("unitPref") as UnitPref) ?? "auto";
export function setUnitPref(p: UnitPref) {
  pref = p;
  localStorage.setItem("unitPref", p);
  listeners.forEach((l) => l());
}
export function useUnitPref(): UnitPref {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => pref);
}

export function UnitToggle() {
  const p = useUnitPref();
  const opts: [UnitPref, string][] = [["auto", "Auto"], ["divine", "div"], ["exalted", "ex"], ["chaos", "c"]];
  return (
    <div className="seg small-seg" title="Show prices in">
      {opts.map(([k, l]) => <button key={k} className={k === p ? "active" : ""} onClick={() => setUnitPref(k)}>{l}</button>)}
    </div>
  );
}

const SHORT: Record<string, string> = { divine: "div", exalted: "ex", chaos: "c" };
export const unitLabel = (c: string) => SHORT[c] ?? c;

export function Price({ value, primary, rates }: { value: number; primary: string; rates: Record<string, number> }) {
  const p = useUnitPref();
  const u = p !== "auto" && rates[p] !== undefined ? { currency: p, amount: value * rates[p] } : bestUnit(value, primary, rates);
  return (
    <span className="price" title={`${formatPrice(value)} ${unitLabel(primary)}`}>
      {formatPrice(u.amount)} <span className={`unit unit-${u.currency}`}>{unitLabel(u.currency)}</span>
    </span>
  );
}

export function Change({ pct }: { pct?: number }) {
  if (pct === undefined || !Number.isFinite(pct)) return <span className="muted">–</span>;
  const cls = pct > 0.5 ? "up" : pct < -0.5 ? "down" : "muted";
  return <span className={cls}>{pct > 0 ? "+" : ""}{pct.toFixed(1)}%</span>;
}

export function Sparkline({ data, width = 72, height = 20, up }: { data: (number | null)[]; width?: number; height?: number; up?: boolean }) {
  const pts = data.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return <svg width={width} height={height} />;
  const ys = pts.map((p) => p[1]);
  const min = Math.min(...ys), max = Math.max(...ys);
  const span = max - min || 1;
  const n = Math.max(1, data.length - 1);
  const d = pts
    .map(([i, v], k) => `${k ? "L" : "M"}${((i / n) * (width - 2) + 1).toFixed(1)},${(height - 1 - ((v - min) / span) * (height - 2)).toFixed(1)}`)
    .join(" ");
  // colour follows the reported change when given, otherwise first vs last point
  const rising = up ?? ys[ys.length - 1] >= ys[0];
  return (
    <svg width={width} height={height} className="spark" aria-hidden>
      <path d={d} fill="none" stroke={rising ? "var(--up)" : "var(--down)"} strokeWidth="1.5" />
    </svg>
  );
}

/** The same price in every reference currency, e.g. on the price-check card. */
export function AllUnits({ value, rates }: { value: number; rates: Record<string, number> }) {
  return (
    <div className="allunits">
      {(["divine", "chaos", "exalted"] as const).filter((c) => rates[c] !== undefined).map((c) => (
        <span key={c}>{formatPrice(value * rates[c])} <span className={`unit unit-${c}`}>{unitLabel(c)}</span></span>
      ))}
    </div>
  );
}
