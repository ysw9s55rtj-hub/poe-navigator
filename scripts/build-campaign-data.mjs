// Builds apps/web/public/data/campaign-poe2.json, the step-by-step campaign route, from the
// "PoE2 Guide" leveling pages by domistae (https://github.com/domistae/poe2-leveling, MIT licence,
// Copyright (c) 2026 domistae). Their act pages use one consistent markup (zone headers, steps,
// notes), so we turn that into plain data and draw it with our own UI.
//
//   node scripts/build-campaign-data.mjs [commit]
//
// Pass a commit to pin a version; by default it uses the one below.

import { writeFileSync } from "node:fs";

const COMMIT = process.argv[2] ?? "f682e2b99c4a5a4f31882f3674bba4dcefc6ab46";
const BASE = `https://raw.githubusercontent.com/domistae/poe2-leveling/${COMMIT}/`;
const PAGES = [
  { id: "act1", file: "poe2_act1_guide.html" },
  { id: "act2", file: "poe2_act2_guide.html" },
  { id: "act3", file: "poe2_act3_guide.html" },
  { id: "act4", file: "poe2_act4_guide.html" },
  { id: "interludes", file: "poe2_interludes_guide.html" },
];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rarr: "→", larr: "←", mdash: "—", ndash: "–", hellip: "…", times: "×" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m),
  );

// span classes we keep, as segment kinds
const KIND = { npc: "npc", boss: "boss", loc: "loc", item: "item", skip: "opt", "cue-title": "b" };

/** Inline HTML → [{k, s, v?}] with k one of t (text), b (bold), npc, boss, loc, item, opt, reward. */
function segments(html) {
  const out = [];
  const stack = [];
  const push = (s) => {
    if (!s) return;
    s = decode(s).replace(/\s+/g, " ");
    const top = [...stack].reverse().find((x) => x);
    const seg = top ? { ...top, s } : { k: "t", s };
    const last = out[out.length - 1];
    if (last && last.k === seg.k && last.v === seg.v) last.s += s;
    else out.push(seg);
  };
  const re = /<(\/?)(\w+)([^>]*)>|([^<]+)/g;
  let m;
  let skipDepth = 0;
  while ((m = re.exec(html))) {
    if (m[4] !== undefined) {
      if (!skipDepth) push(m[4]);
      continue;
    }
    const [, close, tag, attrs] = m;
    if (tag === "br") { push(" "); continue; }
    if (tag === "svg" || tag === "button") { skipDepth += close ? -1 : 1; continue; }
    if (skipDepth) continue;
    if (close) { stack.pop(); continue; }
    const cls = (/class="([^"]*)"/.exec(attrs)?.[1] ?? "").split(/\s+/);
    let seg = null;
    if (cls.includes("reward-tag")) seg = { k: "reward", v: cls.find((c) => c !== "reward-tag") ?? "plain" };
    else if (cls.includes("icon") || cls.includes("label")) seg = { k: "drop" };
    else {
      const k = cls.map((c) => KIND[c]).find(Boolean);
      if (k) seg = { k };
      else if (tag === "strong" || tag === "b") seg = { k: "b" };
    }
    stack.push(seg);
  }
  const segs = out.filter((s) => s.k !== "drop");
  if (segs.length) {
    segs[0].s = segs[0].s.replace(/^\s+/, "");
    segs[segs.length - 1].s = segs[segs.length - 1].s.replace(/\s+$/, "");
  }
  return segs.filter((s) => s.s);
}

const text = (html) => decode(html.replace(/<svg[\s\S]*?<\/svg>|<button[\s\S]*?<\/button>/g, "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const inner = (chunk) => chunk.replace(/^<(\w+)[^>]*>/, "").replace(/<\/\w+>\s*$/, "");

function parsePage(id, html) {
  const title = text(/<div class="act-title">[\s\S]*?<h1>([\s\S]*?)<\/h1>/.exec(html)[1]);
  const num = /<span class="act-num">([^<]*)<\/span>/.exec(html)?.[1];
  const meta = text(/<span class="act-meta">([\s\S]*?)<\/span>/.exec(html)?.[1] ?? "");
  const levels = /Lvl ([\d–-]+)/.exec(meta)?.[1]?.replace("-", "–");
  const rewardsBlock = /<div class="act-rewards">([\s\S]*?)<span class="act-legend"/.exec(html)?.[1] ?? "";
  const rewards = [...rewardsBlock.matchAll(/<span class="act-chip">([\s\S]*?)<\/span>/g)].map((m) => text(m[1]));

  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>")).replace(/<!--[\s\S]*?-->/g, "");
  const chunks = main.split(/\n(?= {12}<(?:div|details)\b)/).map((c) => c.trim()).filter((c) => /^<(div|details)/.test(c));
  const act = { id, num, title, levels, rewards, notes: [], zones: [] };
  let zone;
  let phase;
  for (const c of chunks) {
    const cls = /^<\w+ class="([^"]*)"/.exec(c)?.[1] ?? "";
    if (cls === "footer-nav") continue;
    if (cls === "info-box") {
      const t = text(/<summary[^>]*>([\s\S]*?)<\/summary>/.exec(c)?.[1] ?? "Notes");
      act.notes.push({ title: t, items: [...c.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => segments(m[1])) });
      continue;
    }
    if (cls === "phase-header") { phase = text(c); continue; }
    if (cls === "zone-header") {
      const head = inner(c.split("\n")[0]);
      const name = text(head.replace(/<span[\s\S]*?<\/span>/g, "")).replace(/\s*⚠$/, "");
      const lvl = text(/<span class="lvl">([^<]*)<\/span>/.exec(head)?.[1] ?? "").replace(/^(Area )?Lvl\s*/, "");
      const tags = [...head.matchAll(/<span class="(?!lvl)([^"]*)">([^<]*)<\/span>/g)].map((m) => text(m[2]));
      zone = {
        id: /id="([^"]+)"/.exec(c)?.[1] ?? name.toLowerCase().replace(/\W+/g, "-"),
        name,
        lvl,
        tags: tags.length ? tags : undefined,
        danger: /⚠/.test(text(head)) || undefined,
        phase,
        items: [],
      };
      phase = undefined;
      act.zones.push(zone);
      continue;
    }
    if (!zone) continue;
    if (cls === "step") {
      const n = /data-step="(\d+)"/.exec(c)[1];
      const content = /<div class="step-content">([\s\S]*)<\/div><\/div>\s*$/.exec(c)?.[1] ?? "";
      const segs = segments(content);
      zone.items.push({ k: "step", id: `${id}-${n}`, opt: segs.some((s) => s.k === "opt") || undefined, segs });
      continue;
    }
    if (cls.startsWith("note")) {
      const type = cls.split(/\s+/)[1] === "warn" ? "warning" : cls.split(/\s+/)[1];
      const label = /<span class="label">([\s\S]*?)<\/span>/.exec(c)?.[1];
      zone.items.push({
        k: "note",
        type,
        label: label ? text(label) : undefined,
        league: /data-league="([^"]+)"/.exec(c)?.[1],
        segs: segments(inner(c)),
      });
    }
  }
  return act;
}

const acts = [];
for (const p of PAGES) {
  const r = await fetch(BASE + p.file);
  if (!r.ok) throw new Error(`${p.file}: ${r.status}`);
  acts.push(parsePage(p.id, await r.text()));
}
const data = {
  source: {
    name: "PoE2 Guide by domistae",
    url: "https://github.com/domistae/poe2-leveling",
    site: "https://domistae.github.io/poe2-leveling/",
    license: "MIT",
    copyright: "Copyright (c) 2026 domistae",
    commit: COMMIT,
  },
  acts,
};
writeFileSync(new URL("../apps/web/public/data/campaign-poe2.json", import.meta.url), JSON.stringify(data));
for (const a of acts) console.log(a.id, a.title, a.levels, `${a.zones.length} zones`, `${a.zones.reduce((n, z) => n + z.items.filter((i) => i.k === "step").length, 0)} steps`);
