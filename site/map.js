// Route map: Island Transit's route lines (from its own schedule files,
// maps/*.json on the data branch) on CARTO's muted basemap (OpenStreetMap
// data), drawn with Leaflet.
//
// Each line is colored by its on-time band (lib.js BANDS). Color is never the
// only cue: the key beside the map names the bands, every line names its
// route and its figure when pointed at, and the stops of the picked route are
// drawn in their band's shape.
//
// One map is made per page and kept: it measures its own box, so resizing the
// window or turning a phone neither rebuilds it nor undoes the reader's
// zooming, and `destroy()` takes it down cleanly.

import {MIN_OBSERVED, NO_BAND, band, bandIcon, bandIconHTML, count, esc, ferryTag, ferryWhere, h, islandOf, lateness, longName, pct, plural, routeOrder, routeSub, routeTitle} from "./lib.js";

// CARTO's light and dark basemaps (Positron and Dark Matter): quiet grays that
// let the route colors stand out, with OpenStreetMap's data. Since September
// 25, 2026 CARTO serves them only with a key, else every tile reads "API KEY
// REQUIRED". The key is free (5 million tiles a month) and is meant to sit in
// the page, like the collector's publishable key: it is not a secret.
const CARTO_KEY = "cb1_5jmc_1_f0a2b03ff07d7a3c8d64917d";
const TILES = {
  light: `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}.png?key=${CARTO_KEY}`,
  dark: `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${CARTO_KEY}`,
};
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors ' +
  '&copy; <a href="https://carto.com/attributions">CARTO</a>';
// If CARTO refuses or fails tiles (an outage, a key that no longer works),
// the map switches to OpenStreetMap's own tiles after this many failures, so
// the routes keep a background. OpenStreetMap has no dark style; the map
// stays light after the switch. A watermarked tile loads like any other, so
// only a look at the live map catches that (CLAUDE.md, map tiles).
const FALLBACK_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const FALLBACK_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const FAILED_TILES = 4;
// Quarto marks the dark theme on the body; the map follows it.
const theme = () => (document.body.classList.contains("quarto-dark") ? "dark" : "light");
const LINE = 4, LINE_BOLD = 7, CASING = 7, CASING_BOLD = 10;
// A finger needs a wider target than the eye: an unseen line this wide lies
// over each route and takes the pointing and tapping.
const HIT = 24;

// "67% on time, median 3.2 min late", or why there is no figure.
export function routeSummary(stats) {
  const b = band(stats?.on_time_share_of_observed, stats?.observed);
  return stats && b !== NO_BAND
    ? `${pct(stats.on_time_share_of_observed)} on time, median ${lateness(stats.deviation_s_median)}`
    : `Fewer than ${MIN_OBSERVED} timed, not rated`;
}

function stopSummary(s) {
  return band(s.on_time_share_of_observed, s.observed) === NO_BAND
    ? `${plural(s.observed, "departure")} timed, too few to rate`
    : `${pct(s.on_time_share_of_observed)} on time, median ${lateness(s.deviation_s_median)}`;
}

function routeTip(r, stats) {
  const sub = routeSub(r);
  return `<strong>${esc(routeTitle(r))}</strong>${sub ? `<br>${esc(sub)}` : ""}<br>${esc(routeSummary(stats))}`;
}

// holdTip(layer): the layer's tip stays while the pointer crosses onto it, and
// goes when the pointer has left both for a moment (WCAG 1.4.13, DUE-104).
// One tip at a time. A route's tip opens where the pointer met the line and
// waits there; it moves only when the pointer has gone far along the route.
const TIP_WAIT = 300, TIP_FAR = 140;
let held = null;
// After Escape no tip opens under a pointer that has not moved: the mark or
// the route below the closed tip would put up its own at once.
let hushed = null;
const listen = () => {
  hushed = false;
  addEventListener("keydown", e => { hushed = e.key === "Escape"; }, true);
  addEventListener("pointermove", e => { if (e.movementX || e.movementY) hushed = false; }, true);
};
export function holdTip(layer) {
  if (hushed === null) listen();
  const tip = layer.getTooltip();
  let timer = null, at = null;
  const stay = () => { clearTimeout(timer); timer = null; };
  const go = () => { stay(); timer = setTimeout(() => layer.closeTooltip(), TIP_WAIT); };
  layer.off("mouseout", layer.closeTooltip).off("mousemove", layer._moveTooltip).off("mouseover", layer._openTooltip);
  layer.on("mouseover", e => { stay(); at = e.containerPoint; if (!hushed) layer._openTooltip(e); });
  layer.on("mousemove", e => {
    if (!tip.options.sticky || !tip.isOpen() || !at || e.containerPoint.distanceTo(at) < TIP_FAR) return;
    at = e.containerPoint;
    tip.setLatLng(e.latlng);
  });
  layer.on("mouseout", go);
  layer.on("tooltipopen", () => {
    if (held && held !== layer) held.closeTooltip();
    held = layer;
    const box = tip.getElement();
    if (box) { box.onmouseenter = stay; box.onmouseleave = go; }
  });
  layer.on("tooltipclose", () => { stay(); if (held === layer) held = null; });
  return layer;
}

// drawRouteMap(L, mapData, recent, {onSelect, linkFor, onStop})
//   onStop(stopId)     called when a stop marker of the picked route is pointed
//                      at or focused, and with null when it no longer is
//   plain              draw every line in one neutral color, named but
//                      without figures (a page that draws its own marks)
//   foot               pixels kept free over the credits, for marks near the south end
//   label              the map's name for screen readers
//   onSelect(routeId)  called when a route line is clicked or tapped
//   linkFor(routeId)   if given, a tap on a touch screen opens a small card
//                      with a link to this address instead of calling
//                      onSelect, so a finger resting on the map never leaves
//                      the page by accident
// Returns {node, map, setSelected(id), highlight(id), destroy()}.
export function drawRouteMap(L, mapData, recent, {onSelect = null, linkFor = null, onStop = null, plain = false, label = null, foot = 0} = {}) {
  const node = document.createElement("div");
  node.className = "route-map";
  node.setAttribute("role", "region");
  node.setAttribute("aria-label", label ??
    "Map of Island Transit routes, colored by how often buses were on time. The same figures are listed beside the map.");
  // The box is bounded here, not only in the stylesheet. A page reader that
  // skips stylesheets would otherwise get a box as tall as its contents: each
  // tile makes it taller, a taller map asks for more tiles, and it ends with
  // the whole world requested from OpenStreetMap.
  node.style.height = "var(--map-height, 440px)";
  node.style.overflow = "hidden";

  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Whole zoom levels only: fractional zoom leaves hairline seams between tiles.
  const m = L.map(node, {
    scrollWheelZoom: false, zoomSnap: 1, attributionControl: true,
    zoomAnimation: !calm, fadeAnimation: !calm, markerZoomAnimation: !calm,
    // On a touch screen one finger scrolls the page; two move the map.
    dragging: !L.Browser.mobile, tap: false,
  });
  m.attributionControl.setPrefix(false);

  const [w, s, e, n] = mapData.bbox;
  const all = L.latLngBounds([[s, w], [n, e]]);
  let view = {bounds: all, padding: [8, 8], maxZoom: 12};
  // True once the reader has zoomed or moved the map themselves. From then
  // on a change in the map's size keeps their view instead of refitting.
  let moved = false, fitting = false;
  const fit = () => {
    fitting = true;
    m.fitBounds(view.bounds, {paddingTopLeft: view.padding, paddingBottomRight: [view.padding[0], view.padding[1] + foot], maxZoom: view.maxZoom, animate: false});
    fitting = false;
    moved = false;
  };
  m.on("zoomstart dragstart", () => { if (!fitting) moved = true; });

  const stats = recent?.routes ?? {};
  const layers = {};
  const casing = L.layerGroup().addTo(m);
  const lines = L.layerGroup().addTo(m);
  const hits = L.layerGroup().addTo(m);
  const stopLayer = L.layerGroup().addTo(m);
  let selected = null, hovered = null;

  function restyle() {
    for (const [id, l] of Object.entries(layers)) {
      const bold = id === selected || id === hovered;
      const dim = selected != null && id !== selected && id !== hovered;
      l.line.setStyle({weight: bold ? LINE_BOLD : LINE});
      l.under.setStyle({weight: bold ? CASING_BOLD : CASING});
      l.line.getElement()?.classList.toggle("dim", dim);
      l.under.getElement()?.classList.toggle("dim", dim);
    }
    const top = layers[hovered] ?? layers[selected];
    if (top) {
      top.under.bringToFront();
      top.line.bringToFront();
    }
  }

  // Draw routes with the most trips last, so busy routes sit on top.
  for (const r of [...(mapData.routes ?? [])].sort((a, b) => a.trips - b.trips)) {
    const st = stats[r.route_id];
    const b = plain ? NO_BAND : band(st?.on_time_share_of_observed, st?.observed);
    const latlngs = r.paths.map(p => p.map(([lon, lat]) => [lat, lon]));
    const under = L.polyline(latlngs, {className: "route-casing", weight: CASING, interactive: false});
    const line = L.polyline(latlngs, {className: `route-line band-${b.key}`, weight: LINE, interactive: false});
    const hit = L.polyline(latlngs, {className: "route-hit", weight: HIT, opacity: 0});
    hit.bindTooltip(plain ? `<strong>${esc(routeTitle(r))}</strong>` : routeTip(r, st), {sticky: true, className: "map-tip"});
    holdTip(hit);
    hit.on("mouseover", () => { hovered = r.route_id; restyle(); markScoreRows(r.route_id); });
    hit.on("mouseout", () => { hovered = null; restyle(); markScoreRows(null); });
    hit.on("click", ev => {
      const touch = ev.originalEvent?.pointerType === "touch";
      if (touch && linkFor) {
        hit.closeTooltip();
        L.popup({className: "map-card", closeButton: true, autoPanPadding: [16, 16]})
          .setLatLng(ev.latlng)
          .setContent(`${routeTip(r, st)}<br><a href="${esc(linkFor(r.route_id))}">See ${esc(routeTitle(r))} stop by stop</a>`)
          .openOn(m);
      } else if (onSelect) {
        onSelect(r.route_id);
      }
    });
    under.addTo(casing);
    line.addTo(lines);
    hit.addTo(hits);
    // Not a stop of the Tab key: the route picker and list are the keyboard's way.
    hit.on("add", () => hit.getElement()?.setAttribute("tabindex", "-1"));
    layers[r.route_id] = {line, under, bounds: line.getBounds()};
  }

  // The tiles are added once the map's box has a size (see the end).
  let tiles = null;
  const stopsById = Object.fromEntries((mapData.timepoint_stops ?? []).map(s => [s.stop_id, s]));

  // The picked route's stop markers, by stop id, for highlightStop.
  let markers = {};
  const closeTips = () => m.eachLayer(l => l.closeTooltip?.());
  function setSelected(id) {
    closeTips();
    selected = id != null && layers[id] ? id : null;
    stopLayer.clearLayers();
    markers = {};
    restyle();
    if (selected == null) {
      view = {bounds: all, padding: [8, 8], maxZoom: 12};
      if (tiles) fit();
      return;
    }
    for (const s of stats[selected]?.stops ?? []) {
      const pos = stopsById[s.stop_id];
      if (!pos) continue;
      const b = band(s.on_time_share_of_observed, s.observed);
      // A marker, not a drawn circle: it can take the keyboard focus, and
      // focusing it shows the same tip that pointing at it does.
      const marker = L.marker([pos.lat, pos.lon], {
        icon: L.divIcon({className: "stop-marker", html: bandIconHTML(b, 18), iconSize: [28, 28]}),
        keyboard: true, riseOnHover: true,
      }).bindTooltip(`<strong>${esc(s.name)}</strong><br>${esc(stopSummary(s))}`, {className: "map-tip", direction: "auto", offset: [0, -10]});
      holdTip(marker);
      marker.on("add", () => marker.getElement()?.setAttribute("aria-label", `${s.name}: ${stopSummary(s)}`));
      for (const on of ["mouseover", "focus"]) marker.on(on, () => onStop?.(s.stop_id));
      for (const off of ["mouseout", "blur"]) marker.on(off, () => onStop?.(null));
      marker.addTo(stopLayer);
      markers[s.stop_id] = marker;
    }
    view = {bounds: layers[selected].bounds, padding: [28, 28], maxZoom: 14};
    if (tiles) fit();
  }

  // Make one route stand out without selecting it (a link being pointed at).
  function highlight(id) {
    hovered = id != null && layers[id] ? id : null;
    restyle();
  }

  // Leaflet needs to know the size of its box, and the box has none until the
  // page lays it out. Fit the view the first time the box has a size, and
  // only then add the tiles, so each tile is fetched once.
  //
  // The tiles come from another server. They are added only once the page
  // itself has finished loading, so a slow or silent tile server can never
  // hold up the page's load event (and everything that waits for it); the
  // route lines, which come with the page, are drawn at once.
  //
  // Without Leaflet's stylesheet the tiles would be laid out as a column of
  // pictures, not a map, so none are fetched then.
  const styled = () => getComputedStyle(m.getPane("mapPane")).position === "absolute";
  let size = "", destroyed = false, themeWatch = null;
  // Escape puts the open tip away.
  const gone = new AbortController();
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeTips(); }, {signal: gone.signal});
  const afterLoad = start => {
    if (document.readyState === "complete") start();
    else addEventListener("load", start, {once: true});
  };
  const watcher = new ResizeObserver(() => {
    const now = `${node.clientWidth}x${node.clientHeight}`;
    if (node.clientWidth === 0 || now === size) return;
    size = now;
    m.invalidateSize({animate: false});
    if (!tiles) {
      fit();
      let shown = theme();
      tiles = L.tileLayer(TILES[shown], {maxZoom: 18, attribution: ATTRIBUTION});
      let failed = 0, fellBack = false;
      tiles.on("tileerror", () => {
        if (fellBack || ++failed < FAILED_TILES) return;
        fellBack = true;
        m.attributionControl.removeAttribution(ATTRIBUTION);
        m.attributionControl.addAttribution(FALLBACK_ATTRIBUTION);
        tiles.options.attribution = FALLBACK_ATTRIBUTION;
        tiles.setUrl(FALLBACK_TILES);
      });
      afterLoad(() => { if (!destroyed && styled()) tiles.addTo(m); });
      // The reader can switch themes; the map's tiles switch with the page.
      themeWatch = new MutationObserver(() => {
        if (fellBack || theme() === shown) return;
        shown = theme();
        tiles.setUrl(TILES[shown]);
      });
      themeWatch.observe(document.body, {attributes: true, attributeFilter: ["class"]});
      restyle();
    } else if (!moved) {
      fit();
    }
  });
  watcher.observe(node);

  function destroy() {
    gone.abort();
    destroyed = true;
    watcher.disconnect();
    themeWatch?.disconnect();
    m.remove();
  }

  // Point out one stop of the picked route (its row in the stop chart is
  // being pointed at): its tip opens and its marker grows. null clears it.
  let shown = null;
  function highlightStop(id) {
    if (shown && markers[shown]) {
      markers[shown].closeTooltip();
      markers[shown].getElement()?.classList.remove("stop-on");
    }
    shown = id != null && markers[id] ? id : null;
    if (shown) {
      markers[shown].openTooltip();
      markers[shown].getElement()?.classList.add("stop-on");
    }
  }

  return {node, map: m, setSelected, highlight, highlightStop, destroy};
}

// The route scorecard beside a map (home page and Routes): one row per route,
// worst first (routes with too few departures timed last), each a link to the
// route with its band's shape and color, its share and a bar, and filters for
// the island, the ferry links and the routes under 60%. Pointing at a row
// calls `highlight(id)`, and leaving it `highlight(null)`, so a map can show
// the same route. `ferry` is lib.js ferryRoutes(); `hrefFor(id)` the link.
// The other way round: a route under the pointer on the map marks its row in
// the scorecard beside it (Neon's review, December 2). One map per page, so
// the rows are found by their route id.
export function markScoreRows(id) {
  for (const li of document.querySelectorAll(".score-row[data-route]")) li.classList.toggle("map-on", li.dataset.route === id);
}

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
