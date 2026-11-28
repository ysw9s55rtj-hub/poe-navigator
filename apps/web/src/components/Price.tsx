import { bestUnit, formatPrice } from "@poe-nav/core";

const SHORT: Record<string, string> = { divine: "div", exalted: "ex", chaos: "c" };
export const unitLabel = (c: string) => SHORT[c] ?? c;

export function Price({ value, primary, rates }: { value: number; primary: string; rates: Record<string, number> }) {
  const u = bestUnit(value, primary, rates);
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

export function Sparkline({ data, width = 72, height = 20 }: { data: (number | null)[]; width?: number; height?: number }) {
  const pts = data.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return <svg width={width} height={height} />;
  const ys = pts.map((p) => p[1]);
  const min = Math.min(...ys), max = Math.max(...ys);
  const span = max - min || 1;
  const n = Math.max(1, data.length - 1);
  const d = pts
    .map(([i, v], k) => `${k ? "L" : "M"}${((i / n) * (width - 2) + 1).toFixed(1)},${(height - 1 - ((v - min) / span) * (height - 2)).toFixed(1)}`)
    .join(" ");
  const rising = ys[ys.length - 1] >= ys[0];
  return (
    <svg width={width} height={height} className="spark" aria-hidden>
      <path d={d} fill="none" stroke={rising ? "var(--up)" : "var(--down)"} strokeWidth="1.5" />
    </svg>
  );
}
