// Shared by the data scripts: reads the Lua table literals in Path of Building's data exports.

// ---- a small parser for the Lua table literals these files contain ----
export function parseLua(src) {
  let i = 0;
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith("--", i)) { while (i < src.length && src[i] !== "\n") i++; continue; }
      return;
    }
  };
  const str = () => {
    const q = src[i++];
    let out = "";
    while (src[i] !== q) {
      if (src[i] === "\\") { const n = src[i + 1]; out += n === "n" ? "\n" : n; i += 2; } else out += src[i++];
    }
    i++;
    return out;
  };
  const value = () => {
    ws();
    const c = src[i];
    if (c === "{") return table();
    if (c === '"' || c === "'") return str();
    const m = /^(-?\d+(?:\.\d+)?(?:e-?\d+)?|true|false|nil)/.exec(src.slice(i, i + 40));
    if (!m) throw new Error(`unexpected ${src.slice(i, i + 30)}`);
    i += m[0].length;
    return m[0] === "true" ? true : m[0] === "false" ? false : m[0] === "nil" ? null : Number(m[0]);
  };
  const table = () => {
    i++; // {
    const obj = {};
    const arr = [];
    for (;;) {
      ws();
      if (src[i] === "}") { i++; break; }
      let key;
      if (src[i] === "[") {
        i++;
        key = value();
        ws(); i++; // ]
        ws(); i++; // =
      } else {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(src.slice(i, i + 80));
        if (m) { key = m[1]; i += m[0].length; }
      }
      const v = value();
      if (key === undefined) arr.push(v); else obj[key] = v;
      ws();
      if (src[i] === "," || src[i] === ";") i++;
    }
    if (!Object.keys(obj).length) return arr;
    if (arr.length) obj._ = arr;
    return obj;
  };
  return { value, at: (re) => { const m = re.exec(src.slice(i)); if (m) i += m.index + m[0].length; return !!m; }, more: () => (ws(), i < src.length) };
}

export function parseReturnTable(src) {
  const p = parseLua(src);
  p.at(/return\s*/);
  return p.value();
}

export function parseBases(src) {
  const out = {};
  // each entry is itemBases["Name"] = { … }
  const re = /itemBases\["([^"]+)"\]\s*=\s*/g;
  let mm;
  while ((mm = re.exec(src))) {
    const q = parseLua(src.slice(mm.index + mm[0].length));
    out[mm[1]] = q.value();
  }
  return out;
}
