// The tags drawn over the Service Atlas's 3D view: bus numbers, stop names,
// town names. Each is a real element on top of the canvas, so it can be
// clicked, focused and read.
//
// A tag is placed only where it is clear: on the stage, away from the tags
// already placed, and never under a control or the panel (`obstacles`), so a
// tag that shows can always be pressed. What is not tagged is still in the
// panel's lists.

const SVG = "http://www.w3.org/2000/svg";

// Fill an element from parts: a string is text, {b}, {i} and {mono} are
// text in a child element. Names from the feed are only ever text nodes.
export function fill(el, parts) {
  el.replaceChildren(...[].concat(parts).filter(p => p != null && p !== "").map(p => {
    if (typeof p === "string") return document.createTextNode(p);
    if (p instanceof Node) return p;
    const [tag, text] = Object.entries(p)[0];
    const child = document.createElement(tag === "mono" ? "span" : tag);
    if (tag === "mono") child.className = "atlas-mono";
    child.textContent = text;
    return child;
  }));
  return el;
}

export function icon(path, {filled = false} = {}) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", path);
  if (filled) p.style.fill = "currentColor";
  svg.append(p);
  return svg;
}

// makeLabels(layer, stage, () => [element, ...]) -> {frame(draw)}
// `draw(place)` is called once a frame; place(id, parts, [x, y, shown],
// className, {click, width, dy, label}) puts one tag, if there is room.
export function makeLabels(layer, stage, obstacles) {
  const made = new Map();
  function frame(draw) {
    const used = [], seen = new Set();
    const W = stage.clientWidth, H = stage.clientHeight, box = stage.getBoundingClientRect();
    const blocked = obstacles().filter(el => el && !el.hidden && el.offsetParent !== null).map(el => {
      const r = el.getBoundingClientRect();
      return [r.left - box.left - 6, r.top - box.top - 6, r.right - box.left + 6, r.bottom - box.top + 6];
    });
    const place = (id, parts, coords, className, {click = null, width = 80, dy = 0, label = null, height = 30} = {}) => {
      if (!coords) return false;
      const [x, y0, shown] = coords, y = y0 + dy;
      if (!shown || x < width / 2 + 3 || x > W - width / 2 - 3 || y < 38 || y > H - 8) return false;
      if (used.some(([a, b, w]) => Math.abs(a - x) < (w + width) / 2 + 5 && Math.abs(b - y) < 41)) return false;
      // The tag's own box: it hangs above its point.
      const left = x - width / 2, right = x + width / 2, top = y - height, bottom = y;
      if (blocked.some(([l, t, r, b]) => left < r && right > l && top < b && bottom > t)) return false;
      used.push([x, y, width]);
      seen.add(id);
      let el = made.get(id);
      const want = click ? "BUTTON" : "DIV";
      if (!el || el.tagName !== want) {
        el?.remove();
        el = document.createElement(want.toLowerCase());
        if (click) el.type = "button";
        el.dataset.tag = id;
        made.set(id, el);
        layer.append(el);
      }
      const key = JSON.stringify(parts);
      if (el.dataset.key !== key) { fill(el, parts); el.dataset.key = key; }
      if (el.className !== className) el.className = className;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.onclick = click;
      if (label) el.setAttribute("aria-label", label); else el.removeAttribute("aria-label");
      return true;
    };
    draw(place);
    for (const [id, el] of made) if (!seen.has(id)) { el.remove(); made.delete(id); }
  }
  return {frame, clear() { for (const el of made.values()) el.remove(); made.clear(); }};
}
