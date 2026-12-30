// The drawings of the About box: where a bus is drawn between two GPS reports
// and after the last one. Loaded with about.css when About opens (atlas.js,
// openAbout), so that the first opening of a story does not carry them.

import {h} from "../lib.js";
import {HOLD_S, INTERPOLATE_S} from "../replay-clock.js";

// Where a bus is drawn (Figma 72:4304 to 72:4493), after the replay clock's
// own rules (replay-clock.js: INTERPOLATE_S, HOLD_S). The times are examples.
export function whereIsTheBus(flatOn) {
  const line = held => {
    const span = h("span", {class: "atlas-where-line", "aria-hidden": "true"});
    span.innerHTML = `<svg viewBox="0 0 280 28" focusable="false"><path d="M14 14H266"/><circle class="r" cx="14" cy="14" r="5"/>${held ? '<circle class="m h" cx="14" cy="14" r="11"/>' : '<circle class="r" cx="266" cy="14" r="5"/><circle class="m" cx="140" cy="14" r="11"/>'}</svg>`;
    return span;
  };
  const part = (title, text, held, end, now) => h("div", {}, h("h4", {}, title), h("p", {}, text), line(held),
    h("p", {class: "atlas-where-ends"}, h("span", {}, "10:00"), h("span", {}, end)), h("p", {class: "atlas-where-now"}, now));
  return h("div", {class: "atlas-where"}, h("h3", {}, "Where's the bus?"),
    h("p", {}, "In these examples, dots are GPS reports and the ring marks the bus."),
    h("div", {class: "atlas-where-two"},
      part("Between reports", `On the same trip, reports up to ${INTERPOLATE_S / 60} minutes apart let us estimate a position between them.`, false, "10:02", "10:01 · Estimated position"),
      part("At the last report", "If the gap is longer, the trip changes or there is no next report, the bus stays at its last reported position.", true, "No next report", "10:01 · Last GPS position")),
    h("p", {}, `A dashed ring marks a bus held at its last report. The bus disappears once that report is more than ${HOLD_S / 60} minutes old. In a trip story, the story's bus moves along its route between its reports.`,
      flatOn ? " On the flat map you can show each of its reports as a dot." : ""));
}
