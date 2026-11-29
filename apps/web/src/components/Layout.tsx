import { DISCLAIMER } from "../disclaimer";
import { NavLink, Outlet } from "react-router-dom";
import { useLeague } from "../hooks";

export function Layout() {
  const { leagues, league, setLeague, error } = useLeague();
  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand">
          <img src="/favicon.svg" alt="" width={26} height={26} /> POE Navigator
        </NavLink>
        <nav>
          <NavLink to="/" end>Economy</NavLink>
          <NavLink to="/price-check">Price check</NavLink>
          <NavLink to="/heatmap">Heatmap</NavLink>
          <NavLink to="/flipping">Flipping</NavLink>
          <NavLink to="/invest">Invest</NavLink>
          <NavLink to="/stash">Stash</NavLink>
          <NavLink to="/build">Build</NavLink>
          <NavLink to="/craft">Craft</NavLink>
          <NavLink to="/campaign">Campaign</NavLink>
          <NavLink to="/atlas">Atlas</NavLink>
          <NavLink to="/regex">Regex</NavLink>
          <NavLink to="/loot-filter">Loot filter</NavLink>
        </nav>
        <label className="league">
          League
          <select value={league} onChange={(e) => setLeague(e.target.value)}>
            {leagues.map((l) => (
              <option key={l.slug} value={l.name}>{l.name}</option>
            ))}
          </select>
        </label>
      </header>
      {error && <div className="banner error">Couldn't load leagues: {error}</div>}
      <main>
        <Outlet />
      </main>
      <footer>
        <p>Prices from poe.ninja. Build data from Path of Building Community. {DISCLAIMER[0]}</p>
        <p>{DISCLAIMER[1]}</p>
      </footer>
    </div>
  );
}
