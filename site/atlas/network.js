// The island network on the design's relief picture (Service Atlas P4 and P5;
// Figma 4:3, 4:4, 4:18 and 31:975): every route's shape, projected as the Service
// Atlas projects it (atlas/project.js), over vendor/atlas-relief-1. The
// Overview shows it whole; the Routes page draws one route in the accent and
// comes closer to it. Each route is a link named with its on-time figure.
import {dateSpan, h, longDate, routeOrder, routeTitle} from "../lib.js";
import {routeSummary} from "../map.js";
import {makeProjection} from "./project.js";

// [name, x, y, width, phone, side]: the plates of frame 4:3 at the frame's
// positions, in its 840 by 760 units. A plate at the west side of its stop
// grows to the west.
const PLACES = [
  ["Mount Vernon", 587, 108, 123, false], ["Oak Harbor", 333, 254, 103, true], ["Stanwood", 591, 328, 92, false],
  ["Coupeville", 158, 360, 106, true, "west"], ["Freeland", 357, 641, 84, false], ["Clinton", 574, 646, 77, true], ["Everett", 694, 644, 74, false],
];
// Freeland on the whole map of a phone or a tablet stands west of its stop
// (31:975, 31:1211), where a larger plate stays clear of the route's end.
const FREELAND_WEST = ["Freeland", 321, 602, 84];
// The frames' crops of the picture: a desk's, and a phone's (4:18).
const WHOLE = {desk: [0, 0, 840, 760], phone: [12, 70, 816, 653]};
const CLOSEST = 2.2;  // The picture is 1,260 pixels wide; closer than this it blurs.

// The part of `whole` around a box, with room around it, never past the
// picture's edge. Returns [x, y, width, height].
export function closer([x0, y0, x1, y1], whole, most = CLOSEST) {
  const [wx, wy, ww, wh] = whole, aspect = ww / wh;
  const w = Math.min(ww, Math.max(ww / most, (x1 - x0) / 0.66, (y1 - y0) / 0.66 * aspect)), high = w / aspect;
  const keep = (mid, size, from, room) => Math.min(from + room - size, Math.max(from, mid - size / 2));
  return [keep((x0 + x1) / 2, w, wx, ww), keep((y0 + y1) / 2, high, wy, wh), w, high];
}

// networkMap({data, relief, recent, hrefFor, invalidation, ...}) -> {node, highlight(id), quiet(on), setStops(ids)}
//   selected  the route in the accent and in view; null shows the network with Route 1 in the accent
//   stops     names of the stops to mark on the accent route
//   tag       words for the plate at the top left; label: the figure's name
//   onPick    called with a route's id in place of following its link
//   plain     every route alike, for a map of something else: setMarks([{id, n,
//             on, title}]) draws a circle at each stop, its area by n; onStop
//             is called with the stop of a circle that is pressed
//   light     the map stays whole at every width (31:975, 31:1211), so a phone
//             gets the smaller picture (relief.json, `front.small`), which a
//             closer view would blur
//   second    another route beside the selected one, in ink; both are in view
// Null when there is no map to draw.
export function networkMap({data, relief, recent, hrefFor, invalidation, selected = null, stops = [], tag = "Route network", label, onPick, plain = false, onStop, second = null, light = false}) {
  if (!data?.routes?.length || !relief?.front?.pictures?.length) return null;
  const {project} = makeProjection(relief.projection);
  const line = paths => paths.map(pts => pts.map(([lon, lat], i) => { const [x, y] = project(lon, lat); return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; }).join("")).join("");
  const accent = plain ? undefined : data.routes.find(r => selected == null ? r.short_name === "1" : r.route_id === selected);
  const other = second == null ? undefined : data.routes.find(r => r.route_id === second && r !== accent);
  const others = data.routes.filter(r => r !== accent && r !== other).sort(routeOrder);
  // The accent route is drawn over the roads that it shares, and a second
  // picked route over both, so that neither hides under the others.
  const drawn = [...others, ...(accent ? [accent] : []), ...(other ? [other] : [])];
  const number = selected == null && accent != null;
  const art = document.createElement("div");
  art.className = "ov-art";
  // Only numbers and this file's own words are written as markup.
  art.innerHTML = `<svg class="ov-svg" role="group" aria-label="Routes on the map. The arrow keys move between them." preserveAspectRatio="xMidYMid slice">
    <image x="0" y="0" width="840" height="760" preserveAspectRatio="none"/>
    <path class="ov-casing" d="${line(others.flatMap(r => r.paths))}"/>
    ${drawn.map(r => { const d = line(r.paths); return `<a class="ov-link${r === accent || r === other ? " ov-link-one" : ""}"><path class="ov-lift" d="${d}"/><path class="${r === accent ? "ov-one" : r === other ? "ov-two" : "ov-route"}" d="${d}"/><path class="ov-hit" d="${d}"/></a>`; }).join("")}
    <g class="ov-marks" aria-hidden="true"></g><g class="ov-names" aria-hidden="true"><g class="ov-stops"></g>
    <text class="ov-island" data-box="105 234 97 41" x="105" y="268">Whidbey</text>
    <g class="ov-plate ov-camano" data-box="398 288 116 40"><rect x="398" y="288" width="116" height="40" rx="2"/><text x="456" y="317">Camano</text></g>
    ${PLACES.map(([n, x, y, w, phone, side]) => `<g class="ov-plate${phone ? " ov-keep" : ""}${side ? ` ov-${side}` : ""}" data-box="${x} ${y} ${w} 29"><rect x="${x}" y="${y}" width="${w}" height="29" rx="2"/><text x="${x + w / 2}" y="${y + 19.5}">${n}</text></g>`).join("")}
    ${light ? (([n, x, y, w]) => `<g class="ov-plate ov-small ov-west" data-box="${x} ${y} ${w} 29"><rect x="${x}" y="${y}" width="${w}" height="29" rx="2"/><text x="${x + w / 2}" y="${y + 19.5}">${n}</text></g>`)(FREELAND_WEST) : ""}
    ${number ? '<g class="ov-badge"><rect x="333" y="469" width="31" height="29" rx="2"/><text x="348.5" y="488.5">1</text></g>' : ""}</g>
  </svg>`;
  const svg = art.firstElementChild, links = [...svg.querySelectorAll(".ov-link")];

  // A phone shows the frame's crop; it follows the window when it is turned
  // or resized. --ov-z keeps lines, stops and plates at one size.
  const phone = matchMedia("(max-width: 575.98px)"), tablet = matchMedia("(max-width: 991.98px)");
  const picture = svg.querySelector("image"), {pictures: [full], small} = relief.front;
  const draw = file => { const to = `vendor/atlas-relief-1/${encodeURIComponent(file)}`; if (picture.getAttribute("href") !== to) picture.setAttribute("href", to); };
  const points = selected != null && accent ? [...accent.paths, ...(other?.paths ?? [])].flat().map(([lon, lat]) => project(lon, lat)) : [];
  const span = points.length ? points.reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]) : null;
  let names = 1;
  const crop = () => {
    const whole = phone.matches && !light ? WHOLE.phone : WHOLE.desk, view = span ? closer(span, whole) : whole;
    draw(light && small && phone.matches ? small.file : full.file);
    svg.setAttribute("viewBox", view.map(v => +v.toFixed(1)).join(" "));
    const z = whole[2] / view[2];
    svg.style.setProperty("--ov-z", z.toFixed(3));
    // A name that the crop would cut is left out.
    for (const g of svg.querySelectorAll("[data-box]")) {
      const [x, y, w, tall] = g.dataset.box.split(" ").map(Number), grown = phone.matches ? 2.05 : tablet.matches && !light ? 1.6 : g.classList.contains("ov-camano") ? 1 : names;
      const wide = w * grown / z, from = g.classList.contains("ov-west") ? x + w - wide : x, half = tall * grown / z / 2;
      g.classList.toggle("ov-cut", from < view[0] || from + wide > view[0] + view[2] || y + tall / 2 - half < view[1] || y + tall / 2 + half > view[1] + view[3]);
    }
  };
  crop();
  for (const size of [phone, tablet]) size.addEventListener("change", crop);
  // Names are 15 pixels on the frame's map, 840 pixels wide. On a narrower map
  // they are drawn larger than the map, so that none is under 12 pixels.
  const fit = new ResizeObserver(([entry]) => {
    const wide = entry.contentRect.width, next = wide ? Math.max(1, 12 / 15 * 840 / wide) : 1;
    if (Math.abs(next - names) < 0.005) return;
    names = next;
    svg.style.setProperty("--ov-n", names.toFixed(3));
    crop();
  });
  fit.observe(art);
  invalidation?.then(() => { fit.disconnect(); for (const size of [phone, tablet]) size.removeEventListener("change", crop); });

  // The stops of the accent route: a white dot at each.
  const mark = found => svg.querySelector(".ov-stops").replaceChildren(...found.map(s => {
    const [x, y] = project(s.lon, s.lat), dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    for (const [k, v] of Object.entries({class: "ov-stop", cx: x.toFixed(1), cy: y.toFixed(1), r: 5})) dot.setAttribute(k, v);
    return dot;
  }));
  const known = data.timepoint_stops ?? [];
  mark(stops.map(name => known.find(t => t.name === name && accent && t.routes.includes(accent.route_id))).filter(Boolean));

  // The readout repeats a link's name for the eye, with the days that the
  // route figures cover (not always the headline's; 122:7497). For a screen
  // reader the same days are each link's description, not part of its name.
  const first = recent?.first_service_date, last = recent?.last_service_date, days = recent?.days;
  const period = !days || !first || !last ? "" : days === 1 ? `${longDate(last)} only` : `${days} service days, ${dateSpan(first, last)}`;
  const readout = h("p", {class: "ov-readout", "aria-hidden": "true"}), covers = period ? h("span", {id: "ov-period", hidden: ""}, period) : "";
  const say = (text, small) => readout.replaceChildren(h("span", {}, text), small ? h("small", {}, small) : "");
  const rest = () => say(selected == null ? "Choose a route on the map" : "Choose another route on the map");
  rest();
  // Names and addresses come from the feed: set as attributes, never markup.
  // One stop for the Tab key, at the accent route or the first; the arrow
  // keys, Home and End move between the routes in the timetables' order.
  const order = drawn.map((r, i) => i).sort((x, y) => routeOrder(drawn[x], drawn[y])).map(i => links[i]);
  const start = selected != null && accent ? links[drawn.indexOf(accent)] : order[0];
  const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1};
  const byId = new Map();
  links.forEach((a, i) => {
    const r = drawn[i], name = `${routeTitle(r)}: ${routeSummary(recent?.routes?.[r.route_id])}`;
    byId.set(r.route_id, a);
    a.setAttribute("href", hrefFor(r.route_id));
    a.setAttribute("aria-label", name);
    if (period) a.setAttribute("aria-describedby", "ov-period");
    if (selected != null && r === accent) a.setAttribute("aria-current", "true");
    a.setAttribute("tabindex", a === start ? "0" : "-1");
    for (const on of ["mouseenter", "focus"]) a.addEventListener(on, () => say(name, period));
    for (const off of ["mouseleave", "blur"]) a.addEventListener(off, rest);
    if (onPick) a.addEventListener("click", e => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onPick(r.route_id);
    });
    a.addEventListener("keydown", e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const at = order.indexOf(a), n = order.length;
      const to = e.key in step ? (at + step[e.key] + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
      if (to == null) return;
      e.preventDefault();
      a.setAttribute("tabindex", "-1");
      order[to].setAttribute("tabindex", "0");
      order[to].focus();
    });
  });

  const slash = () => h("span", {"aria-hidden": "true"}, "/");
  const key = (cls, words) => h("li", {class: cls}, h("span", {"aria-hidden": "true"}), words);
  const node = h("figure", {class: `ov-map${light ? " ov-whole" : ""}`, "aria-label": label},
    h("div", {class: "ov-frame"}, art,
      h("p", {class: "ov-tag"}, h("span", {}, "01"), slash(), h("span", {}, tag)),
      h("p", {class: "ov-north", "aria-hidden": "true"}, "N ↑")),
    // The key and the readout share one row, so neither is drawn over the other.
    h("div", {class: "ov-over"},
      h("ul", {class: "ov-key-list"}, accent ? key("one", routeTitle(accent)) : "", other ? key("two", routeTitle(other)) : "", plain ? key("late", "Late at a stop") : "", key(null, plain ? "Routes" : "Other routes")),
      readout, covers),
    h("figcaption", {class: "ov-credit"}, "Mapzen ", slash(), " U.S. Census ", slash(), " Island Transit"));
  return {
    node,
    highlight: id => { for (const [k, a] of byId) a.classList.toggle("ov-on", k === id); },
    // No route in the accent, while a choice on the page leaves none.
    quiet: on => { art.parentElement.classList.toggle("ov-quiet", on); },
    setMarks: marks => {
      const most = Math.max(1, ...marks.map(m => m.n));
      svg.querySelector(".ov-marks").replaceChildren(...marks.map(m => ({m, s: known.find(t => t.stop_id === m.id)})).filter(x => x.s)
        .sort((a, b) => (a.m.on ? 1 : 0) - (b.m.on ? 1 : 0) || b.m.n - a.m.n).map(({m, s}) => {
          const [x, y] = project(s.lon, s.lat), dot = document.createElementNS("http://www.w3.org/2000/svg", "circle"), title = document.createElementNS("http://www.w3.org/2000/svg", "title");
          for (const [k, v] of Object.entries({class: `ov-mark${m.on ? " on" : ""}`, cx: x.toFixed(1), cy: y.toFixed(1), r: (phone.matches ? 2 : 1) * Math.max(4, 20 * Math.sqrt(m.n / most))})) dot.setAttribute(k, v);
          title.textContent = m.title;
          dot.append(title);
          if (onStop) dot.addEventListener("click", () => onStop(m.id));
          return dot;
        }));
    },
    setStops: ids => mark(ids.map(id => known.find(t => t.stop_id === id)).filter(Boolean)),
  };
}
