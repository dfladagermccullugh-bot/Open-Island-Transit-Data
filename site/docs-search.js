// The search box under the Data & Docs tabs (_docs-nav.qmd, DUE-56): find a
// section of the eight data and docs pages by its words. The index
// (docs-search.json, scripts/docs_search.py) is built with the site and loads
// only when the box is first used. The box is the home page's combobox
// (jump.js) with its own matching.

import {jumpBox} from "./jump.js";

const MAX_SHOWN = 8;

const fold = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9%]+/g, " ").trim();

// The sections that hold every typed word, best first: more words in the
// title, then a title that starts with the query, then the pages' order.
export function search(items, query, max = MAX_SHOWN) {
  const words = fold(query).split(" ").filter(w => w.length > 1 || /\d/.test(w));
  if (!words.length) return [];
  const q = words.join(" ");
  return items
    .map((item, i) => {
      if (!words.every(w => item.haystack.includes(w))) return null;
      const inTitle = words.filter(w => item.titleText.includes(w)).length;
      return {item, i, s: -2 * inTitle - (item.titleText.startsWith(q) ? 1 : 0)};
    })
    .filter(Boolean)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, max)
    .map(x => x.item);
}

// The index's entries as combobox items.
export function searchItems(index) {
  return (index?.items ?? []).map(e => ({
    kind: "doc", label: e.title, sub: "", href: e.href,
    page: e.page, titleText: ` ${fold(e.title)}`.trim(), haystack: ` ${fold(`${e.title} ${e.page} ${e.text}`)} `,
  }));
}

export function setUpDocsSearch(root = document.getElementById("docs-search")) {
  if (root == null) return null;
  const input = root.querySelector("[role=combobox]");
  const status = root.querySelector(".jump-status");
  const items = [];
  const box = jumpBox(root, items, {
    match: search,
    initial: () => [],
    kindName: item => item.page,
    none: "No section matches. Try fewer or other words.",
  });
  let loading = null;
  const load = () => {
    loading ??= fetch(new URL("docs-search.json", document.baseURI))
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(index => {
        items.push(...searchItems(index));
        if (input.value.trim() && document.activeElement === input) box.open();
      })
      .catch(() => {
        loading = null;
        if (status) {
          status.textContent = "The search could not be loaded. Try again.";
          status.classList.remove("visually-hidden");
        }
      });
    return loading;
  };
  input.addEventListener("focus", load);
  input.addEventListener("input", load);
  return box;
}
