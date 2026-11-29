import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { LeagueContext, useLeagueState } from "./hooks";
import { EconomyPage } from "./pages/Economy";
import { HeatmapPage } from "./pages/Heatmap";
import { FlippingPage } from "./pages/Flipping";
import { RegexPage } from "./pages/Regex";
import { PriceCheckPage } from "./pages/PriceCheck";
import { LootFilterPage } from "./pages/LootFilter";
import { InvestPage } from "./pages/Invest";
import { CraftPage } from "./pages/Craft";
import { CampaignPage } from "./pages/Campaign";
import { StashPage } from "./pages/Stash";
import { BuildPage } from "./pages/Build";
import { AtlasPage } from "./pages/Atlas";
import { Overlay } from "./overlay/Overlay";
import "./styles.css";

function App() {
  const league = useLeagueState();
  return (
    <LeagueContext.Provider value={league}>
      <BrowserRouter>
        <Routes>
          <Route path="overlay" element={<Overlay />} />
          <Route element={<Layout />}>
            <Route index element={<EconomyPage />} />
            <Route path="heatmap" element={<HeatmapPage />} />
            <Route path="flipping" element={<FlippingPage />} />
            <Route path="regex" element={<RegexPage />} />
            <Route path="price-check" element={<PriceCheckPage />} />
            <Route path="loot-filter" element={<LootFilterPage />} />
            <Route path="invest" element={<InvestPage />} />
            <Route path="craft" element={<CraftPage />} />
            <Route path="campaign" element={<CampaignPage />} />
            <Route path="stash" element={<StashPage />} />
            <Route path="build" element={<BuildPage />} />
            <Route path="atlas" element={<AtlasPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </LeagueContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Hide item icons that fail to load instead of showing a broken-image box.
document.addEventListener(
  "error",
  (e) => {
    const t = e.target;
    if (t instanceof HTMLImageElement) t.style.visibility = "hidden";
  },
  true,
);
