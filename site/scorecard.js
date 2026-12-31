import {band, bandIcon, ferryTag, ferryWhere, h, islandOf, longName, pct, routeOrder, routeTitle} from "./lib.js";
import {routeSummary} from "./map.js";

// The route scorecard beside the home page's map: one row per route,
// worst first (routes with too few departures timed last), each a link to the
// route with its band's shape and color, its share and a bar, and filters for
// the island, the ferry links and the routes under 60%. Pointing at a row
// calls `highlight(id)`, and leaving it `highlight(null)`, so a map can show
// the same route. `ferry` is lib.js ferryRoutes(); `hrefFor(id)` the link.
export function routeScorecard(mapData, recent, {ferry, hrefFor, highlight = () => {}, title = "Route scorecard", level = 3}) {
  const stats = r => recent?.routes?.[r.route_id];
  const key = r => {
    const st = stats(r);
    return band(st?.on_time_share_of_observed, st?.observed).key === "none" ? 2 : st.on_time_share_of_observed;
  };
  const sorted = [...mapData.routes].sort((a, b) => key(a) - key(b) || routeOrder(a, b));
  const rows = sorted.map(r => {
    const st = stats(r);
    const terminals = ferry?.get(r.route_id);
    const b = band(st?.on_time_share_of_observed, st?.observed);
    const a = h("a", {href: hrefFor(r.route_id), class: "score-link", "aria-label": `${routeTitle(r)}: ${routeSummary(st)}${terminals ? `. Stops ${ferryWhere(terminals)}` : ""}`},
      bandIcon(b), r.short_name || longName(r.long_name) || r.route_id,
      ferryTag(terminals, {iconOnly: true}));
    const value = b.key === "none" ? "too few timed" : pct(st.on_time_share_of_observed);
    const li = h("li", {class: `score-row band-${b.key}`, "data-route": r.route_id, "data-island": islandOf(r),
                        "data-ferry": terminals ? "yes" : "no", "data-under60": b.key === "critical" ? "yes" : "no"},
      a, h("span", {class: "score-name"}, r.short_name ? longName(r.long_name) || "" : ""),
      h("span", {class: "score-value"}, value),
      h("span", {class: "score-bar", "aria-hidden": "true"},
        h("span", {style: `width:${b.key === "none" ? 0 : 100 * st.on_time_share_of_observed}%`})));
    for (const on of ["mouseenter", "focusin"]) li.addEventListener(on, () => highlight(r.route_id));
    for (const off of ["mouseleave", "focusout"]) li.addEventListener(off, () => highlight(null));
    return li;
  });
  const shown = h("span", {class: "score-count", role: "status"}, `${rows.length} routes showing`);
  const filters = [["all", "All routes"], ["Whidbey", "Whidbey"], ["Camano", "Camano"], ["ferry", "Ferry links"], ["under60", "Under 60%"]];
  const keep = (li, f) => f === "all" || li.dataset.island === f || (f === "ferry" && li.dataset.ferry === "yes") || (f === "under60" && li.dataset.under60 === "yes");
  const buttons = filters.map(([f, text]) => {
    const btn = h("button", {type: "button", class: "chip", "aria-pressed": f === "all" ? "true" : "false", "data-filter": f}, text);
    btn.addEventListener("click", () => {
      for (const other of buttons) other.setAttribute("aria-pressed", other === btn ? "true" : "false");
      let n = 0;
      for (const li of rows) { li.hidden = !keep(li, f); n += !li.hidden; }
      shown.textContent = `${n} ${n === 1 ? "route" : "routes"} showing`;
    });
    return btn;
  });
  const id = `scorecard-title-${Math.random().toString(36).slice(2, 8)}`;
  return h("section", {class: "card scorecard", "aria-labelledby": id},
    h("div", {class: "scorecard-head"}, h(`h${level}`, {id, class: "card-title"}, title), shown),
    h("div", {class: "chips", role: "group", "aria-label": "Show routes"}, ...buttons),
    h("nav", {class: "route-links", "aria-label": "Routes"}, h("ul", {}, ...rows)));
}
