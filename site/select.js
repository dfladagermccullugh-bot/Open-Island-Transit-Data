// A select box that shows the whole of what is picked. With large text on a
// small screen a browser cuts it ("Novem…"), so the box draws the same words
// itself, on as many lines as they need, over the native select (`data-value`,
// `.whole-value` in _components.scss; Figma 75:4383). The select keeps its
// options, keys, name and value. A "·" ends a line, and words in brackets stay
// together.
import {h} from "./lib.js";

export function wholeSelect(select) {
  const box = h("span", {class: "rx-select whole-value"}, select);
  const say = () => { box.dataset.value = (select.selectedOptions[0]?.text ?? "").replaceAll(" · ", "\n").replace(/\(.*\)/, words => words.replaceAll(" ", "\u00a0")); };
  for (const kind of ["change", "input"]) select.addEventListener(kind, say);
  // The page's own code picks too (Back, a link, a stop that is loading), and
  // a browser says nothing of that.
  for (const key of ["value", "selectedIndex"]) {
    const own = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, key);
    Object.defineProperty(select, key, {configurable: true, get() { return own.get.call(this); }, set(v) { own.set.call(this, v); say(); }});
  }
  new MutationObserver(say).observe(select, {childList: true});
  say();
  return box;
}
