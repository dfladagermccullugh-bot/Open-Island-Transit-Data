// A select box that shows the whole of what is picked, once: when the words do
// not fit, or the text is large, the box draws them over the native select
// (docs/service-atlas.md). The select keeps its options, keys, name and value.
import {h} from "./lib.js";

const LARGE = 20; // pixels: text at 125% or more
let pen = null;

// {main, more, under}: the first line, the line after it, and the line below the box.
const split = text => { const [main, ...more] = text.split(" · "); return {main, more: more.join(" · ")}; };

// `lead`: the picked value is the page's own heading, so the box always draws it.
export function wholeSelect(select, parts = split, {lead = false} = {}) {
  const main = h("b"), more = h("span"), under = h("span", {class: "picked-under", "aria-hidden": "true"});
  const drawn = h("span", {class: "picked-words", "aria-hidden": "true"}, main, more);
  const box = h("span", {class: `rx-select whole-value${lead ? " as-title drawn" : ""}`}, select, drawn, under);
  const fit = () => {
    if (!select.clientWidth) return;
    const s = getComputedStyle(select), size = parseFloat(s.fontSize);
    pen ??= document.createElement("canvas").getContext("2d");
    pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const room = select.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    box.classList.toggle("large", size >= LARGE);
    box.classList.toggle("drawn", lead || size >= LARGE || pen.measureText(select.selectedOptions[0]?.text ?? "").width > room);
  };
  const say = () => {
    const option = select.selectedOptions[0], said = option ? parts(option.text, option.value) : {};
    // A short count in brackets stays together: "(10 routes)".
    const [, name, tail] = (said.main ?? "").match(/^(.*?)( \([^()]{1,12}\))?$/);
    main.replaceChildren(name, tail ? h("span", {class: "picked-count"}, ` ${tail.slice(1).replaceAll(" ", "\u00a0")}`) : "");
    more.textContent = said.more ?? "";
    under.textContent = said.under ?? "";
    fit();
  };
  for (const kind of ["change", "input"]) select.addEventListener(kind, say);
  // The page's own code picks too, and a browser says nothing of that.
  for (const key of ["value", "selectedIndex"]) {
    const own = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, key);
    Object.defineProperty(select, key, {configurable: true, get() { return own.get.call(this); }, set(v) { own.set.call(this, v); say(); }});
  }
  // An option can also change its words while it stays picked (a direction with no bus that day).
  new MutationObserver(say).observe(select, {childList: true, subtree: true, characterData: true});
  new ResizeObserver(fit).observe(select);
  document.fonts?.ready.then(fit);
  say();
  return box;
}
