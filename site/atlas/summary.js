// The opening screen of a trip story in the Service Atlas: which trip this
// is, the time, where the bus was and how far behind it was. It follows the
// reference design's Replay frames (desk: Figma 4:5, 4:20, 4:21; phone: 4:19).
//
// It is a part of the one view (atlas.js), not a second one. It has no clock,
// no address and no record of its own: it reads the view's story, second and
// stop, and asks the view to change them (`api`). The map under it is the
// view's flat map with the design's own picture, drawn the quiet way
// (relief.js). Everything else of the Atlas is the expanded view, one press
// away: "Open full replay" on a phone, and "Full replay" or "3D model" in the
// trip evidence at a desk.
//
// What the screen shows of a time: hours and minutes ("9:22 am"). The exact
// second is in the clock's own name for a screen reader, in the trip
// evidence, in the address and in the expanded view.
//
// Loaded with the opening screen only (atlas.js, loadSummary), with its own
// stylesheet (summary.css).

import {h, shortDate} from "../lib.js";

const SVG = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  return node;
};
const clamp = (a, lo, hi) => Math.max(lo, Math.min(a, hi));

// What the reference design fixes for one story, by the story's id.
//   rows     the chart's rows from the foot up: a stop and the design's name for it
//   tags     the places named on the map at a desk: stop, name, then left,
//            top and width in the design frame's own units (the map's
//            window, 840 by 760)
//   badge    where the route's number stands on its line
//   islands  name, left, top, and whether it stands on a plate
//   phone    on a small map a name stands beside its stop: stop -> [dx, width]
//   open     the stop the screen opens at when the address names no time:
//            the design's own opening frame (Coupeville, where the story turns)
const DESIGN = {
  "2026-12-14-1155179": {
    open: "178316",
    rows: [["178409", "Clinton Ferry"], ["178413", "Bayview"], ["178249", "Freeland"], ["178316", "Coupeville"], ["178197", "Arnold Rd"], ["178398", "Harbor Station"]],
    tags: [["178398", "Oak Harbor", 333, 254, 103], ["178316", "Coupeville", 158, 360, 106], ["178409", "Clinton", 574, 646, 77], ["178249", "Freeland", 357, 641, 84]],
    badge: [333, 469],
    islands: [["Whidbey", 105, 234, false], ["Camano", 398, 288, true]],
    phone: {178409: [-83, 74], 178316: [-101, 93], 178398: [9, 93]},
  },
};
// A story the design has no frame for: its ends and its named places.
function plain(story, journey) {
  const named = story.shortcuts.map(c => [c.stop_id, c.label]);
  const ends = [journey[0], journey.at(-1)].map(q => [q.stop_id, q.name]);
  const rows = [...new Map([...ends, ...story.chapters.map(c => { const q = journey.find(x => x.stop_id === c.stop_id); return q ? [q.stop_id, q.name] : null; }).filter(Boolean)]).entries()]
    .sort((a, b) => journey.findIndex(q => q.stop_id === a[0]) - journey.findIndex(q => q.stop_id === b[0]));
  return {rows, tags: [], badge: null, islands: [], phone: Object.fromEntries(named.map(([id, label]) => [id, [9, label.length * 8 + 22]]))};
}

// Which way a trip runs, from the places of its first and last timed stop:
// "Northbound". The feed sends no direction; this is the compass only.
export function heading(from, to) {
  if (!from || !to) return "";
  const north = to.lat - from.lat, east = (to.lon - from.lon) * Math.cos((from.lat + to.lat) / 2 * Math.PI / 180);
  return Math.abs(north) >= Math.abs(east) ? (north >= 0 ? "Northbound" : "Southbound") : (east >= 0 ? "Eastbound" : "Westbound");
}
// The chart's hours: whole hours around the trip, and five times to name.
export function chartSpan(start, end) {
  const lo = Math.floor(start / 3600) * 3600, hi = Math.max(lo + 3600, Math.ceil(end / 3600) * 3600);
  return {lo, hi, ticks: [0, 1, 2, 3, 4].map(i => lo + (hi - lo) * i / 4)};
}
// The next of the story's named places after a second, or null at the last.
export const nextPlace = (marks, second) => marks.find(q => q.t > second) ?? null;
// Where the design's window lies in a map box `w` by `h`: {k, x, y}, pixels
// for a unit and the window's top left corner. At a desk the box is the
// window. A smaller box shows the middle of it, large enough to read.
export function windowIn(w, h, compact, [winW, winH] = [840, 760]) {
  if (!compact) { const k = Math.min(w / winW, h / winH); return {k, x: (w - winW * k) / 2, y: (h - winH * k) / 2}; }
  const k = Math.max(w / winW, h / winH, Math.min(w / 390 * .68, (h - 36) / 451));
  return {k, x: w / 2 - winW / 2 * k, y: Math.max(h - winH * k, Math.min(0, h / 2 - 488 * k))};
}

// createSummary(api) -> {mount, unmount, draw, frame, quiet, focus}
//   api.root, api.stage, api.header   the view's own frame
//   api.story(), api.journey(), api.model(), api.second(), api.current()
//   api.jump(t, opts), api.save()     change the second; write the address
//   api.evidence()                    open the trip evidence at the stop the clock is at
//   api.expand(kind), api.href(kind)  the expanded view ("flat"), and its address
//   api.screen(x, z), api.box()       where a place of the map falls; the map's box
//   api.words(q), api.fmt, api.time   the view's own words for a stop and a time
//   api.half(t)                       "am" or "pm" at a second, on the Pacific clock of the story's date
//   api.routeHref()                   the route's page, or null
export function createSummary(api) {
  const {root, stage, header} = api;
  const compact = () => innerWidth <= 1065, phone = () => innerWidth <= 760;

  const region = h("span", {class: "atlas-sum-region atlas-micro"}, "WA  /  USA");
  const home = h("a", {class: "atlas-sum-home", href: "index.html"}, "Overview");
  const eyebrow = h("div", {class: "atlas-sum-eyebrow atlas-micro"});
  const title = h("h1", {tabindex: "-1"});
  const meta = h("p", {class: "atlas-sum-meta"});
  const clock = h("button", {type: "button", class: "atlas-sum-clock", "aria-haspopup": "dialog", "data-key": "sum-clock", title: "Open exact times and trip evidence"});
  const place = h("p", {class: "atlas-sum-place"});
  const delay = h("p", {class: "atlas-sum-delay"});
  const chart = h("div", {class: "atlas-sum-chart"});
  const next = h("button", {type: "button", class: "atlas-sum-primary", "data-key": "sum-next"});
  const places = h("div", {class: "atlas-sum-places", role: "group", "aria-label": "Go to"});
  const column = h("div", {class: "atlas-sum", role: "region", "aria-label": "Trip summary"}, eyebrow, title, meta, clock, place, delay, chart, h("div", {class: "atlas-sum-acts"}, next, places));
  const over = h("div", {class: "atlas-sum-over"});
  const credits = h("p", {class: "atlas-sum-credits atlas-micro"}, "Mapzen  /  U.S. Census  /  Island Transit");
  const range = h("input", {type: "range", step: "1", class: "atlas-sum-range", "aria-label": "Time of the trip"});
  const first = h("span", {}), last = h("span", {});
  const full = h("a", {class: "atlas-sum-primary", "data-key": "sum-full"}, "Open full replay");
  const tools = h("div", {class: "atlas-sum-tools"}, h("div", {class: "atlas-sum-scrub"}, first, range, last), full);
  const evidence = h("button", {type: "button", "data-key": "evidence"}, "Trip evidence   →");
  const foot = h("div", {class: "atlas-sum-foot"}, h("span", {}, "Pale lines show nearby trips. The last point marks arrival. Times are estimates from GPS reports."), evidence);

  clock.addEventListener("click", () => api.evidence());
  evidence.addEventListener("click", () => api.evidence());
  // A plain press opens the expanded view in place, at the same second; the link's own address is that view's.
  full.addEventListener("click", e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (full.getAttribute("aria-busy") === "true") return;
    full.setAttribute("aria-busy", "true");
    Promise.resolve(api.expand("flat")).finally(() => full.removeAttribute("aria-busy"));
  });
  next.addEventListener("click", () => { const m = marks(); const q = nextPlace(m, api.second()) ?? m[0] ?? api.journey()[0]; api.jump(q.t); });
  // The slider is the view's own time, to the second. Its keys move as the
  // expanded view's slider does: 20 seconds, 5 minutes, the two ends.
  range.addEventListener("input", () => api.jump(+range.value, {frame: false, save: false}));
  range.addEventListener("change", () => api.save());
  range.addEventListener("keydown", e => {
    const move = {ArrowRight: 20, ArrowUp: 20, ArrowLeft: -20, ArrowDown: -20, PageUp: 300, PageDown: -300}[e.key], m = api.model();
    const t = move != null ? api.second() + move : e.key === "Home" ? m.start : e.key === "End" ? m.end : null;
    if (t == null) return;
    e.preventDefault();
    e.stopPropagation();
    api.jump(t, {frame: false});
  });

  let design = null, drawnFor = null, sig = "", chartMap = null, tags = [], rows = [], cursor = null;
  const marks = () => api.story().shortcuts.map(c => api.journey().find(q => q.stop_id === c.stop_id)).filter(Boolean);
  const goTo = q => () => api.jump(q.t);

  // What does not change while one story is shown.
  function build() {
    const story = api.story(), journey = api.journey(), model = api.model();
    drawnFor = story.id;
    design = DESIGN[story.id] ?? plain(story, journey);
    const route = story.route.short_name ?? "", date = `${shortDate(story.service_date)}, ${story.service_date.slice(0, 4)}`;
    const a = story.axis[journey[0].stop_id], b = story.axis[journey.at(-1).stop_id], way = heading(a, b);
    const from = story.places?.[0] ?? journey[0].name, to = story.places?.[1] ?? journey.at(-1).name;
    eyebrow.replaceChildren(h("i", {"aria-hidden": "true"}), h("span", {class: "atlas-sum-desk"}, `Replay    /    ${date}    /    Pacific`), h("span", {class: "atlas-sum-phone"}, `Route ${route}    /    ${date}`));
    title.textContent = `The ${api.time(journey[0].scheduled)} from ${from}`;
    meta.textContent = [`Route ${route}`, `Bus ${story.bus}`, way].filter(Boolean).join("     /     ");
    places.replaceChildren(...story.shortcuts.map(c => {
      const q = journey.find(x => x.stop_id === c.stop_id);
      const btn = h("button", {type: "button", "data-key": `go-${c.stop_id}`, "data-stop": c.stop_id, "aria-label": q ? `${c.label}: ${api.words(q)}. Go to this stop.` : null}, c.label);
      if (q) btn.addEventListener("click", goTo(q));
      return btn;
    }));
    first.textContent = api.time(model.start);
    last.textContent = api.time(model.end);
    range.min = model.start;
    range.max = model.end;
    // On the map: the names, the islands, the route's number and what the line is.
    const tag = (q, label, cls) => {
      const btn = h("button", {type: "button", class: `atlas-sum-tag${cls}`, "data-stop": q.stop_id, "aria-label": `${label}: ${api.words(q)}. Go to this stop.`}, label);
      btn.addEventListener("click", goTo(q));
      return btn;
    };
    const at = (node, x, y, w) => { node.style.setProperty("--x", x); node.style.setProperty("--y", y); if (w != null) node.style.setProperty("--w", w); return node; };
    // The names are met by the Tab key in the order of the trip.
    const inOrder = (a, b) => journey.indexOf(a.q) - journey.indexOf(b.q);
    const desk = design.tags.map(([id, label, x, y, w]) => { const q = journey.find(v => v.stop_id === id); return q ? {q, node: at(tag(q, label, " atlas-sum-desk"), x, y, w)} : null; }).filter(Boolean).sort(inOrder).map(x => x.node);
    tags = Object.entries(design.phone).map(([id, [dx, w]]) => {
      const q = journey.find(v => v.stop_id === id), label = story.shortcuts.find(c => c.stop_id === id)?.label ?? q?.name;
      return q ? {q, dx, w, node: tag(q, label, " atlas-sum-small")} : null;
    }).filter(Boolean).sort(inOrder);
    const href = api.routeHref();
    const badge = design.badge ? at(h(href ? "a" : "span", {class: "atlas-sum-badge", href, "aria-label": href ? `Route ${route} on the Routes page` : null}, route), ...design.badge) : null;
    over.replaceChildren(
      at(h("div", {class: "atlas-sum-chip atlas-micro"}, `${route.padStart(2, "0")}${way ? `   /   ${way}` : ""}`), 19, 18),
      h("div", {class: "atlas-sum-north"}, h("span", {"aria-hidden": "true"}, "N ↑"), h("span", {class: "atlas-visually-hidden"}, "North is up")),
      ...design.islands.map(([name, x, y, plate]) => at(h("div", {class: `atlas-sum-island${plate ? " atlas-sum-plate" : ""}`, "aria-hidden": "true"}, name), x, y)),
      at(h("div", {class: "atlas-sum-legend"}, h("i", {"aria-hidden": "true"}), h("b", {}, `Route ${route}`), h("span", {}, `${from} to ${to}`)), 21, 702),
      badge, ...desk, ...tags.map(x => x.node));
    drawChart();
    sig = "";
  }

  // The stop and time chart of the design: six named stops at even steps,
  // time across. A row is a button; the lines are drawn under the rows.
  const X0 = 142, X1 = 507, Y0 = 247, STEP = 34, W = 512, H = 285;
  function drawChart() {
    const model = api.model(), journey = api.journey(), u = (chart.clientWidth || W) / W;
    // No text under 13 pixels: sizes are in the chart's own units, and those shrink with the window.
    const size = px => Math.max(px, 13 / u).toFixed(2);
    const {lo, hi, ticks} = chartSpan(model.start, model.end);
    const x = t => X0 + (t - lo) * (X1 - X0) / (hi - lo), y = k => Y0 - STEP * k;
    const shown = design.rows.map(([id, name]) => ({id, name, q: journey.find(v => v.stop_id === id)})).filter(r => r.q);
    const row = id => shown.findIndex(r => r.id === id);
    const svg = s("svg", {viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", focusable: "false"});
    const line = (pts, cls) => svg.append(s("polyline", {points: pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "), class: cls, fill: "none"}));
    const text = (tx, ty, str, cls, px) => { const n = s("text", {x: tx, y: ty, class: cls, "font-size": size(px)}); n.textContent = str; svg.append(n); };
    text(0, 32, "STOP / TIME", "atlas-sum-mono", 12);
    line([[222, 27], [243, 27]], "atlas-sum-key-plan");
    text(252, 32, "Scheduled", "", 14);
    line([[375, 27], [396, 27]], "atlas-sum-key-est");
    text(406, 32, "Estimated", "atlas-sum-ink", 14);
    shown.forEach((_, k) => line([[X0, y(k)], [X1, y(k)]], "atlas-sum-grid"));
    // (In a small chart the times stand a little lower, clear of the first row's name.)
    for (const t of ticks) text(x(t), u < .8 ? 281 : 274, api.time(t), "atlas-sum-mono atlas-sum-mid", 12);
    // Trips near this one: pale, each at the rows it timed, inside the chart's hours.
    for (const n of model.nearby) {
      const pts = n.points.filter(p => row(p.stop_id) >= 0 && p.t >= lo && p.t <= hi).map(p => [x(p.t), y(row(p.stop_id))]);
      if (pts.length > 1) line(pts, "atlas-sum-near");
    }
    line(shown.map((r, k) => [x(r.q.scheduled), y(k)]), "atlas-sum-plan");
    line(shown.map((r, k) => [x(r.q.t), y(k)]), "atlas-sum-est");
    shown.forEach((r, k) => svg.append(s("circle", {cx: x(r.q.t).toFixed(1), cy: y(k), r: 4.5, class: "atlas-sum-dot"})));
    cursor = s("g", {class: "atlas-sum-cursor"});
    cursor.append(s("line", {x1: 0, x2: 0, y1: 57, y2: 256}), s("circle", {r: 6, cx: 0}));
    svg.append(cursor);
    rows = shown.map((r, k) => {
      const btn = h("button", {type: "button", class: "atlas-sum-row", "data-stop": r.id, "aria-label": `${api.words(r.q)}. Go to this stop.`}, r.name);
      btn.style.top = `${((y(k) - 16) / H * 100).toFixed(3)}%`;
      btn.addEventListener("click", goTo(r.q));
      return {...r, btn};
    });
    chart.replaceChildren(svg, ...rows.map(r => r.btn));
    chart.style.setProperty("--u", u.toFixed(4));
    // The cursor's height at a time: on the estimated line, between the rows on either side.
    chartMap = {x, y: t => {
      const i = rows.findLastIndex(r => r.q.t <= t), a = rows[Math.max(0, i)], b = rows[i + 1] ?? a;
      return y(Math.max(0, i) + (i < 0 ? 0 : clamp((t - a.q.t) / ((b.q.t - a.q.t) || 1), 0, 1)));
    }};
    sig = "";
  }
  const charted = new ResizeObserver(() => { if (drawnFor && Math.abs((chart.clientWidth || W) / W - +chart.style.getPropertyValue("--u")) > .004) drawChart(); });

  // What changes with the second: drawn again only when it says something else.
  function draw() {
    const story = api.story();
    if (!story) return;
    if (drawnFor !== story.id) build();
    const journey = api.journey(), i = api.current(), p = journey[i], t = api.second(), model = api.model();
    const now = `${t}|${i}`;
    if (now === sig) return;
    sig = now;
    const behind = `${(Math.abs(p.deviation) / 60).toFixed(1)} min ${p.deviation >= 0 ? "behind" : "ahead"}`;
    clock.textContent = `${api.time(t)} ${api.half(t)}`;
    clock.setAttribute("aria-label", `${api.fmt(t, true)}, estimated from GPS. Open the trip evidence.`);
    place.replaceChildren(p.name, h("span", {class: "atlas-sum-phone"}, `   /   ${behind}`));
    delay.textContent = `${p.measure === "arrival" ? "Arrived" : "Left"} about ${behind}${p.deviation >= 0 ? " schedule" : " of schedule"}`;
    delay.classList.toggle("late", p.result === "late");
    next.textContent = nextPlace(marks(), t) ? "Next chapter" : "Start again";
    for (const b of [...places.children, ...rows.map(r => r.btn), ...over.querySelectorAll(".atlas-sum-tag")]) {
      if (b.dataset.stop === p.stop_id) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    }
    if (chartMap) cursor.setAttribute("transform", `translate(${chartMap.x(t).toFixed(1)} 0)`);
    if (chartMap) cursor.lastChild.setAttribute("cy", chartMap.y(t).toFixed(1));
    range.value = t;
    range.style.setProperty("--p", `${((t - model.start) / ((model.end - model.start) || 1) * 100).toFixed(2)}%`);
    range.setAttribute("aria-valuetext", `${api.fmt(t, true)}, after ${p.name}`);
    full.href = api.href("flat");
  }

  // After the map is drawn: what stands on it goes where the map now is.
  function frame() {
    const [w, hh] = api.box(), win = windowIn(w, hh, compact());
    over.style.setProperty("--k", win.k.toFixed(5));
    over.style.left = `${win.x.toFixed(2)}px`;
    over.style.top = `${win.y.toFixed(2)}px`;
    if (!compact()) return;
    // A small map: a name stands beside its own stop, inside the map.
    for (const {q, dx, w: width, node} of tags) {
      const [sx, sy] = api.screen(q);
      node.style.left = `${(clamp(sx + dx, 3, w - width - 3) - win.x).toFixed(1)}px`;
      node.style.top = `${(sy - 14 - win.y).toFixed(1)}px`;
      node.style.width = `${width}px`;
    }
  }

  return {
    mount() {
      header.querySelector(".atlas-actions").append(region, home);
      root.insertBefore(column, stage);
      stage.append(over);
      stage.after(credits, tools, foot);
      charted.observe(chart);
    },
    unmount() {
      charted.disconnect();
      for (const n of [region, home, column, over, credits, tools, foot]) n.remove();
    },
    draw, frame,
    // How the map is drawn: a phone's sizes, and only the named stops on a small map.
    quiet: () => ({small: compact(), only: compact() ? tags.map(x => api.journey().indexOf(x.q)) : null}),
    camera: (w, hh, distOf) => { const win = windowIn(w, hh, compact()); return {x: (w / 2 - win.x) / win.k, z: (hh / 2 - win.y) / win.k, dist: distOf(win.k)}; },
    focus() { title.focus({preventScroll: true}); },
    // The second the screen opens at when its address names none, or null (the story's first chapter then).
    opening: (story, journey) => journey.find(q => q.stop_id === DESIGN[story.id]?.open)?.t ?? null,
    phone,
  };
}
