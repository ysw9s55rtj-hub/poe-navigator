import { useEffect, useMemo, useState } from "react";
import { formatPrice, parseItemText, priceCheck } from "@poe-nav/core";
import { useAllPrices, useLeague } from "../hooks";
import { TradeSearch } from "../components/TradeSearch";
import { AllUnits, Change, Price, Sparkline } from "../components/Price";

export function PriceCheckPage() {
  const { data, error, loading } = useAllPrices();
  const [text, setText] = useState("");
  const { league } = useLeague();

  // Pasting anywhere on the page fills the box, so Ctrl+C in game then Ctrl+V here just works.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      const t = e.clipboardData?.getData("text");
      if (t) setText(t);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const parsed = useMemo(() => (text.trim() ? parseItemText(text) : undefined), [text]);
  const result = useMemo(() => (parsed && data.length ? priceCheck(parsed, data) : undefined), [parsed, data]);
  const ov = result?.match?.overview ?? data[0];

  return (
    <div className="page single">
      <section className="content pc">
        <p className="intro">
          Hover an item in game, press <kbd>Ctrl</kbd>+<kbd>C</kbd>, then paste it here with <kbd>Ctrl</kbd>+<kbd>V</kbd>.
          Currency, uniques, gems, runes, omens and other stackables are priced from current poe.ninja data. Rares, magic items and anything else open a trade-site search with the mods you pick.
        </p>
        <textarea
          placeholder="Paste item text here"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          spellCheck={false}
        />
        {error && <div className="banner error">{error}</div>}
        {loading && <div className="muted pad">Loading prices…</div>}
        {text.trim() && !parsed && <div className="banner warn">That doesn't look like item text copied from the game.</div>}

        {parsed && (
          <div className="pc-grid">
            <div className="card">
              <div className={`pc-name rarity-${(parsed.rarity ?? "").toLowerCase()}`}>
                {parsed.name}
                {parsed.baseType !== parsed.name && <div className="pc-base">{parsed.baseType}</div>}
              </div>
              <dl>
                {parsed.itemClass && (<><dt>Class</dt><dd>{parsed.itemClass}</dd></>)}
                <dt>Rarity</dt><dd>{parsed.rarity}</dd>
                {parsed.stackSize !== undefined && (<><dt>Stack</dt><dd>{parsed.stackSize}{parsed.maxStackSize ? ` / ${parsed.maxStackSize}` : ""}</dd></>)}
                {parsed.itemLevel !== undefined && (<><dt>Item level</dt><dd>{parsed.itemLevel}</dd></>)}
                {parsed.gemLevel !== undefined && (<><dt>Level</dt><dd>{parsed.gemLevel}</dd></>)}
                {parsed.quality !== undefined && (<><dt>Quality</dt><dd>{parsed.quality}%</dd></>)}
                {parsed.corrupted && (<><dt>State</dt><dd className="down">Corrupted</dd></>)}
              </dl>
              {parsed.mods.length > 0 && (
                <ul className="pc-mods">
                  {parsed.mods.map((m, i) => (
                    <li key={i} className={`mod-${m.kind}`}>{m.text}{m.kind !== "explicit" && <small> ({m.kind})</small>}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card">
              {result?.match && ov ? (
                <>
                  <div className="pc-price">
                    <Price value={result.match.item.value} primary={ov.primary} rates={ov.rates} />
                    <span className="muted"> each</span>
                  </div>
                  <AllUnits value={result.match.item.value} rates={ov.rates} />
                  {parsed.stackSize && parsed.stackSize > 1 && result.total !== undefined && (
                    <div className="pc-total">
                      Stack of {parsed.stackSize}: <Price value={result.total} primary={ov.primary} rates={ov.rates} />
                    </div>
                  )}
                  <div className="pc-trend">
                    <Sparkline up={(result.match.item.change ?? 0) >= 0} data={result.match.item.sparkline} width={160} height={36} /> <Change pct={result.match.item.change} /> over 7 days
                  </div>
                  <div className="muted small">
                    {result.match.item.listings !== undefined
                      ? `${result.match.item.listings} listings`
                      : `traded volume ${formatPrice(result.match.item.volume)}`}
                    {result.match.item.lowConfidence && " · low confidence, so treat this as a rough guide"}
                    {result.match.how === "name" && parsed.rarity === "Unique" && " · matched by name only"}
                  </div>
                  {parsed.corrupted && parsed.rarity === "Unique" && (
                    <div className="banner warn">This price is for the usual roll. A corruption can make it worth a lot more or a lot less.</div>
                  )}
                </>
              ) : (
                result && <div className="muted">{result.reason}</div>
              )}
              {result && (result.trade || parsed.rarity === "Unique") && league && <TradeSearch parsed={parsed} league={league} overviews={data} />}
              {result && result.variants.length > 0 && ov && (
                <>
                  <h4>Other versions</h4>
                  <table className="prices compact">
                    <tbody>
                      {result.variants.slice(0, 6).map((v) => (
                        <tr key={v.item.category + v.item.id}>
                          <td>{v.item.name}{v.item.baseType && <small className="muted"> {v.item.baseType}</small>}</td>
                          <td className="num"><Price value={v.item.value} primary={v.overview.primary} rates={v.overview.rates} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
