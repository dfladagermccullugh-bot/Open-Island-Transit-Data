// Runs on every page, with or without charts: the navbar's status pill, the
// footer's "data through" date, the data and docs tabs, the plain-language
// hints on underlined terms, the live collector badge on the home page, and
// opening folded sections for printing.

import {copyText, longDate, watchStatusPill} from "./lib.js";

// The site's own address, whatever page this is (the 404 page can be shown
// at any depth).
const ROOT = new URL(".", import.meta.url);

// --- footer ------------------------------------------------------------------

// Says which service day the figures run through and, when the publishing
// gate's report is there, how many of its rules they passed and when. The
// file is written when the site is built (scripts/site_data.py).
// build.json, read once for the footer and the status pill.
const BUILD = fetch(new URL("data/build.json", ROOT))
  .then(r => (r.ok ? r.json() : null))
  .catch(() => null);

async function showDataThrough() {
  const slot = document.getElementById("data-through");
  if (!slot) return;
  try {
    const build = await BUILD;
    const text = longDate(build?.data_through);
    if (text) {
      slot.textContent = `Data through ${text}`;
      slot.dataset.date = build.data_through;
    }
    const gate = build?.gate;
    const ran = longDate(gate?.ran_at?.slice(0, 10));
    if (gate?.rules && ran) {
      const link = document.createElement("a");
      link.href = new URL("limits.html#gate", ROOT).href;
      link.textContent = `Passed ${gate.rules} data consistency checks on ${ran}`;
      slot.append(text ? " · " : "", link);
    }
  } catch (e) {
    // No date is better than a wrong one.
  }
}

// --- hints on terms ----------------------------------------------------------

// An underlined term explains itself. Pointing at it, tabbing to it or
// tapping it shows the explanation in one small box; Escape, tabbing away or
// tapping elsewhere closes it. Screen readers get the same words as the
// term's description, whether or not the box is showing.
function setUpTerms() {
  const terms = [...document.querySelectorAll(".term[data-tip]")];
  if (!terms.length) return;

  const bubble = document.createElement("div");
  bubble.className = "term-tip";
  bubble.hidden = true;
  document.body.append(bubble);
  let shown = null;

  const place = term => {
    const box = term.getBoundingClientRect();
    const margin = 8;
    bubble.style.maxWidth = `${Math.min(320, innerWidth - 2 * margin)}px`;
    bubble.style.left = "0px";
    bubble.style.top = "0px";
    const size = bubble.getBoundingClientRect();
    const left = Math.max(margin, Math.min(box.left, innerWidth - size.width - margin));
    const below = box.bottom + 6;
    const top = below + size.height > innerHeight - margin && box.top - 6 - size.height > margin
      ? box.top - 6 - size.height
      : below;
    bubble.style.left = `${left + scrollX}px`;
    bubble.style.top = `${top + scrollY}px`;
  };
  const show = term => {
    shown = term;
    bubble.textContent = term.dataset.tip;
    bubble.hidden = false;
    term.setAttribute("aria-expanded", "true");
    place(term);
  };
  const hide = () => {
    if (!shown) return;
    shown.setAttribute("aria-expanded", "false");
    shown = null;
    bubble.hidden = true;
  };

  terms.forEach((term, i) => {
    const note = document.createElement("span");
    note.id = `term-note-${i}`;
    note.className = "visually-hidden";
    note.textContent = term.dataset.tip;
    term.after(note);
    term.setAttribute("role", "button");
    term.setAttribute("tabindex", "0");
    term.setAttribute("aria-describedby", note.id);
    term.setAttribute("aria-expanded", "false");
    term.addEventListener("mouseenter", () => show(term));
    term.addEventListener("mouseleave", ev => {
      // Moving onto the box itself keeps it open, so its text can be read
      // and selected.
      if (ev.relatedTarget !== bubble) hide();
    });
    term.addEventListener("focus", () => show(term));
    term.addEventListener("blur", hide);
    term.addEventListener("click", () => (shown === term && !term.matches(":hover") ? hide() : show(term)));
    term.addEventListener("keydown", ev => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        if (shown === term) hide();
        else show(term);
      }
    });
  });
  bubble.addEventListener("mouseleave", hide);
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape") hide();
  });
  document.addEventListener("pointerdown", ev => {
    if (shown && !shown.contains(ev.target) && !bubble.contains(ev.target)) hide();
  });
  addEventListener("resize", () => shown && place(shown));
}

// --- printing ----------------------------------------------------------------

// A printed page cannot be unfolded, so open every folded section first and
// put each back as it was afterwards.
function setUpPrinting() {
  let opened = [];
  addEventListener("beforeprint", () => {
    opened = [...document.querySelectorAll("details:not([open])")];
    for (const d of opened) d.open = true;
  });
  addEventListener("afterprint", () => {
    for (const d of opened) d.open = false;
    opened = [];
  });
}

// --- copying code -------------------------------------------------------------

// Each block of example code gets a button that copies it.
function setUpCopying() {
  for (const block of document.querySelectorAll(".copyable pre")) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "copy";
    button.textContent = "Copy";
    button.setAttribute("aria-label", "Copy this code");
    copyText(button, () => block.innerText);
    block.parentElement.insertBefore(button, block);
  }
}

// --- the data and docs tabs ------------------------------------------------

// The eight data and docs pages share a list of links (_docs-nav.qmd): beside
// the page at a desk, a row that scrolls sideways on a narrow screen. The open
// page's link says so to screen readers and is highlighted.
function markTabs() {
  const here = location.pathname.split("/").pop() || "index.html";
  // On every data and docs page, the navbar's Data & docs link is the current
  // section too (DUE-56), not only on the hub it opens.
  // The tracking comparison is a page under Compare in the same way.
  const section = document.querySelector(".docs-nav") ? "docs.html" : document.querySelector(".tracking-screen") ? "compare.html" : null;
  if (section) {
    const top = document.querySelector("#navbarCollapse > ul.navbar-nav");
    for (const a of top?.querySelectorAll(":scope > li > a.nav-link") ?? []) {
      if (!(a.getAttribute("href") ?? "").endsWith(section)) continue;
      a.classList.add("active");
      if (!a.hasAttribute("aria-current")) a.setAttribute("aria-current", "true");
    }
  }
  for (const a of document.querySelectorAll(".docs-nav a")) {
    // A monthly report is a page under Download data.
    const under = here.startsWith("report-") && a.getAttribute("href") === "data.html";
    if (a.getAttribute("href") !== here && !under) continue;
    a.classList.add("active");
    a.setAttribute("aria-current", under ? "true" : "page");
    // In a row that scrolls sideways the open page's link starts in view.
    const row = a.closest(".docs-nav");
    if (row.scrollWidth > row.clientWidth) row.scrollLeft = a.offsetLeft - row.offsetLeft - 16;
  }
  // Below 1,240 pixels the list of sections has no room beside the text: it is
  // a fold over it (_docs-toc.qmd), a copy made when it is first opened.
  const fold = document.querySelector(".docs-toc-fold"), toc = document.querySelector("#TOC > ul");
  // It stays at the top of the window while the page scrolls, so a pressed
  // link closes it first: the section then stands under it, not behind it.
  fold?.addEventListener("click", e => { if (e.target.closest?.("a")) fold.open = false; });
  // The tables written in Markdown. On a phone each row is laid out as a short
  // block (_components.scss): its cells carry their column's name, and the
  // roles are written out, since a browser drops a table's own with its layout.
  for (const table of fold || document.querySelector(".corrections") ? document.querySelectorAll("main table.table") : []) {
    const heads = [...table.querySelectorAll("thead th")], roles = {TABLE: "table", THEAD: "rowgroup", TBODY: "rowgroup", TR: "row", TH: "columnheader", TD: "cell"};
    for (const n of [table, ...table.querySelectorAll("thead, tbody, tr, th, td")]) n.setAttribute("role", roles[n.tagName]);
    if (heads.length > 2) for (const td of table.querySelectorAll("td")) if (td.cellIndex) td.dataset.label = heads[td.cellIndex]?.textContent ?? "";
  }
  fold?.addEventListener("toggle", () => { if (toc && !fold.querySelector("ul")) fold.querySelector("nav").append(toc.cloneNode(true)); });
}

// An address that names a part of a data and docs page opens at that part.
// The charts and tables above it take their size as their files come, and the
// part had then moved by up to a screen. It is held in its place until the page
// stands still, or until the reader does anything.
function holdPart() {
  if (!document.querySelector(".docs-nav")) return;
  const named = () => { try { return document.getElementById(decodeURIComponent(location.hash.slice(1))); } catch (e) { return null; } };
  // A jump inside the page stands where a new address stands. Quarto moves it
  // on by the header's height, which the part's own margin already leaves free
  // (_components.scss). Back and Forward keep the reader's place.
  let how = "";
  window.navigation?.addEventListener("navigate", e => { how = e.navigationType; });
  addEventListener("hashchange", () => { if (how !== "traverse") requestAnimationFrame(() => named()?.scrollIntoView({block: "start", behavior: "instant"})); });
  if (location.hash.length < 2 || performance.getEntriesByType("navigation")[0]?.type !== "navigate") return;
  const part = named(), main = document.querySelector("main");
  if (!part || !main) return;
  const seen = new ResizeObserver(() => part.scrollIntoView({block: "start", behavior: "instant"})), over = new AbortController();
  const stop = () => { seen.disconnect(); over.abort(); };
  for (const act of ["wheel", "touchstart", "pointerdown", "keydown", "hashchange", "popstate"]) addEventListener(act, stop, {signal: over.signal, passive: true, capture: true});
  seen.observe(main);
  addEventListener("load", () => setTimeout(stop, 4000), {signal: over.signal});
}

// --- the status pill -----------------------------------------------------------

async function startStatusPill() {
  const pill = document.getElementById("status-pill");
  if (!pill) return;
  const build = await BUILD;
  watchStatusPill(pill, build?.data_through);
}

// The search under the data and docs tabs, loaded only on those pages.
function startDocsSearch() {
  if (document.getElementById("docs-search") == null) return;
  import("./docs-search.js").then(m => m.setUpDocsSearch()).catch(() => {});
}

// The wordmark of the Service Atlas frames: "Island Transit Data", the last
// word in the accent. The words stay one text for screen readers.
function markWordmark() {
  const title = document.querySelector(".navbar .navbar-title");
  const text = title?.firstChild;
  if (!title || title.querySelector(".brand-accent") || text?.nodeType !== Node.TEXT_NODE || !/ Data$/.test(text.data)) return;
  text.data = text.data.replace(/Data$/, "");
  const accent = document.createElement("span");
  accent.className = "brand-accent";
  accent.textContent = "Data";
  title.append(accent);
}

// The Overview's one action in the header of a phone or a tablet (Figma 4:18).
// The page's own link says which page it is; at a desk the sections are there.
function addHeaderAction() {
  const brand = document.querySelector(".navbar .navbar-brand-container");
  if (!brand || !document.querySelector(".overview") || document.querySelector(".nav-action")) return;
  const a = document.createElement("a");
  a.className = "nav-action";
  a.href = "replay.html";
  const arrow = document.createElement("span");
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "→";
  a.append("Replay", arrow);
  brand.after(a);
}

// The header's two controls in words. Each name holds the word on the button
// ("Theme", "Menu", "Close"; _components.scss draws them), and the state is
// in aria-checked and aria-expanded. Escape closes the menu and puts the
// keyboard back on its button. Where the header has no room, Theme is the
// last row of the menu: a second switch, which Quarto keeps in step.
function setUpHeader() {
  const menu = document.querySelector(".navbar .navbar-toggler"), list = document.getElementById("navbarCollapse");
  const theme = document.querySelector(".navbar .quarto-color-scheme-toggle");
  if (theme) {
    theme.setAttribute("aria-label", "Dark theme");
    theme.title = "Dark theme";
    if (list) {
      const row = document.createElement("div"), copy = theme.cloneNode(true);
      row.className = "menu-theme";
      row.append(copy);
      list.append(row);
    }
  }
  if (!menu || !list) return;
  const name = () => menu.setAttribute("aria-label", menu.getAttribute("aria-expanded") === "true" ? "Close menu" : "Menu");
  name();
  new MutationObserver(name).observe(menu, {attributes: true, attributeFilter: ["aria-expanded"]});
  document.querySelector(".navbar").addEventListener("keydown", e => {
    if (e.key !== "Escape" || !list.classList.contains("show")) return;
    e.preventDefault();
    menu.click();
    menu.focus();
  });
}

function start() {
  markWordmark();
  setUpHeader();
  addHeaderAction();
  markTabs();
  holdPart();
  startDocsSearch();
  startStatusPill();
  showDataThrough();
  setUpTerms();
  setUpPrinting();
  setUpCopying();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
