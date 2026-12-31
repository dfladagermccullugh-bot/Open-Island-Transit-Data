// The first screen of Routes (Service Atlas P5; Figma 4:4, 4:7, 32:606 to
// 32:1199, 65:1655 to 65:2863, 67:2591 and 79:4615 to 79:4979): which days a
// choice of days covers, a stop's counts on them, and the index of all routes.
import {MIN_OBSERVED, band, count, ferryTag, ferryWhere, h, islandOf, longName, pct, plural, routeOrder, routeTitle} from "./lib.js";
import {routeSummary} from "./map.js";
import {wholeSelect} from "./select.js";

const NAMES = {weekday: "weekday", saturday: "Saturday", sunday: "Sunday"};
const said = (d, options) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {timeZone: "UTC", ...options});
const short = d => said(d, {month: "short", day: "numeric"});

// The days with service that the route figures cover, all and by kind.
export function serviceDays(recent) {
  const out = {all: [], weekday: [], saturday: [], sunday: []}, idle = new Set(recent?.days_without_service ?? []);
  if (!recent?.first_service_date || !recent.last_service_date) return out;
  for (let t = Date.parse(`${recent.first_service_date}T12:00:00Z`); t <= Date.parse(`${recent.last_service_date}T12:00:00Z`); t += 864e5) {
    const date = new Date(t).toISOString().slice(0, 10), week = new Date(t).getUTCDay();
    if (idle.has(date)) continue;
    out.all.push(date);
    out[week === 0 ? "sunday" : week === 6 ? "saturday" : "weekday"].push(date);
  }
  return out;
}

// "One Sunday only: Dec 27" or "4 Sundays, Nov 29 – Dec 20"; nothing when the
// line at the top of the page already says it.
export function dayScope(days, day) {
  const on = days[day] ?? [];
  if (!on.length || on.length === days.all.length) return "";
  return on.length === 1 ? `One ${NAMES[day]} only: ${short(on[0])}` : `${on.length} ${NAMES[day]}s, ${short(on[0])} – ${short(on.at(-1))}`;
}

// Why nothing is counted on the days picked: [title, sentence].
export function noDays(days, day, words, title) {
  const n = days[day]?.length ?? 0;
  if (n) return [`No ${NAMES[day]} departures`, `${title} had nothing scheduled at its timetable stops on the ${n === 1 ? NAMES[day] : `${n} ${words[0] === "W" ? words.toLowerCase() : words}`} in this period.`];
  const [first, last] = [days.all[0], days.all.at(-1)];
  return [`No ${NAMES[day]}s in this period`, first == null ? "" : first === last ? `${short(first)} was a ${said(first, {weekday: "long"})}.` : `It covers ${short(first)} – ${short(last)}.`];
}

// A stop's counts on the days picked: null when nothing was scheduled, and
// undefined when the figures are not kept by day and other days are mixed in.
export function stopOn(view, stop, day) {
  if (day === "all") return stop.scheduled ? stop : null;
  if (stop.by_day_type) return stop.by_day_type[day]?.scheduled ? stop.by_day_type[day] : null;
  const kinds = Object.keys(view?.by_day_type ?? {});
  return kinds.length === 1 && kinds[0] === day ? stop : undefined;
}

const FILTERS = [["all", "All routes and connections"], ["Whidbey", "Whidbey"], ["Camano", "Camano"], ["ferry", "Ferry links"], ["under60", "Under 60%"]];

// Every route in the order of its on-time share, the lowest first; routes
// with too few timed departures follow. quiet(true) takes the accent off the
// map while a choice leaves no route.
export function routeIndex(mapData, recent, {ferry, hrefFor, highlight = () => {}, quiet = () => {}}) {
  const stats = r => recent?.routes?.[r.route_id], share = r => stats(r)?.on_time_share_of_observed;
  const rated = r => band(share(r), stats(r)?.observed).key !== "none";
  const sorted = [...mapData.routes].sort((a, b) => (rated(b) - rated(a)) || (rated(a) ? share(a) - share(b) : 0) || routeOrder(a, b));
  const known = sorted.filter(rated), total = sorted.length;
  const rows = sorted.map(r => {
    const st = stats(r), ok = rated(r), terminals = ferry?.get(r.route_id), name = longName(r.long_name) || r.route_id, mark = ferryTag(terminals, {iconOnly: true});
    const li = h("li", {class: `score-row rx-row band-${band(share(r), st?.observed).key}`, "data-route": r.route_id},
      h("a", {href: hrefFor(r.route_id), class: "score-link", "aria-label": `${routeTitle(r)}${r.short_name ? ` ${name}` : ""}: ${routeSummary(st)}${terminals ? `. Stops ${ferryWhere(terminals)}` : ""}`},
        r.short_name ? h("span", {class: "rx-number"}, r.short_name, mark) : "", " ", h("span", {class: "rx-name"}, name, r.short_name ? "" : mark)),
      h("span", {class: "score-timed"}, st?.scheduled ? [`${count(st.observed)} of ${count(st.scheduled)}`, h("span", {class: "rx-word"}, " timed")] : "No departures scheduled"),
      h("span", {class: "score-value"}, ok ? pct(share(r), 1) : "Not rated"),
      h("span", {class: "score-bar", "aria-hidden": "true"}, h("span", {style: `width:${ok ? 100 * share(r) : 0}%`})));
    li.fits = f => f === "all" || islandOf(r) === f || (f === "ferry" && !!terminals) || (f === "under60" && ok && share(r) < 0.6);
    for (const on of ["mouseenter", "focusin"]) li.addEventListener(on, () => highlight(r.route_id));
    for (const off of ["mouseleave", "focusout"]) li.addEventListener(off, () => highlight(null));
    return li;
  });
  const ul = h("ul", {}, ...rows), shown = h("p", {class: "score-count", role: "status"}), none = h("div", {class: "rx-none"});
  const select = h("select", {id: "route-filter"}, ...FILTERS.map(([f, text]) => h("option", {value: f}, text)));
  const more = h("button", {type: "button", class: "rx-more", "aria-expanded": "false"}, `Show all ${total} routes`, h("span", {"aria-hidden": "true"}, "+"));
  const node = h("section", {class: "rx-index", "aria-label": "Route index"});
  const show = () => {
    const f = select.value, fit = rows.filter(li => (li.hidden = !li.fits(f), !li.hidden)), left = total - known.length;
    ul.style.setProperty("--half", Math.ceil(fit.length / 2));
    node.classList.toggle("filtered", f !== "all");
    quiet(!fit.length);
    shown.textContent = f !== "all" ? `${plural(fit.length, "route")} of ${total}` : `${left ? `${known.length} rated, ${left} not rated` : `${total} routes`} · Lowest on-time share first`;
    if (fit.length) { none.replaceChildren(); return; }
    const reset = h("button", {type: "button", class: "ov-btn ov-ink rt-back"}, `Show all ${total} routes`, h("span", {class: "ov-arrow", "aria-hidden": "true"}, "→"));
    reset.addEventListener("click", () => { select.value = "all"; show(); keep({f: "all"}); select.focus(); });
    none.replaceChildren(h("h2", {}, f === "under60" ? "No rated route is under 60%" : "No routes in this group"),
      h("p", {}, f === "under60" && known.length ? `${plural(known.length, "route")} had at least ${MIN_OBSERVED} timed departures. Their on-time shares ran from ${pct(share(known[0]), 1)} to ${pct(share(known.at(-1)), 1)}.` : ""), reset);
  };
  // The list as it was left is kept in the history entry: its filter, and the
  // route that was opened, which takes the focus back.
  const keep = left => history.replaceState({...history.state, list: left}, ""), left = history.state?.list;
  if (left) select.value = left.f;
  select.addEventListener("change", () => { show(); keep({f: select.value}); });
  ul.addEventListener("click", e => { const li = e.target.closest("li"); if (li && e.target.closest("a")) keep({f: select.value, at: li.dataset.route}); });
  const at = left?.at ? rows.findIndex(li => li.dataset.route === left.at) : -1;
  if (at >= 0) {
    if (at > 5) node.classList.add("open");
    keep({f: left.f});
    requestAnimationFrame(() => setTimeout(() => rows[at].querySelector("a").focus()));
  }
  // A phone and a tablet open on the six lowest (32:606, 32:695).
  more.addEventListener("click", () => { node.classList.add("open"); more.setAttribute("aria-expanded", "true"); rows[6]?.querySelector("a").focus(); });
  if (total <= 6) node.classList.add("open");
  node.append(h("div", {class: "rx-head"}, h("label", {for: "route-filter", class: "visually-hidden"}, "Show routes"), wholeSelect(select), shown),
    h("p", {class: "rx-columns", "aria-hidden": "true"}, ...[0, 1].map(() => h("span", {}, h("span", {}, "Route"), h("span", {}, "Timed"), h("span", {}, "On time")))),
    h("nav", {class: "route-links", "aria-label": "Routes"}, ul), none, more,
    h("div", {class: "rx-foot"}, h("p", {}, "All directions together. Only timed departures count toward the share."), h("a", {href: "methods.html"}, "Methods & limits", h("span", {"aria-hidden": "true"}, " →"))));
  show();
  return node;
}

// A reload, or Back from another page, finds the place it was left at. The page
// is short until its data comes, so the browser alone lands somewhere else. The
// place is kept in the history entry when the scrolling ends, and held until
// the page is still or the reader moves.
export function keepPlace() {
  const y = history.state?.y, ends = ["wheel", "touchstart", "pointerdown", "keydown", "popstate"];
  let holding = y != null && performance.getEntriesByType("navigation")[0]?.type !== "navigate", still;
  addEventListener("scroll", () => {
    clearTimeout(still);
    still = setTimeout(() => { if (!holding) history.replaceState({...history.state, y: Math.round(scrollY)}, ""); }, 200);
  }, {passive: true});
  if (!holding) return;
  const place = () => { if (holding) scrollTo({top: y, behavior: "instant"}); }, watch = new ResizeObserver(place);
  const stop = () => {
    holding = false;
    watch.disconnect();
    // Back between two routes is the browser's own again.
    history.scrollRestoration = "auto";
    for (const e of ends) removeEventListener(e, stop, true);
  };
  history.scrollRestoration = "manual";
  for (const e of ends) addEventListener(e, stop, {capture: true, passive: true});
  addEventListener("pagehide", stop, {once: true});
  watch.observe(document.body);
  const last = () => { requestAnimationFrame(place); setTimeout(stop, 5000); };
  if (document.readyState === "complete") last(); else addEventListener("load", last, {once: true});
}
