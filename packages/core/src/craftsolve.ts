// Exact best-route solver for a crafting goal.
//
// Instead of rolling thousands of items, this describes an item only by what matters for the goal:
// its rarity, whether each wanted mod is there (or blocked by a lower tier of the same mod), and how
// many other prefixes and suffixes it has. Over those states, every currency's outcome odds can be
// written down exactly (given the mod weights), and value iteration finds, for every state, the
// action with the lowest expected total cost to finish, including starting over on a new base.
//
// Simplifications, stated in the UI: the "other" mods are treated as an average of the remaining
// groups; fractured, desecrated and essence mods, and the Homogenising and Whittling omens, are
// left out (the simulator still handles them).

import { Crafter, actionCurrency, hasTarget, type Action, type ActionKind, type CraftItem, type CurrencyTier, type PoolMod, type Target } from "./crafting.ts";

/** 0 missing, 1 on the item at a wanted tier, 2 blocked: the same mod at a worse tier */
type TState = 0 | 1 | 2;

interface State {
  r: 0 | 1 | 2; // normal, magic, rare
  t: TState[];
  f: { P: number; S: number }; // other mods
}

const MIN_LEVEL: Partial<Record<ActionKind, [number, number]>> = {
  transmute: [55, 70], augment: [55, 70], regal: [35, 50], exalt: [35, 50], chaos: [35, 50],
};

export interface SolverAction extends Action {
  /** start over on a fresh base */
  reset?: boolean;
}

export interface SolveResult {
  /** expected cost (div) to finish from the current item, following the best policy */
  fromHere: number;
  /** expected cost from a fresh base */
  fromFresh: number;
  /** best next action from the current item (undefined when already done or impossible) */
  next?: SolverAction;
  /** average count of each currency the best policy uses from here */
  avgUsed: Record<string, number>;
  /** typical sequence of steps: most likely path under the policy */
  path: { action: SolverAction; label: string }[];
  /** costs of simulated runs of the policy, sorted (for percentiles) */
  costs: number[];
  states: number;
  /** currencies left out because they have no price */
  unpriced: string[];
}

type Dist = Map<string, number>;

export function solveGoal(
  c: Crafter,
  item: CraftItem,
  targets: Target[],
  opts: { need?: number; prices: Record<string, number>; baseCost?: number; omens?: boolean; tiers?: boolean; runs?: number } = { prices: {} },
): SolveResult | undefined {
  if (!targets.length || targets.length > 6) return undefined;
  const need = Math.min(opts.need ?? targets.length, targets.length);
  const prices = opts.prices;
  const baseCost = Math.max(opts.baseCost ?? 0, 1e-6);
  const fresh: CraftItem = { base: item.base, ilvl: item.ilvl, rarity: "Normal", mods: [] };
  const pool = c.pool(fresh);
  const tGroups = new Set(targets.map((t) => `${t.affix}:${t.group}`));

  // weights, per minimum level, split into wanted tiers / worse tiers / everything else
  const weightsAt = (minLevel: number) => {
    const ok = (p: PoolMod) => p.def.l >= minLevel;
    const hit = targets.map((t) => pool.filter((p) => ok(p) && p.def.g === t.group && p.def.t === t.affix && p.tier <= t.maxTier).reduce((a, p) => a + p.weight, 0));
    const low = targets.map((t) => pool.filter((p) => ok(p) && p.def.g === t.group && p.def.t === t.affix && p.tier > t.maxTier).reduce((a, p) => a + p.weight, 0));
    const fill = { P: 0, S: 0 }, groups = { P: new Set<string>(), S: new Set<string>() };
    for (const p of pool) {
      if (!ok(p) || tGroups.has(`${p.def.t}:${p.def.g}`)) continue;
      fill[p.def.t!] += p.weight;
      groups[p.def.t!].add(p.def.g);
    }
    return { hit, low, fill, nGroups: { P: groups.P.size, S: groups.S.size } };
  };
  const W = new Map<number, ReturnType<typeof weightsAt>>();
  const weights = (ml: number) => W.get(ml) ?? (W.set(ml, weightsAt(ml)), W.get(ml)!);

  const key = (s: State) => `${s.r}|${s.t.join("")}|${s.f.P}${s.f.S}`;
  const parse = (k: string): State => {
    const [r, t, f] = k.split("|");
    return { r: Number(r) as State["r"], t: [...t].map(Number) as TState[], f: { P: Number(f[0]), S: Number(f[1]) } };
  };
  const count = (s: State, side: "P" | "S") => s.f[side] + targets.filter((t, i) => t.affix === side && s.t[i] !== 0).length;
  const done = (s: State) => s.t.filter((x) => x === 1).length >= need;
  const max = (s: State) => [0, 1, 3][s.r];

  // one random mod added (optionally only on one side), as a distribution over next states
  const addOne = (s: State, ml: number, side?: "P" | "S"): Dist | undefined => {
    const w = weights(ml);
    const out: [State, number][] = [];
    for (const sd of ["P", "S"] as const) {
      if (side && side !== sd) continue;
      if (count(s, sd) >= max(s)) continue;
      targets.forEach((t, i) => {
        if (t.affix !== sd || s.t[i] !== 0) return;
        if (w.hit[i] > 0) out.push([{ ...s, t: s.t.map((x, k) => (k === i ? 1 : x)) as TState[] }, w.hit[i]]);
        if (w.low[i] > 0) out.push([{ ...s, t: s.t.map((x, k) => (k === i ? 2 : x)) as TState[] }, w.low[i]]);
      });
      const n = w.nGroups[sd];
      const fw = n ? (w.fill[sd] * Math.max(0, n - s.f[sd])) / n : 0;
      if (fw > 0) out.push([{ ...s, f: { ...s.f, [sd]: s.f[sd] + 1 } }, fw]);
    }
    const total = out.reduce((a, [, x]) => a + x, 0);
    if (!total) return undefined;
    const d: Dist = new Map();
    for (const [st, x] of out) d.set(key(st), (d.get(key(st)) ?? 0) + x / total);
    return d;
  };
  // one random mod removed (optionally only on one side)
  const removeOne = (s: State, side?: "P" | "S"): Dist | undefined => {
    const out: [State, number][] = [];
    for (const sd of ["P", "S"] as const) {
      if (side && side !== sd) continue;
      if (s.f[sd] > 0) out.push([{ ...s, f: { ...s.f, [sd]: s.f[sd] - 1 } }, s.f[sd]]);
      targets.forEach((t, i) => {
        if (t.affix === sd && s.t[i] !== 0) out.push([{ ...s, t: s.t.map((x, k) => (k === i ? 0 : x)) as TState[] }, 1]);
      });
    }
    const total = out.reduce((a, [, x]) => a + x, 0);
    if (!total) return undefined;
    const d: Dist = new Map();
    for (const [st, x] of out) d.set(key(st), (d.get(key(st)) ?? 0) + x / total);
    return d;
  };
  const then = (d: Dist, f: (s: State) => Dist | undefined): Dist | undefined => {
    const out: Dist = new Map();
    for (const [k, p] of d) {
      const n = f(parse(k));
      if (!n) { out.set(k, (out.get(k) ?? 0) + p); continue; }
      for (const [k2, q] of n) out.set(k2, (out.get(k2) ?? 0) + p * q);
    }
    return out;
  };
  const withRarity = (s: State, r: State["r"]): State => ({ ...s, r });

  // the actions to consider
  const tiers: CurrencyTier[] = opts.tiers === false ? [""] : ["", "Greater", "Perfect"];
  const acts: SolverAction[] = [];
  for (const tr of tiers) {
    for (const k of ["transmute", "augment", "regal", "exalt", "chaos"] as const) acts.push({ kind: k, tier: tr || undefined });
  }
  acts.push({ kind: "alchemy" }, { kind: "annul" });
  if (opts.omens !== false) {
    acts.push(
      { kind: "regal", omens: ["Omen of Sinistral Coronation"] }, { kind: "regal", omens: ["Omen of Dextral Coronation"] },
      { kind: "exalt", omens: ["Omen of Sinistral Exaltation"] }, { kind: "exalt", omens: ["Omen of Dextral Exaltation"] },
      { kind: "exalt", omens: ["Omen of Greater Exaltation"] },
      { kind: "chaos", omens: ["Omen of Sinistral Erasure"] }, { kind: "chaos", omens: ["Omen of Dextral Erasure"] },
      { kind: "annul", omens: ["Omen of Sinistral Annulment"] }, { kind: "annul", omens: ["Omen of Dextral Annulment"] },
      { kind: "alchemy", omens: ["Omen of Sinistral Alchemy"] }, { kind: "alchemy", omens: ["Omen of Dextral Alchemy"] },
    );
  }
  acts.push({ kind: "transmute", reset: true });
  const unpriced = new Set<string>();
  const priceOf = (a: SolverAction): number | undefined => {
    if (a.reset) return baseCost;
    let sum = 0;
    for (const k of [actionCurrency(a), ...(a.omens ?? [])]) {
      if (!k) continue;
      if (prices[k] === undefined) { unpriced.add(k); return undefined; }
      sum += prices[k];
    }
    return Math.max(sum, 1e-6);
  };
  const usable = acts.filter((a) => priceOf(a) !== undefined);

  const side = (a: Action, sin: string, dex: string): "P" | "S" | undefined => (a.omens?.includes(sin) ? "P" : a.omens?.includes(dex) ? "S" : undefined);
  const ml = (a: Action) => (a.tier && MIN_LEVEL[a.kind] ? MIN_LEVEL[a.kind]![a.tier === "Greater" ? 0 : 1] : 0);
  const FRESH: State = { r: 0, t: targets.map(() => 0 as TState), f: { P: 0, S: 0 } };
  const total = (s: State) => count(s, "P") + count(s, "S");

  const transition = (s: State, a: SolverAction): Dist | undefined => {
    if (a.reset) return s.r === 0 && total(s) === 0 ? undefined : new Map([[key(FRESH), 1]]);
    switch (a.kind) {
      case "transmute": return s.r === 0 ? addOne(withRarity(s, 1), ml(a)) : undefined;
      case "augment": return s.r === 1 && total(s) < 2 ? addOne(s, ml(a)) : undefined;
      case "regal": return s.r === 1 ? addOne(withRarity(s, 2), ml(a), side(a, "Omen of Sinistral Coronation", "Omen of Dextral Coronation")) : undefined;
      case "alchemy": {
        if (s.r !== 0) return undefined;
        const pref = side(a, "Omen of Sinistral Alchemy", "Omen of Dextral Alchemy");
        let d: Dist | undefined = new Map([[key(withRarity(s, 2)), 1]]);
        for (let i = 0; i < 4 && d; i++) d = then(d, (x) => addOne(x, 0, pref && count(x, pref) < 3 ? pref : undefined));
        return d;
      }
      case "exalt": {
        if (s.r !== 2) return undefined;
        const sd = side(a, "Omen of Sinistral Exaltation", "Omen of Dextral Exaltation");
        const first = addOne(s, ml(a), sd);
        if (!first) return undefined;
        return a.omens?.includes("Omen of Greater Exaltation") ? then(first, (x) => addOne(x, ml(a))) : first;
      }
      case "chaos": {
        if (s.r !== 2) return undefined;
        const rem = removeOne(s, side(a, "Omen of Sinistral Erasure", "Omen of Dextral Erasure"));
        return rem ? then(rem, (x) => addOne(x, ml(a))) : undefined;
      }
      case "annul": return s.r !== 0 ? removeOne(s, side(a, "Omen of Sinistral Annulment", "Omen of Dextral Annulment")) : undefined;
      default: return undefined;
    }
  };

  // the current item as a state
  const cur: State = {
    r: item.rarity === "Normal" ? 0 : item.rarity === "Magic" ? 1 : 2,
    t: targets.map((t) => {
      if (hasTarget(c, item, t)) return 1;
      return item.mods.some((m) => c.byId.get(m.id)?.g === t.group && c.byId.get(m.id)?.t === t.affix) ? 2 : 0;
    }) as TState[],
    f: { P: 0, S: 0 },
  };
  for (const m of item.mods) {
    const d = c.byId.get(m.id);
    const af = c.affixOf(m);
    if (af && !(d && tGroups.has(`${d.t}:${d.g}`))) cur.f[af]++;
  }

  // every reachable state and its transitions
  const trans = new Map<string, { a: SolverAction; cost: number; d: Dist }[]>();
  const queue = [key(cur), key(FRESH)];
  while (queue.length) {
    const k = queue.pop()!;
    if (trans.has(k)) continue;
    const s = parse(k);
    const list: { a: SolverAction; cost: number; d: Dist }[] = [];
    if (!done(s)) {
      for (const a of usable) {
        const d = transition(s, a);
        if (!d || (d.size === 1 && d.has(k))) continue;
        list.push({ a, cost: priceOf(a)!, d });
        for (const n of d.keys()) if (!trans.has(n)) queue.push(n);
      }
    }
    trans.set(k, list);
    if (trans.size > 20000) break;
  }

  // Cheapest expected cost to finish. Starting over makes every state lead back to a fresh base,
  // which is a slow loop for plain value iteration, so the cost of a fresh base (X) is solved
  // from outside: for a given X, "start over" is a final step costing baseCost + X, and the
  // inner problem converges quickly (direct self-loops, like a Chaos Orb that changes nothing
  // useful, are solved exactly). Then X is the point where the fresh base costs X itself.
  const fk = key(FRESH);
  const keys = [...trans.keys()];
  const solveInner = (X: number) => {
    const V = new Map<string, number>();
    const pol = new Map<string, SolverAction>();
    for (const k of keys) V.set(k, done(parse(k)) ? 0 : k === fk ? 1e12 : baseCost + X);
    for (let it = 0; it < 4000; it++) {
      let delta = 0;
      for (const k of keys) {
        const list = trans.get(k)!;
        if (!list.length) continue;
        let bv = Infinity, ba: SolverAction | undefined;
        for (const { a, cost, d } of list) {
          let v: number;
          if (a.reset) v = cost + X;
          else {
            let rest = cost, self = 0;
            for (const [n, p] of d) {
              if (n === k) self += p;
              else rest += p * (V.get(n) ?? 1e12);
            }
            v = self < 1 - 1e-12 ? rest / (1 - self) : Infinity;
          }
          if (v < bv) { bv = v; ba = a; }
        }
        const old = V.get(k)!;
        if (bv < old - 1e-15) { delta = Math.max(delta, (old - bv) / Math.max(1e-9, bv)); V.set(k, bv); pol.set(k, ba!); }
      }
      if (delta < 1e-10) break;
    }
    // the policy: the cheapest action in every state, given the settled costs
    for (const k of keys) {
      let bv = Infinity;
      for (const { a, cost, d } of trans.get(k)!) {
        let v = a.reset ? cost + X : cost;
        if (!a.reset) for (const [n, p] of d) v += p * (V.get(n) ?? 1e12);
        if (v < bv - 1e-12) { bv = v; pol.set(k, a); }
      }
    }
    return { V, pol };
  };
  // f(X) = cost of a fresh base when starting over costs X. g(X) = f(X) - X falls as X grows
  // (flat while starting over is always best), so bracket its root and use regula falsi.
  const g = (X: number) => (solveInner(X).V.get(fk) ?? 1e12) - X;
  let lo = 0, glo = g(lo);
  let hi = Math.max(glo, 1e-6) * 2, ghi = g(hi);
  while (ghi > 0 && hi < 1e10) { lo = hi; glo = ghi; hi *= 4; ghi = g(hi); }
  let x1 = hi;
  if (ghi <= 0) {
    let side = 0;
    for (let i = 0; i < 80; i++) {
      x1 = (lo * ghi - hi * glo) / (ghi - glo);
      if (!(x1 > lo && x1 < hi)) x1 = (lo + hi) / 2;
      const gx = g(x1);
      if (Math.abs(gx) <= 1e-9 * Math.max(1e-6, x1) || hi - lo <= 1e-9 * hi) break;
      if (gx > 0) { lo = x1; glo = gx; if (side === 1) ghi /= 2; side = 1; }
      else { hi = x1; ghi = gx; if (side === -1) glo /= 2; side = -1; }
    }
  } else x1 = 1e11;
  const { V, pol: best } = solveInner(x1);
  V.set(fk, Math.min(V.get(fk) ?? 1e12, x1 >= 1e11 ? 1e12 : x1));

  // run the policy on the state model to see what it typically uses
  const runs = opts.runs ?? 2000;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const avg: Record<string, number> = {};
  const costs: number[] = [];
  const sk = key(cur);
  if ((V.get(sk) ?? 1e12) < 1e11) {
    for (let r = 0; r < runs; r++) {
      let k = sk, cost = 0;
      for (let step = 0; step < 20000 && !done(parse(k)); step++) {
        const a = best.get(k);
        if (!a) break;
        const t = trans.get(k)!.find((x) => x.a === a)!;
        cost += t.cost;
        const name = a.reset ? "New base" : actionCurrency(a)!;
        avg[name] = (avg[name] ?? 0) + 1 / runs;
        for (const o of a.omens ?? []) avg[o] = (avg[o] ?? 0) + 1 / runs;
        let x = rnd();
        for (const [n, p] of t.d) { if ((x -= p) <= 0) { k = n; break; } k = n; }
      }
      costs.push(cost);
    }
  }
  costs.sort((a, b) => a - b);

  // the plan when things go right: at each step follow the likeliest outcome that gets a wanted
  // mod (or, if none can, the likeliest outcome), and say when a step is repeated until it hits
  const path: SolveResult["path"] = [];
  const hitsOf = (k: string) => parse(k).t.filter((x) => x === 1).length;
  let k = sk;
  for (let i = 0; i < 12 && !done(parse(k)); i++) {
    const a = best.get(k);
    if (!a) break;
    if (a.reset) {
      if (i === 0) path.push({ action: a, label: "Start over on a new base" });
      k = fk;
      if (i > 0) break;
      continue;
    }
    const d = [...trans.get(k)!.find((x) => x.a === a)!.d.entries()];
    const up = d.filter(([n]) => hitsOf(n) > hitsOf(k)).sort((x, y) => y[1] - x[1]);
    const pick = up[0] ?? d.filter(([n]) => n !== k).sort((x, y) => y[1] - x[1])[0];
    if (!pick) break;
    const pUp = up.reduce((t, [, p]) => t + p, 0);
    path.push({ action: a, label: actionLabelShort(a) + (up.length && pUp < 0.5 ? ` (${(pUp * 100).toFixed(pUp < 0.1 ? 1 : 0)}% to hit; otherwise follow the next advice)` : "") });
    k = pick[0];
  }

  const fromHere = V.get(sk) ?? Infinity;
  return {
    fromHere: fromHere >= 1e11 ? Infinity : fromHere,
    fromFresh: (V.get(key(FRESH)) ?? Infinity) >= 1e11 ? Infinity : V.get(key(FRESH))!,
    next: best.get(sk),
    avgUsed: avg,
    path,
    costs,
    states: trans.size,
    unpriced: [...unpriced],
  };
}

function actionLabelShort(a: SolverAction): string {
  const base = actionCurrency(a) ?? a.kind;
  return a.omens?.length ? `${base} + ${a.omens.map((o) => o.replace(/^Omen of (the )?/, "")).join(", ")}` : base;
}

