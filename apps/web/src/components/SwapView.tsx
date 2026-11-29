// "If you wear this instead": every stat that changes when an item replaces what the build has.
// Used on the Build page and in the Ctrl+Shift+C popup over the game.

import { useMemo, useState } from "react";
import { compareSwap, gearFromClipboard, parseItemText, type BaseTable, type PobBuild, type SwapRow } from "@poe-nav/core";

export const fmtNum = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
};

function Delta({ r }: { r: SwapRow }) {
  const d = r.after - r.before;
  if (Math.abs(d) < 0.05) return <span className="muted">no change</span>;
  const good = r.higherBetter ? d > 0 : d < 0;
  const pct = r.unit === "" && r.before ? ` (${d > 0 ? "+" : ""}${((d / r.before) * 100).toFixed(Math.abs(d / r.before) < 0.1 ? 1 : 0)}%)` : "";
  return (
    <span className={good ? "up" : "down"}>
      {d > 0 ? "+" : ""}{fmtNum(d)}{r.unit}{pct}
    </span>
  );
}

const GROUPS: [SwapRow["group"], string][] = [["offence", "Offence"], ["defence", "Defence"], ["attributes", "Attributes"], ["other", "Other"]];

export function SwapView({ build, text, bases, compact }: { build: PobBuild; text: string; bases: BaseTable; compact?: boolean }) {
  const parsed = useMemo(() => (text.trim() ? parseItemText(text) : undefined), [text]);
  const item = useMemo(() => (parsed ? gearFromClipboard(parsed, bases) : undefined), [parsed, bases]);
  const [slot, setSlot] = useState<string>();
  const result = useMemo(() => (item ? compareSwap(build, item, bases, slot) : undefined), [build, item, bases, slot]);
  const [allRows, setAllRows] = useState(false);
  if (!text.trim()) return null;
  if (!parsed || !item || !result) return <div className="banner warn">That doesn't look like item text copied from the game.</div>;
  const rows = allRows || !compact ? result.rows : result.rows.filter((r) => r.after !== r.before);
  return (
    <div className={`swap ${compact ? "swap-compact" : ""}`}>
      <div className="swap-head">
        <div className={`pc-name rarity-${item.rarity.toLowerCase()}`}>
          {item.name}
          {item.baseType !== item.name && <div className="pc-base">{item.baseType}</div>}
        </div>
        {result.slots.length > 1 && (
          <div className="seg">
            {result.slots.map((s) => (
              <button key={s} className={s === result.slot ? "active" : ""} onClick={() => setSlot(s)}>{s}</button>
            ))}
          </div>
        )}
      </div>
      {result.slot && (
        <div className="muted small">
          {result.replaced.length ? <>Replaces {result.replaced.map((r) => `${r.name} (${r.slot})`).join(" and ")}</> : <>Goes in {result.slot}</>}
        </div>
      )}
      {result.warnings.length > 0 && (
        <ul className="swap-warn">
          {result.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      {GROUPS.map(([g, label]) => {
        const list = rows.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <div key={g} className="swap-group">
            {!compact && <h4>{label}</h4>}
            <table className="swap-table">
              <tbody>
                {list.map((r) => (
                  <tr key={r.key}>
                    <td>{r.label}{r.estimate && <span className="muted" title="Estimated: PoB's number plus the change, using the passive tree's % increased. Check in Path of Building for the exact value."> ≈</span>}</td>
                    <td className="num muted">{fmtNum(r.before)}{r.unit}</td>
                    <td className="num">{fmtNum(r.after)}{r.unit}</td>
                    <td className="num"><Delta r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      {result.weapon && (
        <div className="muted small">
          Weapon: {fmtNum(result.weapon.before.total)} → {fmtNum(result.weapon.after.total)} DPS
          {" "}(physical {fmtNum(result.weapon.after.phys)}, elemental {fmtNum(result.weapon.after.ele)}{result.weapon.after.chaos ? `, chaos ${fmtNum(result.weapon.after.chaos)}` : ""};
          {" "}{result.weapon.afterAps} attacks/s, {result.weapon.afterCrit}% crit)
        </div>
      )}
      {result.mods.length > 0 && (
        <div className="swap-group">
          {!compact && <h4>Other mods</h4>}
          <ul className="swap-mods">
            {result.mods.map((m, i) => (
              <li key={i} className={`swap-${m.kind}`}>
                {m.kind === "gained" ? "+ " : m.kind === "lost" ? "− " : "~ "}
                {m.text}
                {m.was && <span className="muted"> (was {m.was})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {compact && result.rows.length !== rows.length && (
        <button className="linkish small" onClick={() => setAllRows(true)}>Show unchanged totals</button>
      )}
      <div className="muted small swap-note">
        ≈ marks estimates from the numbers Path of Building saved with the build. Damage mods are listed, not simulated; for exact DPS, check in PoB.
      </div>
    </div>
  );
}
