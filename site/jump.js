// The jump box at the top of the home page: type a route number or a stop
// name, pick one, and go to its page (routes.html#60 or stops.html#<id>).
//
// It follows the ARIA 1.2 combobox pattern with a listbox popup: the text box
// keeps focus, aria-expanded says whether the list is open, and
// aria-activedescendant names the option the arrow keys are on.
//   Down / Up        open the list, move through the options
//   Alt + Down       open the list without moving
//   Enter            go to the option the arrows are on, or the first match
//   Escape           close the list; a second Escape clears the box
// A click on the box, or the focus arriving in it, opens the list of routes.
// When nothing matches, a short panel says so under the box, with links to
// browse every route and every stop (DUE-63).
// The markup is in index.qmd, so the box takes its place before the data
// loads and the page does not shift; jumpBox only wires it up.

const MAX_SHOWN = 8;

const fold = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, " ").trim();

// How well an item matches the typed text: lower is better, null is no match.
// A route's number or a stop's number typed in full matches best; a stop's
// number matches from its first three digits. Words in any order match last
// ("ferry clinton" finds Clinton Ferry Terminal; DUE-63).
export function score(item, query) {
  const q = fold(query).replace(/^(route|stop) /, "");
  if (!q) return null;
  if (item.kind === "route" && fold(item.short) === q) return 0;
  const code = fold(item.code);
  if (code && code === q) return 0;
  const text = fold(item.text);
  if (text.startsWith(q)) return 1;
  if (` ${text}`.includes(` ${q}`)) return 2;
  if (text.includes(q)) return 3;
  if (code && /^\d{3,}$/.test(q) && code.startsWith(q)) return 3;
  // Every word in any order: in the name itself first, then anywhere.
  const words = q.split(" ");
  const has = t => words.length > 1 && words.every(w => ` ${t}`.includes(` ${w}`));
  if (has(fold(item.label))) return 4;
  if (has(text)) return 5;
  return null;
}

// The options for a query, best first; routes before stops on a tie.
export function matches(items, query, max = MAX_SHOWN) {
  return items
    .map((item, i) => ({item, i, s: score(item, query)}))
    .filter(x => x.s != null)
    .sort((a, b) => a.s - b.s || (a.item.kind === b.item.kind ? a.i - b.i : a.item.kind === "route" ? -1 : 1))
    .slice(0, max)
    .map(x => x.item);
}

// root: the element holding input[role=combobox], the listbox and a status
// line (.jump-status); items: [{kind, label, sub, href, short, text}].
// The docs search (docs-search.js) passes its own matching, what an empty box
// shows, the kind's name and the line said when nothing matches.
export function jumpBox(root, items, {
  go = href => { location.href = href; },
  match = matches,
  initial = all => all.filter(x => x.kind === "route").slice(0, MAX_SHOWN),
  kindName = item => (item.kind === "route" ? "Route" : "Stop"),
  none = "No route or stop matches.",
  // Links shown under the box when nothing matches: [[text, href], ...].
  browse = [],
  // What an empty box lists, said to screen readers: (n) => "8 routes".
  listed = n => `${n} ${n === 1 ? "route" : "routes"}`,
} = {}) {
  const input = root.querySelector("[role=combobox]");
  const list = root.querySelector("[role=listbox]");
  const status = root.querySelector(".jump-status");
  let shown = [];
  let active = -1;
  // The visible "nothing matches" panel (only when there are links to offer).
  let empty = null;
  if (browse.length) {
    empty = document.createElement("div");
    empty.className = "jump-empty";
    empty.hidden = true;
    // A press in the panel, on a link too, keeps the focus in the box, so the
    // panel stays until the link opens (some browsers do not focus a link
    // that is pressed). Tab still reaches the links.
    empty.addEventListener("mousedown", e => e.preventDefault());
    list.after(empty);
  }
  const showEmpty = q => {
    if (!empty) return;
    if (q == null) { empty.hidden = true; return; }
    const say = document.createElement("p");
    say.textContent = `${none.replace(/\.$/, "")} “${q.trim()}”.`;
    const links = document.createElement("p");
    links.append("Browse ");
    browse.forEach(([text, href], k) => {
      const a = document.createElement("a");
      a.href = href;
      a.textContent = text;
      if (k > 0) links.append(k === browse.length - 1 ? " or " : ", ");
      links.append(a);
    });
    links.append(".");
    empty.replaceChildren(say, links);
    empty.hidden = false;
  };

  const setActive = i => {
    active = i;
    [...list.children].forEach((li, k) => {
      li.setAttribute("aria-selected", String(k === i));
      li.classList.toggle("active", k === i);
    });
    if (i >= 0) {
      input.setAttribute("aria-activedescendant", list.children[i].id);
      list.children[i].scrollIntoView?.({block: "nearest"});
    } else input.removeAttribute("aria-activedescendant");
  };

  const close = () => {
    list.hidden = true;
    showEmpty(null);
    input.setAttribute("aria-expanded", "false");
    setActive(-1);
  };

  const open = () => {
    const q = input.value;
    shown = q.trim() ? match(items, q) : initial(items);
    list.replaceChildren(...shown.map((item, k) => {
      const li = document.createElement("li");
      li.id = `${list.id}-${k}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", "false");
      const kind = document.createElement("span");
      kind.className = "jump-kind";
      kind.textContent = kindName(item);
      const label = document.createElement("span");
      label.className = "jump-label";
      label.textContent = item.label;
      li.append(kind, " ", label);
      if (item.sub) {
        const sub = document.createElement("span");
        sub.className = "jump-sub";
        sub.textContent = item.sub;
        li.append(" ", sub);
      }
      // Keep focus in the box while the pointer picks an option.
      li.addEventListener("mousedown", e => e.preventDefault());
      li.addEventListener("click", () => go(item.href));
      return li;
    }));
    const nothing = shown.length === 0;
    list.hidden = nothing;
    input.setAttribute("aria-expanded", String(!nothing));
    setActive(-1);
    showEmpty(nothing && q.trim() ? q : null);
    if (status) {
      status.textContent = !q.trim() ? (nothing ? "" : `${listed(shown.length)}. Type to search, or use the arrow keys to pick one.`)
        : nothing ? none : `${shown.length} ${shown.length === 1 ? "match" : "matches"}. Use the arrow keys to pick one.`;
    }
  };

  input.addEventListener("input", open);
  // A click on the box, or the focus arriving, opens the list (DUE-63).
  input.addEventListener("focus", () => { if (list.hidden) open(); });
  input.addEventListener("click", () => { if (list.hidden) open(); });
  input.addEventListener("keydown", e => {
    const isOpen = !list.hidden;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) { open(); if (e.altKey) return; }
      if (shown.length) setActive(active < shown.length - 1 ? active + 1 : 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) open();
      if (shown.length) setActive(active > 0 ? active - 1 : shown.length - 1);
    } else if (e.key === "Enter") {
      const pick = active >= 0 ? shown[active] : input.value.trim() ? match(items, input.value, 1)[0] : null;
      if (pick) { e.preventDefault(); go(pick.href); }
    } else if (e.key === "Escape") {
      if (isOpen || (empty && !empty.hidden)) { e.preventDefault(); close(); }
      else if (input.value) { e.preventDefault(); input.value = ""; if (status) status.textContent = ""; }
    }
  });
  // Tab leaves the box (a list that scrolls would take it), which closes it.
  list.tabIndex = -1;
  root.addEventListener("focusout", e => { if (!root.contains(e.relatedTarget)) close(); });
  input.disabled = false;
  root.classList.add("ready");
  return {input, list, open, close};
}

// The items: every route (from the route map), then every timetable stop
// (views/stops/index.json), each saying where it goes.
export function jumpItems({routes = [], stops = [], routeTitle, routeSub, routeSlug, longName}) {
  const byId = Object.fromEntries(routes.map(r => [r.route_id, r]));
  const routeItems = routes.map(r => {
    const title = routeTitle(r);
    return {kind: "route", label: title, sub: routeSub(r), short: r.short_name || "", href: `routes.html#${routeSlug(r, r.route_id)}`,
      text: `${r.short_name ?? ""} ${title} ${routeSub(r)} ${longName(r.long_name) ?? ""}`};
  });
  const stopItems = stops.map(s => {
    const names = (s.routes ?? []).map(id => byId[id]?.short_name || longName(byId[id]?.long_name) || id);
    const sub = names.length ? `${names.length === 1 ? "Route" : "Routes"} ${names.join(", ")}` : "";
    return {kind: "stop", label: s.name, sub: `Stop ${s.stop_id}${sub ? ` · ${sub}` : ""}`, short: "", code: String(s.stop_id),
      href: `stops.html#${encodeURIComponent(s.stop_id)}`, text: s.name};
  });
  return [...routeItems, ...stopItems];
}
