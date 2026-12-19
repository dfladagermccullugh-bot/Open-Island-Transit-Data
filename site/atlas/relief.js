// The Service Atlas's flat map: the shaded relief of Whidbey and Camano
// Islands seen from straight above, north up, with the route lines, the
// stops and the buses drawn on it. It needs no WebGL and none of the 3D
// view's terrain: one picture (site/vendor/atlas-relief-1/, a smaller copy
// of the 3D view's own surface) and a 2D canvas.
//
// It gives the view the same handles as the 3D scene (scene.js): render,
// screen, setNetwork, setFeatured, setPick, setStops, setPillars, setLook,
// resize, dispose, info. The view's clock, panel, chart and address do not
// know which of the two draws. Places are scene coordinates (project.js), so
// a bus is at the same place in both.
//
// What this map can say that the model cannot: it is to scale (scaleBar),
// and north is always up. What it does not have: a ride camera, heights,
// trees and buildings.
//
// Three layers are evidence, each on request (render's `state`):
//   reports   every GPS report of the story's bus, as a dot where the bus
//             said it was. The bus mark itself is drawn on the route line:
//             a place projected from the reports, not a report.
//   towers    a delay mark at each timed stop: its length is the minutes
//             behind schedule, with a tick at the 5-minute limit
//   held      a dashed ring around a bus that stands at an old report
//
// A stop record (F2) frames its stop and bus closely, where the one picture
// is enlarged several times. Its map also draws the detail layer (render's
// `state.detail`): the source surface at its own resolution, in tiles of
// 256 pixels (site/vendor/atlas-relief-1/detail/, scripts/atlas_relief.py),
// over the picture, where the picture is enlarged. Only the tiles that the
// map shows are asked for, at most DETAIL_MOST, each once, after the first
// frame; until one has come, and if it fails, the picture shows there. The
// story, the fleet and the opening screen never ask for a tile.
//
// A trip story's opening screen (summary.js) uses the same canvas with its
// own picture (`front`: the reference design's base map, which covers the
// projection's window and nothing more) and a quiet way to draw (render's
// `state.quiet`): one route line, plain stop marks, a plain bus mark.

const clamp = (a, lo, hi) => Math.max(lo, Math.min(a, hi));
const mix = (a, b, t) => a + (b - a) * t;
// What the 3D camera shows from top to bottom at a distance: the flat map
// uses the same measure, so "dist" frames the same stretch in both.
export const SPAN = 2 * Math.tan(35 * Math.PI / 360);
// The most the map is enlarged: beyond about 3 pixels a scene unit the
// relief picture is too soft to help.
export const MAX_K = 3.2;
// The detail layer: drawn where the picture would be enlarged more than this
// (pixels of screen for one of the picture's), and only when the map shows at
// most this many tiles (about 100 KB).
export const DETAIL_FROM = 1.15;
export const DETAIL_MOST = 12;
// Pixels of a delay mark for one minute behind schedule.
export const PX_PER_MIN = 9;

// The two looks. The picture is the same file; the dark look maps it to a
// night palette once, when it is first needed (shade below).
const LOOKS = {
  light: {water: "#1c4854", paper: "#fffcf0", ink: "#142f35", route: "#e2441b", casing: "#fffcf0", net: "#1d6a6e", ok: "#00695c", late: "#b43517", early: "#3a5e98",
    none: "#4d6161", faint: "#35555b", limit: "#fff5d9", grain: .05,
    // The opening screen, as the reference design draws it.
    front: {water: "#254856", casing: "#ffffff", route: "#fa532d", ring: "#132d34", dot: "#ffffff", bus: "#db4827"}},
  dark: {water: "#071920", paper: "#0c1d21", ink: "#f3f6f1", route: "#ff6f43", casing: "#0b1b1f", net: "#7fd0ca", ok: "#63d8c2", late: "#ffb199", early: "#b3caf7",
    none: "#c4d1cf", faint: "#a9bebc", limit: "#0b1b1f", grain: .04,
    front: {water: "#071920", casing: "#0b1b1f", route: "#ff6f43", ring: "#f3f6f1", dot: "#0b1b1f", bus: "#ff6f43"}},
};
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The night palette: land from slate to gray-green by its shading, water
// from near black to deep teal. Water is told from land as the 3D scene's
// shader tells it: more blue than red.
function shade(source) {
  const c = document.createElement("canvas");
  c.width = source.naturalWidth;
  c.height = source.naturalHeight;
  const g = c.getContext("2d", {willReadFrequently: true});
  g.drawImage(source, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  const L0 = hex("#1d353a"), L1 = hex("#647c7a"), W0 = hex("#06141a"), W1 = hex("#123039");
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, gr = d[i + 1] / 255, b = d[i + 2] / 255, lum = .299 * r + .587 * gr + .114 * b;
    const wet = clamp((b - r - .02) / .08, 0, 1), tl = smooth(.45, .98, lum), tw = smooth(.08, .4, lum);
    for (let k = 0; k < 3; k++) d[i + k] = mix(mix(L0[k], L1[k], tl), mix(W0[k], W1[k], tw), wet);
  }
  g.putImageData(img, 0, 0);
  return c;
}

// A small tile of paper grain, the same on every machine.
function grainTile() {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d"), img = g.createImageData(96, 96);
  let s = 20261214;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = s >>> 24;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v > 127 ? 255 : 0;
    img.data[i + 3] = Math.abs(v - 127);
  }
  g.putImageData(img, 0, 0);
  return c;
}

// Targets for things that are closer together than a finger or a pointer can
// tell apart. `points` are [[x, y], ...] on the screen; each gets a square
// target `size` pixels wide. A target stays on its point when it has room.
// Targets whose squares would overlap are moved apart, along the line
// between them, until they do not; the point itself never moves (the caller
// draws a leader line from each moved target back to its point).
export function spread(points, size, rounds = 80) {
  const at = points.map(p => [p[0], p[1]]);
  for (let n = 0; n < rounds; n++) {
    let moved = false;
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
      const a = at[i], b = at[j];
      let dx = b[0] - a[0], dy = b[1] - a[1];
      if (Math.max(Math.abs(dx), Math.abs(dy)) >= size) continue;
      // Two points at one place part along a fixed direction.
      if (Math.hypot(dx, dy) < .01) { dx = 1; dy = .4 * (j - i); }
      // How far along their line the two must part for the squares to clear.
      const d = Math.hypot(dx, dy), push = (size / Math.max(Math.abs(dx), Math.abs(dy)) - 1) * d / 2 + .25;
      a[0] -= dx / d * push; a[1] -= dy / d * push;
      b[0] += dx / d * push; b[1] += dy / d * push;
      moved = true;
    }
    if (!moved) break;
  }
  return at;
}

// A round length for a scale bar: the largest of 1, 2 or 5 times a power
// of ten (meters) that is at most `max` pixels long at `metersPerPx`.
export function scaleLength(metersPerPx, max = 120) {
  const most = metersPerPx * max, base = 10 ** Math.floor(Math.log10(most));
  const meters = [5, 2, 1].map(m => m * base).find(m => m <= most) ?? base;
  return {meters, px: meters / metersPerPx, label: meters >= 1000 ? `${meters / 1000} km` : `${meters} m`};
}

// createRelief(canvas, geo, {dark, phone, signal, front}) -> the map's handles.
//   geo     {meta, base}: relief.json and the address of its folder
//   phone   take the smaller picture
//   signal  aborted when the opening is given up: nothing is kept
//   front   the opening screen's picture and extent (relief.json, `front`)
//   onDetail  called when a detail tile has come (the map is then drawn again)
export async function createRelief(canvas, geo, {dark = false, phone = false, signal = null, front = false, onDetail = null} = {}) {
  const {meta} = geo, part = front ? meta.front : meta, E = part.extent, [winW, winH] = meta.projection.size;
  const pic = part.pictures.find(p => (phone ? p.width <= 1280 : p.width > 1280)) ?? part.pictures[0];
  const image = new Image();
  image.decoding = "async";
  image.src = new URL(pic.file, geo.base).href;
  try { await image.decode(); } catch (e) { throw new Error("the relief picture could not be loaded"); }
  if (signal?.aborted) throw new Error("the opening was given up");
  const ctx = canvas.getContext("2d", {alpha: false});
  const grain = ctx.createPattern(grainTile(), "repeat");
  let look = LOOKS.light, night = null, base = image, disposed = false, frames = 0;
  function setLook(isDark) {
    look = isDark ? LOOKS.dark : LOOKS.light;
    if (isDark) night ??= shade(image);
    base = isDark ? night : image;
  }
  setLook(dark);

  let network = [], featured = null, pick = null, stops = [], pillars = [], reports = [];
  let W = 0, H = 0, dpr = 1;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = w; H = h;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  }
  resize();
  const watcher = new ResizeObserver(resize);
  watcher.observe(canvas);

  // The view of the last frame: center, pixels a unit, and the shift that
  // keeps the middle clear of a panel.
  let V = {x: winW / 2, z: winH / 2, k: 1, ox: 0, oy: 0};
  const kOf = dist => clamp(H / (Math.max(1, dist) * SPAN), .05, MAX_K);
  const distOf = k => H / (k * SPAN);
  // Where a scene point falls on the canvas: [x, y, on the canvas]. `h` is a
  // height in pixels above the point (a tag over a delay mark).
  function screen(x, z, h = 0) {
    const sx = (x - V.x) * V.k + W / 2 + V.ox, sy = (z - V.z) * V.k + H / 2 + V.oy - h;
    return [sx, sy, sx > -40 && sx < W + 40 && sy > -40 && sy < H + 40];
  }
  // The camera that shows a box of scene coordinates whole, with room at
  // the edges: {x, z, dist}. `inset` is [top, right, bottom, left] pixels
  // that something else covers.
  function frame([x0, z0, x1, z1], {inset = [0, 0, 0, 0], pad = 28, most = MAX_K} = {}) {
    // The box as it is now: the layout may have changed since the last frame.
    resize();
    const w = Math.max(60, W - inset[1] - inset[3] - pad * 2), h = Math.max(60, H - inset[0] - inset[2] - pad * 2);
    const k = clamp(Math.min(w / Math.max(1, x1 - x0), h / Math.max(1, z1 - z0)), .05, most);
    return {x: (x0 + x1) / 2 + (inset[1] - inset[3]) / 2 / k, z: (z0 + z1) / 2 + (inset[2] - inset[0]) / 2 / k, dist: distOf(k)};
  }
  // The projection's own window: the reference design's map.
  const fit = (opts = {}) => frame([0, 0, winW, winH], {pad: 0, ...opts});

  const line = (pts, width, color, {dash = null, alpha = 1} = {}) => {
    if (!pts || pts.length < 2) return;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const sx = (pts[i][0] - V.x) * V.k + W / 2 + V.ox, sy = (pts[i][1] - V.z) * V.k + H / 2 + V.oy;
      if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
    }
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.setLineDash(dash ?? []);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  };
  // A status shape, as everywhere on the site: circle on time, triangle
  // early, square late, ring not timed.
  function shape(key, x, y, r, color, ring) {
    ctx.beginPath();
    if (key === "late") ctx.rect(x - r * .9, y - r * .9, r * 1.8, r * 1.8);
    else if (key === "early") { ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.1, y + r * .85); ctx.lineTo(x - r * 1.1, y + r * .85); ctx.closePath(); }
    else ctx.arc(x, y, r, 0, Math.PI * 2);
    if (key === "untimed") { ctx.fillStyle = ring; ctx.fill(); ctx.lineWidth = 2.2; ctx.strokeStyle = color; ctx.stroke(); return; }
    ctx.lineWidth = 2;
    ctx.strokeStyle = ring;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
  }
  const KEY = {on_time: "on-time", early: "early", late: "late"};

  // Draw one frame. `state` is the camera and what to show; `all` the buses
  // [{id, p: [x, z], ang, faint, hero, held, state}]. Each bus gets `screen`
  // and `top`, the places on the canvas where its tag may go.
  let drawn = {buses: 0, stops: 0, reports: 0, marks: 0};
  function render(state, all) {
    if (disposed) return;
    resize();
    if (!W || !H) return;
    V = {x: state.x, z: state.z, k: kOf(state.dist), ox: state.offsetX ?? 0, oy: state.offsetY ?? 0};
    const now = state.now ?? Infinity;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = state.quiet ? look.front.water : look.water;
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const [ix, iy] = screen(E.x0, E.y0);
    ctx.drawImage(base, ix, iy, E.width * V.k, E.height * V.k);
    if (state.quiet) return quiet(state.quiet, all);
    const detail = state.detail ? drawDetail() : 0;
    // Grain at the screen's own grain, so an enlarged picture still has a surface.
    ctx.globalAlpha = look.grain;
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.lineJoin = ctx.lineCap = "round";

    if (state.network) for (const p of network) { line(p, 3.4, look.casing, {alpha: .55}); line(p, 1.7, look.net); }
    if (pick) for (const p of pick) { line(p, 6.4, look.casing); line(p, 3.4, look.route); }
    if (featured && !pick) {
      line(featured, 7.2, look.casing);
      line(featured, 4, look.route);
    }
    drawn = {buses: 0, stops: 0, reports: 0, marks: 0, record: 0, detail};

    // A stop record's stop (record-view.js, F2): a ring around the place of
    // the stop on that day, with the record's result in its shape when it has
    // a time, a plain ring when it has none.
    if (state.mark) {
      const m = state.mark, [sx, sy, on] = screen(m.x, m.z);
      if (on) {
        // The ring is wider than any bus mark, so the record's bus can stand
        // on its stop and both stay legible; the result sits on the ring.
        ctx.beginPath();
        ctx.arc(sx, sy, 19, 0, Math.PI * 2);
        ctx.lineWidth = 6;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = look.ink;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = look.ink;
        ctx.fill();
        const bx = sx + 13.4, by = sy - 13.4;
        if (KEY[m.result] && m.timed) shape(KEY[m.result], bx, by, 6.4, look[m.result === "on_time" ? "ok" : m.result], look.casing);
        else shape("untimed", bx, by, 5.4, look.ink, look.casing);
        drawn.record = 1;
      }
    }

    // The story bus's own GPS reports: where it said it was. Those still to
    // come are pale.
    if (state.reports && reports.length) {
      for (const r of reports) {
        const [sx, sy, on] = screen(r.x, r.z);
        if (!on) continue;
        const past = r.t <= now;
        ctx.globalAlpha = past ? 1 : .38;
        ctx.beginPath();
        ctx.arc(sx, sy, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = look.ink;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
        drawn.reports += 1;
      }
      ctx.globalAlpha = 1;
    }

    // Delay marks: one for each timed stop, the tallest drawn last.
    if (state.towers) for (const m of [...pillars].sort((a, b) => a.minutes - b.minutes)) {
      const [sx, sy, on] = screen(m.x, m.z);
      if (!on) continue;
      const h = Math.max(0, m.minutes) * PX_PER_MIN, limit = 5 * PX_PER_MIN;
      ctx.fillStyle = look.casing;
      ctx.fillRect(sx - 5, sy - h - 1.5, 10, h + 3);
      ctx.fillStyle = look.ok;
      ctx.fillRect(sx - 3.5, sy - Math.min(h, limit), 7, Math.min(h, limit));
      if (h > limit) {
        ctx.fillStyle = look.route;
        ctx.fillRect(sx - 3.5, sy - h, 7, h - limit);
        ctx.fillStyle = look.limit;
        ctx.fillRect(sx - 6.5, sy - limit - 1, 13, 2);
      }
      drawn.marks += 1;
    }

    // The timed stops. One the bus has passed shows its result; one still
    // ahead is a plain ring; the stop the clock is at has a second ring.
    if (!state.network && !pick) stops.forEach((s, i) => {
      const [sx, sy, on] = screen(s.x, s.z);
      if (!on) return;
      const passed = s.t != null && s.t <= now;
      if (i === state.current) {
        ctx.beginPath();
        ctx.arc(sx, sy, 11.5, 0, Math.PI * 2);
        ctx.lineWidth = 5;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = look.ink;
        ctx.stroke();
      }
      if (passed && KEY[s.result]) shape(KEY[s.result], sx, sy, 5.4, look[s.result === "on_time" ? "ok" : s.result], look.casing);
      else {
        ctx.beginPath();
        ctx.arc(sx, sy, 4.6, 0, Math.PI * 2);
        ctx.fillStyle = look.casing;
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = look.ink;
        ctx.stroke();
      }
      drawn.stops += 1;
    });

    // The buses, the followed one last.
    const order = [...all].sort((a, b) => (a.id === state.bus) - (b.id === state.bus));
    for (const b of order) {
      const focus = b.id === state.bus, [sx, sy, on] = screen(b.p[0], b.p[1]);
      b.screen = b.top = null;
      if (state.towers && !focus) continue;
      if (!on) continue;
      const dx = Math.cos(b.ang ?? 0), dy = -Math.sin(b.ang ?? 0);
      if (b.hero) {
        // The story's bus: a dot on the route line, with a nose that points
        // the way it goes. A dashed ring: it stands at an old report.
        const r = 7.5;
        if (b.held) {
          ctx.beginPath();
          ctx.arc(sx, sy, 17, 0, Math.PI * 2);
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = look.ink;
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.beginPath();
          ctx.moveTo(sx + dx * (r + 8.5), sy + dy * (r + 8.5));
          ctx.lineTo(sx + dx * (r + 1) - dy * 5.2, sy + dy * (r + 1) + dx * 5.2);
          ctx.lineTo(sx + dx * (r + 1) + dy * 5.2, sy + dy * (r + 1) - dx * 5.2);
          ctx.closePath();
          ctx.fillStyle = look.route;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = look.casing;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(sx, sy, r + 4.6, 0, Math.PI * 2);
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = look.route;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = look.route;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
      } else if (b.plain) {
        // A stop record's bus (F2): plain ink in a ring, no status color. A dashed ring: it stands at a report
        // at least a second old (a report made that very second is a fresh fix, handoff section 21, finding 5).
        ctx.beginPath();
        ctx.arc(sx, sy, 12, 0, Math.PI * 2);
        ctx.lineWidth = 4;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
        ctx.lineWidth = 1.8;
        if (b.held && (b.age ?? 1) >= 1) ctx.setLineDash([3, 3]);
        ctx.strokeStyle = look.ink;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(sx, sy, 6.2, 0, Math.PI * 2);
        ctx.fillStyle = look.ink;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
      } else if (b.faint) {
        ctx.globalAlpha = .6;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = look.faint;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = look.casing;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        const key = b.state?.key ?? "untimed", color = look[{"on-time": "ok", early: "early", late: "late"}[key] ?? "none"];
        if (focus) {
          ctx.beginPath();
          ctx.arc(sx, sy, 13, 0, Math.PI * 2);
          ctx.lineWidth = 2;
          ctx.strokeStyle = look.ink;
          ctx.stroke();
        }
        if (b.held) {
          ctx.beginPath();
          ctx.arc(sx, sy, 10, 0, Math.PI * 2);
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = look.ink;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        shape(key, sx, sy, focus ? 7 : 5.6, color, look.casing);
      }
      drawn.buses += 1;
      b.screen = [sx, sy, true];
      b.top = [sx, sy - (b.hero ? 16 : focus ? 14 : 9), true];
    }
    frames += 1;
  }

  // The opening screen: the route, plain stop marks and the story's bus, at
  // the sizes of the reference design. `q.small`: a phone's sizes;
  // `q.only`: the stops to mark (indexes), or null for every stop.
  function quiet(q, all) {
    const c = look.front, dot = (x, y, r, color) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); };
    ctx.lineJoin = ctx.lineCap = "round";
    line(featured, q.small ? 5 : 8, c.casing);
    line(featured, q.small ? 3 : 4.8, c.route);
    drawn = {buses: 0, stops: 0, reports: 0, marks: 0};
    stops.forEach((s, i) => {
      if (q.only && !q.only.includes(i)) return;
      const [sx, sy] = screen(s.x, s.z);
      dot(sx, sy, q.small ? 5 : 6, c.ring);
      dot(sx, sy, q.small ? 3 : 3.5, c.dot);
      drawn.stops += 1;
    });
    for (const b of all) {
      b.screen = b.top = null;
      if (!b.hero) continue;
      const [sx, sy] = screen(b.p[0], b.p[1]);
      dot(sx, sy, q.small ? 10 : 14, c.casing);
      dot(sx, sy, q.small ? 8 : 10, c.bus);
      dot(sx, sy, q.small ? 2 : 4, c.casing);
      b.screen = b.top = [sx, sy, true];
      drawn.buses += 1;
    }
    frames += 1;
  }

  // --- the detail layer (a stop record) ---
  // detail.json once, then each tile once: {img, night} when it has come, null on its way, false when it failed.
  let detailList = null, detailAsked = false;
  const detailTiles = new Map();
  function detailTile(t) {
    const have = detailTiles.get(t.file);
    if (have !== undefined) return have || null;
    detailTiles.set(t.file, null);
    const img = new Image();
    img.decoding = "async";
    img.src = new URL(t.file, geo.base).href;
    img.decode().then(() => {
      if (disposed) return;
      detailTiles.set(t.file, {img, night: null});
      onDetail?.();
    }, () => { if (!disposed) detailTiles.set(t.file, false); });
    return null;
  }
  // Draw the tiles that the map shows, over the picture: how many were drawn.
  function drawDetail() {
    if (!detailAsked) {
      detailAsked = true;
      fetch(new URL("detail.json", geo.base).href).then(r => (r.ok ? r.json() : null)).then(d => {
        if (disposed || !Array.isArray(d?.tiles) || !(d.scale > 0)) return;
        detailList = d;
        onDetail?.();
      }, () => {});
    }
    if (!detailList) return 0;
    // The picture's own pixels for a screen pixel: below DETAIL_FROM the picture is sharp enough.
    if (V.k * dpr <= (pic.width / E.width) * DETAIL_FROM) return 0;
    const u = detailList.scale, x0 = V.x - (W / 2 + V.ox) / V.k, z0 = V.z - (H / 2 + V.oy) / V.k, x1 = x0 + W / V.k, z1 = z0 + H / V.k;
    const seen = detailList.tiles.filter(t => {
      const tx = E.x0 + t.x / u, tz = E.y0 + t.y / u;
      return tx < x1 && tx + t.width / u > x0 && tz < z1 && tz + t.height / u > z0;
    });
    if (seen.length > DETAIL_MOST) return 0;
    let n = 0;
    for (const t of seen) {
      const got = detailTile(t);
      if (!got) continue;
      const src = look === LOOKS.dark ? (got.night ??= shade(got.img)) : got.img;
      const [sx, sy] = screen(E.x0 + t.x / u, E.y0 + t.y / u);
      // A third of a pixel more on each side, so that two tiles meet without a hairline.
      const pad = .35;
      ctx.drawImage(src, sx - pad, sy - pad, (t.width / u) * V.k + pad * 2, (t.height / u) * V.k + pad * 2);
      n += 1;
    }
    return n;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    detailTiles.clear();
    watcher.disconnect();
    night = null;
    canvas.width = canvas.height = 0;
  }

  return {
    kind: front ? "summary" : "flat", render, screen, resize, setLook, dispose, frame, fit,
    setNetwork(paths) { network = paths ?? []; },
    setFeatured(path) { featured = path; },
    setPick(paths) { pick = paths?.length ? paths : null; },
    // [{x, z, t, result}]: the timed stops of the story, in order.
    setStops(points) { stops = (points ?? []).map(p => (Array.isArray(p) ? {x: p[0], z: p[1]} : p)); },
    setPillars(items) { pillars = items ?? []; },
    // [{t, x, z}]: the GPS reports of the story's bus.
    setReports(points) { reports = points ?? []; },
    details() {},
    // A tag over a delay mark sits this many pixels above the stop for each minute.
    unitPerMinute: PX_PER_MIN,
    // Pixels for one scene unit in the last frame, and the camera distance for a number of them.
    k: () => V.k, distOf, kOf,
    // What the view needs of this file's own rules, so that it loads this file only with the flat map.
    maxK: MAX_K, spread, scaleLength,
    // For tests and measurements: what was drawn in the last frame.
    info: () => ({kind: front ? "summary" : "flat", picture: pic.file, width: W, height: H, k: V.k, center: [V.x, V.z], frames, ...drawn,
      detailTiles: [...detailTiles].filter(([, v]) => v).map(([f]) => f)}),
    loseContext() {},
  };
}
