// Campaign route: acts → zones → steps, plus the logic that follows the player through it
// using the zone names the game writes to its log.

export type SegKind = "t" | "b" | "npc" | "boss" | "loc" | "item" | "opt" | "reward";
export interface Seg {
  k: SegKind;
  s: string;
  /** reward kind: gem, perm, plain, optional, craft, asc, map, choice, frag, quest */
  v?: string;
}
export interface CampaignStep {
  k: "step";
  id: string;
  opt?: boolean;
  segs: Seg[];
}
export interface CampaignNote {
  k: "note";
  /** tip, warning, change, cue, league, success */
  type: string;
  label?: string;
  league?: string;
  segs: Seg[];
}
export type CampaignItem = CampaignStep | CampaignNote;
export interface CampaignZone {
  id: string;
  name: string;
  lvl?: string;
  tags?: string[];
  danger?: boolean;
  town?: boolean;
  waypoint?: boolean;
  /** a milestone shown above this zone, e.g. "Ascend at Lvl 28" */
  phase?: string;
  items: CampaignItem[];
}
export interface CampaignAct {
  id: string;
  num?: string;
  title: string;
  levels?: string;
  rewards: string[];
  notes: { title: string; items: Seg[][] }[];
  zones: CampaignZone[];
}
export interface CampaignData {
  source: { name: string; url: string; site: string; license: string; copyright: string; commit: string };
  acts: CampaignAct[];
}

export interface ZonePos {
  act: number;
  zone: number;
}

export const isStep = (i: CampaignItem): i is CampaignStep => i.k === "step";
export const segText = (segs: Seg[]) => segs.map((s) => s.s).join("");

/** "The Grelwood (Return)" → "grelwood"; "Clearfell Encampment (End of Act)" → "clearfell encampment" */
export function zoneKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/\s+—\s+hideout$/, "")
    .replace(/^interlude [\d.]+ —\s*/, "")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/^the /, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Names a guide zone answers to: its own, plus the parts of "Ogham, The Refuge" style names. */
function zoneNames(z: CampaignZone): string[] {
  const k = zoneKey(z.name);
  return [k, ...k.split(/\s*,\s*/).map((p) => p.replace(/^the /, ""))].filter(Boolean);
}

/**
 * Which guide zone the player is in after entering `entered` (as the log names it). Prefers the
 * first matching zone at or after `from`, so repeat visits to a town move forward through the
 * route instead of jumping back to the first visit. Returns undefined for unknown areas
 * (hideouts, maps), so the guide stays where it was.
 */
export function locateZone(data: CampaignData, entered: string, from?: ZonePos): ZonePos | undefined {
  const key = zoneKey(entered);
  if (!key) return undefined;
  const flat: ZonePos[] = [];
  data.acts.forEach((a, ai) => a.zones.forEach((_, zi) => flat.push({ act: ai, zone: zi })));
  const matches = (p: ZonePos) => zoneNames(data.acts[p.act].zones[p.zone]).includes(key);
  const start = from ? flat.findIndex((p) => p.act === from.act && p.zone === from.zone) : -1;
  if (start >= 0) {
    // staying in the same zone (or a town revisit right behind us) doesn't move the guide
    if (matches(flat[start])) return flat[start];
    for (let i = start + 1; i < flat.length; i++) if (matches(flat[i])) return flat[i];
    // going back to an earlier zone (e.g. a town between two visits): nearest one behind us
    for (let i = start - 1; i >= 0; i--) if (matches(flat[i])) return flat[i];
    return undefined;
  }
  return flat.find(matches);
}

/** Lowest number in a level range like "12–13" or "33+". */
export function zoneLevel(z: CampaignZone): number | undefined {
  const m = /(\d+)/.exec(z.lvl ?? "");
  return m ? Number(m[1]) : undefined;
}

export type LevelAdvice = { kind: "ok" | "over" | "under"; text: string };

/**
 * PoE's experience penalty starts when the gap between your level and the area's is more than
 * 3 + level/16. Under-levelled is also the usual reason a zone suddenly feels too hard.
 */
export function levelAdvice(charLevel: number, areaLevel: number): LevelAdvice {
  const safe = 3 + Math.floor(charLevel / 16);
  const gap = charLevel - areaLevel;
  if (gap > safe) return { kind: "over", text: `You're ${gap} levels above this area, so you get less experience. Move on.` };
  if (-gap > safe) return { kind: "under", text: `You're ${-gap} levels below this area. Expect it to hit hard, and less experience.` };
  return { kind: "ok", text: gap === 0 ? "Right on level for this area." : `${Math.abs(gap)} level${Math.abs(gap) === 1 ? "" : "s"} ${gap > 0 ? "above" : "below"} the area: fine.` };
}

const isPermanent = (s: Seg) => s.k === "reward" && (s.v === "perm" || s.v === "asc" || s.v === "choice" || (s.v !== "gem" && /^\+\d/.test(s.s)));

export interface RewardStep {
  act: number;
  zone: number;
  step: CampaignStep;
  rewards: string[];
}

/** Steps that give a permanent or one-off reward (skill points, resistances, spirit, ascendancy…). */
export function rewardSteps(data: CampaignData): RewardStep[] {
  const out: RewardStep[] = [];
  data.acts.forEach((a, ai) =>
    a.zones.forEach((z, zi) =>
      z.items.forEach((i) => {
        if (!isStep(i)) return;
        const rewards = i.segs.filter(isPermanent).map((s) => s.s);
        if (rewards.length) out.push({ act: ai, zone: zi, step: i, rewards });
      }),
    ),
  );
  return out;
}

/** Adds up "+2 Skill Points", "+10% Cold Res", "+30 Spirit" style rewards. */
export function tallyRewards(rewards: string[]): { label: string; value: number; unit: string }[] {
  const sum = new Map<string, { value: number; unit: string }>();
  for (const r of rewards) {
    const m = /^\+(\d+)(%?)\s+(.+)$/.exec(r.trim());
    if (!m) continue;
    let label = m[3].replace(/\(.*?\)/g, "").replace(/\s+\+\s.*$/, "").replace(/\bMax\b/, "Maximum").trim().replace(/\bRes$/, "Resistance").replace(/\bSP\b/, "Skill Points").replace(/\bSkill Point\b/, "Skill Points");
    if (/weapon set/i.test(label)) label = "Weapon Set Skill Points";
    const key = `${label}|${m[2]}`;
    const cur = sum.get(key) ?? { value: 0, unit: m[2] };
    cur.value += Number(m[1]);
    sum.set(key, cur);
  }
  return [...sum].map(([key, v]) => ({ label: key.split("|")[0], ...v })).sort((a, b) => b.value - a.value);
}

// ---- run timer: act splits from the times you first enter each act ----

export interface RunSplit {
  act: number;
  /** ms since the run started when you first reached this act */
  at: number;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}
