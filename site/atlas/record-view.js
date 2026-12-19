// One stop record in the Service Atlas (Service Atlas P2, F2): a link from
// the Stops page, or an address with ?rec=, opens the record of one stop of
// one trip on one day. Behind the page's switch window.OITD_ATLAS_LINKS (off).
//
// The composition follows the reference design's Replay frames (desk:
// Figma 4:5; phone: 4:19), as the trip story's opening screen does: the stop,
// the selected time and one status line, with the map beside them. What the
// record is made of (its source codes, its mark, the files it was checked
// against, what its bus was reporting) is in the record evidence, one
// deliberate press away. A difference between the record and its bus (the
// bus was reporting another trip, or sent no report near that time) is one
// short line under the status, so it is seen at first glance.
//
// It is a part of the one view (atlas.js), not a second one. It has no clock,
// no address and no record of its own: it reads the view's record, second
// and state, and asks the view to change them (`api`). Loaded with a record
// only (atlas.js, loadRecordView), with its own stylesheet (record.css).
//
// Every word here comes from the record reader (record-reader.js): its
// result, its status, its difference in words and its source in words. The
// published result is never worked out again here.

import {h, longDate, shortDate} from "../lib.js";
import {differenceWords} from "./record-reader.js";

const STATE_KEY = {on_time: "on-time", early: "early", late: "late"};
const MARKS = {
  "on-time": '<circle cx="8" cy="8" r="6"/>', early: '<path d="M8 1.6 14.9 13.6H1.1z"/>',
  late: '<rect x="2.4" y="2.4" width="11.2" height="11.2" rx="1.6"/>',
  untimed: '<circle cx="8" cy="8" r="4.75" fill="none" stroke="currentColor" stroke-width="2.5"/>',
};
function mark(key) {
  const span = h("span", {class: `atlas-mark atlas-${key}`, "aria-hidden": "true"});
  span.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14" focusable="false">${MARKS[key] ?? MARKS.untimed}</svg>`;
  return span;
}
const upper = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
// "Bus 265": a bus's label as the feed has it, with "Bus" in front unless it is there already.
export const busName = id => (/^bus\b/i.test(String(id)) ? String(id) : `Bus ${id}`);

// The status line of a record, as words: {key, word, rest}.
//   key   the shape of its result: on-time, early, late, untimed
//   word  "Late", "On time", "Untimed", "No service"
//   rest  "left 5.85 min behind schedule", or why it has no time
export function statusOf(sel) {
  if (sel.timed_s == null) {
    // The record's own reason for having no time, without its first word ("untimed: …").
    const why = sel.status === "No service" ? "this day is on the list of days without service" : (sel.words ?? "").replace(/^untimed: /, "");
    return {key: "untimed", word: sel.status, rest: why};
  }
  return {key: STATE_KEY[sel.result] ?? "untimed", word: sel.status, rest: differenceWords(sel) ?? ""};
}

// The lines under the status that tell of a difference, in order: [{kind, text}].
//   other    the bus was reporting another trip (or none) at that second
//   off      the bus is not on the map at that second
//   unsure   the record is shown from this tab's copy: the replay could not be reached
export function cuesOf(result, fmtAt) {
  const out = [], sel = result.selected;
  if (result.reporting) out.push({kind: "other", text: result.reporting.trip_id ? `${busName(sel.bus)} was reporting trip ${result.reporting.trip_id} at this time` : `${busName(sel.bus)} was not reporting a trip at this time`});
  if (sel.timed_s != null && ["bus_not_drawn", "bus_missing", "bus_ambiguous"].includes(result.reason)) {
    out.push({kind: "off", text: result.reason === "bus_not_drawn" ? `${busName(sel.bus)} sent no GPS report in the 5 minutes before, so it is not on the map`
      : result.reason === "bus_ambiguous" ? "The record's bus cannot be told apart from another bus that day, so no bus is on the map" : "The record names no bus that reported that day, so no bus is on the map"});
  }
  if (result.unconfirmed) out.push({kind: "unsure", text: `Not checked just now: the replay could not be reached. This is this tab's copy${Number.isFinite(result.valid_until) ? `, kept until ${fmtAt(result.valid_until)}` : ""}`});
  return out;
}

// createRecordView(api) -> {mount, unmount, draw, evidence, focus}
//   api.root, api.stage, api.header   the view's own frame
//   api.state()     {result, card, busy}: the record on screen, the card, a read on its way
//   api.second(), api.bounds(), api.playing()
//   api.jump(t, opts), api.save(), api.play(on)
//   api.time(t), api.fmt(t, sec), api.half(t)   the view's clock words, on the record's date
//   api.wholeDay()  the fleet of the record's day at the same second, the bus followed
//   api.act(a)      a card's action
//   api.openEvidence()  the record evidence over the view
//   api.wallClock(ms)   "7:12 PM", a time of the reader's own day (when a copy expires)
export function createRecordView(api) {
  const {root, stage, header} = api;
  const region = h("span", {class: "atlas-rec-region atlas-micro"}, "WA  /  USA");
  const home = h("a", {class: "atlas-rec-home", href: "index.html"}, "Overview");
  const eyebrow = h("div", {class: "atlas-rec-eyebrow atlas-micro"});
  const title = h("h1", {tabindex: "-1"});
  const meta = h("p", {class: "atlas-rec-meta"});
  const clock = h("button", {type: "button", class: "atlas-rec-clock", "data-key": "rec-clock", "aria-haspopup": "dialog", title: "Open the record evidence"});
  const status = h("p", {class: "atlas-rec-status"});
  const cues = h("ul", {class: "atlas-rec-cues", role: "list"});
  const toRecord = h("button", {type: "button", class: "atlas-rec-to", "data-key": "rec-to"});
  // The two times a record is made of, as the Stops page's columns name them.
  const facts = h("dl", {class: "atlas-rec-facts"});
  const range = h("input", {type: "range", step: "1", class: "atlas-rec-range", "aria-label": "Time"});
  const play = h("button", {type: "button", class: "atlas-rec-play", "data-key": "rec-play", "aria-label": "Play", "aria-pressed": "false"});
  const first = h("span", {}), last = h("span", {});
  const strip = h("div", {class: "atlas-rec-strip"}, h("div", {class: "atlas-rec-strip-head atlas-micro"}, h("span", {}, "TIME  /  PACIFIC"), play), h("div", {class: "atlas-rec-scrub"}, first, range, last));
  const evidenceBtn = h("button", {type: "button", class: "atlas-rec-primary", "data-key": "rec-evidence", "aria-haspopup": "dialog"}, "Record evidence");
  const dayBtn = h("button", {type: "button", class: "atlas-rec-second", "data-key": "rec-day"}, "Whole day");
  const acts = h("div", {class: "atlas-rec-acts"}, evidenceBtn, dayBtn);
  const card = h("div", {class: "atlas-rec-card", role: "status"});
  const body = h("div", {class: "atlas-rec-body"}, meta, clock, status, cues, toRecord, facts);
  const group = h("div", {class: "atlas-rec-foot-group"}, strip, acts);
  const column = h("div", {class: "atlas-rec", role: "region", "aria-label": "Stop record"}, eyebrow, title, card, body, group);
  const over = h("div", {class: "atlas-rec-over"});
  // On a phone the slider and the two actions stand under the map, in reach of a thumb (record.css).
  const phoneTools = h("div", {class: "atlas-rec-phone-tools"});
  const phone = matchMedia("(max-width: 760px)");
  function placeTools() {
    if (phone.matches) { if (strip.parentNode !== phoneTools) phoneTools.append(strip, acts); }
    else if (strip.parentNode !== group) group.append(strip, acts);
  }
  const credits = h("p", {class: "atlas-rec-credits atlas-micro"}, "Mapzen  /  U.S. Census  /  Island Transit");
  const foot = h("div", {class: "atlas-rec-foot"}, h("span", {}, "One stop record, as published. Times are estimates from GPS reports."),
    h("a", {href: "methods.html#arrival-and-departure-times", "data-key": "rec-methods"}, "How a stop is timed   →"));

  clock.addEventListener("click", () => api.openEvidence());
  evidenceBtn.addEventListener("click", () => api.openEvidence());
  dayBtn.addEventListener("click", () => api.wholeDay());
  toRecord.addEventListener("click", () => { const r = api.state().result; if (r) api.jump(r.selected.timed_s ?? r.selected.scheduled_s); });
  play.addEventListener("click", () => api.play(!api.playing()));
  // The slider is the view's own time, to the second; its keys move as the
  // expanded view's slider does: 20 seconds, 5 minutes, the two ends.
  range.addEventListener("input", () => api.jump(+range.value, {save: false}));
  range.addEventListener("change", () => api.save());
  range.addEventListener("keydown", e => {
    const move = {ArrowRight: 20, ArrowUp: 20, ArrowLeft: -20, ArrowDown: -20, PageUp: 300, PageDown: -300}[e.key], [lo, hi] = api.bounds();
    const t = move != null ? api.second() + move : e.key === "Home" ? lo : e.key === "End" ? hi : null;
    if (t == null) return;
    e.preventDefault();
    e.stopPropagation();
    api.jump(t);
  });

  let sig = "", built = null;
  // What does not change while one record (or one card) is shown.
  function build(result, cardData, busy) {
    const sel = result?.selected ?? null, date = sel?.date ?? null;
    const year = date ? `${shortDate(date)}, ${date.slice(0, 4)}` : "";
    eyebrow.replaceChildren(h("i", {"aria-hidden": "true"}), h("span", {class: "atlas-rec-desk"}, `Stop record${year ? `    /    ${year}    /    Pacific` : ""}`),
      h("span", {class: "atlas-rec-phone"}, `Stop record${year ? `    /    ${year}` : ""}`));
    // The card: when there is no record to show, it is the whole column; when
    // a record is on screen (V4), it stands over it and the record stays.
    card.hidden = !cardData;
    root.dataset.recState = sel ? (cardData ? "record-card" : "record") : cardData ? "card" : busy ? "busy" : "empty";
    if (cardData) {
      // The reader's words, with its dates written out ("December 3, 2026") as everywhere on the site.
      const dated = text => String(text ?? "").replace(/\b(\d{4}-\d{2}-\d{2})\b/g, d => longDate(d));
      const actions = cardData.actions.map((a, k) => {
        const primary = k === 0 && (a.fresh || a.act === "retry");
        const b = a.href && !a.fresh ? h("a", {href: a.href, class: primary ? "atlas-rec-primary" : "atlas-rec-second", "data-key": `card-${k}`}, dated(a.label))
          : h("button", {type: "button", class: primary ? "atlas-rec-primary" : "atlas-rec-second", "data-key": `card-${k}`}, dated(a.label));
        if (b.tagName === "BUTTON") b.addEventListener("click", () => api.act(a));
        return b;
      });
      const words = dated(cardData.message);
      card.replaceChildren(h(sel ? "h2" : "p", {class: "atlas-rec-card-title"}, cardData.title), h("p", {class: "atlas-rec-card-text"}, words), h("div", {class: "atlas-rec-card-acts"}, ...actions));
    } else card.replaceChildren();
    body.hidden = group.hidden = phoneTools.hidden = !sel;
    if (!sel) {
      title.textContent = cardData ? cardData.title : busy ? "Checking the stop record…" : "No stop record";
      // The card's own title is the page's heading when nothing else is shown.
      card.querySelector(".atlas-rec-card-title")?.setAttribute("hidden", "");
      return;
    }
    title.textContent = sel.stop_name;
    meta.textContent = [`Route ${sel.route_name ?? sel.route_id ?? "–"}`, `Trip ${sel.trip}`, sel.bus ? busName(sel.bus) : null].filter(Boolean).join("     /     ");
    const st = statusOf(sel);
    status.className = `atlas-rec-status atlas-${st.key}`;
    status.replaceChildren(mark(st.key), h("b", {}, st.word), st.rest ? h("span", {}, ` · ${upper(st.rest)}`) : null);
    const lines = cuesOf(result, api.wallClock);
    cues.hidden = !lines.length;
    cues.replaceChildren(...lines.map(c => h("li", {class: `atlas-rec-cue atlas-rec-cue-${c.kind}`}, h("i", {"aria-hidden": "true"}), c.text)));
    const lower = text => text.replace(/ (AM|PM)/, m => m.toLowerCase());
    facts.replaceChildren(h("div", {}, h("dt", {class: "atlas-micro"}, "SCHEDULED"), h("dd", {}, lower(api.fmt(sel.scheduled_s)))),
      h("div", {}, h("dt", {class: "atlas-micro"}, sel.measure === "arrival" ? "ARRIVED" : "LEFT"), h("dd", {}, sel.timed_s == null ? "Untimed" : lower(api.fmt(sel.timed_s, true)))),
      h("div", {}, h("dt", {class: "atlas-micro"}, "DIFFERENCE"), h("dd", {}, sel.minutes_late == null ? "–" : `${sel.minutes_late >= 0 ? "+" : "−"}${Math.abs(sel.minutes_late).toFixed(2)} min`)));
    const [lo, hi] = api.bounds();
    first.textContent = api.time(lo);
    last.textContent = api.time(hi);
    range.min = lo;
    range.max = hi;
    range.disabled = play.disabled = !(hi > lo);
  }

  function draw() {
    const {result, card: cardData, busy} = api.state();
    const key = `${result?.selected?.mark ?? ""}|${result?.selected?.trip ?? ""}|${result?.selected?.seq ?? ""}|${result?.unconfirmed ?? ""}|${cardData?.requested ?? ""}|${cardData?.reason ?? ""}|${busy}`;
    if (key !== built) { built = key; sig = ""; build(result, cardData, busy); }
    if (!result) return;
    const sel = result.selected, t = api.second(), ref = sel.timed_s ?? sel.scheduled_s, [lo, hi] = api.bounds();
    const now = `${t}|${api.playing()}|${lo}|${hi}`;
    if (now === sig) return;
    sig = now;
    clock.textContent = `${api.time(t)} ${api.half(t)}`;
    clock.setAttribute("aria-label", `${api.fmt(t, true)}${t === ref ? `, the time of this ${sel.timed_s != null ? "record" : "scheduled stop"}` : ""}. Open the record evidence.`);
    // Away from the record's own second: the way back, in words.
    toRecord.hidden = t === ref;
    toRecord.textContent = `Back to ${sel.timed_s != null ? "the record's time" : "the scheduled time"}, ${api.fmt(ref, true).replace(/ (AM|PM)/, m => m.toLowerCase())}`;
    range.value = t;
    range.style.setProperty("--p", `${(((t - lo) / ((hi - lo) || 1)) * 100).toFixed(2)}%`);
    range.style.setProperty("--ref", `${(((ref - lo) / ((hi - lo) || 1)) * 100).toFixed(2)}%`);
    range.setAttribute("aria-valuetext", api.fmt(t, true));
    play.setAttribute("aria-pressed", api.playing() ? "true" : "false");
    play.setAttribute("aria-label", api.playing() ? "Pause" : "Play");
    play.textContent = api.playing() ? "Pause" : "Play";
  }

  // On the map: what the line is, in the reference design's plates.
  function overlay() {
    const r = api.state().result;
    over.replaceChildren();
    if (!r) return;
    const sel = r.selected;
    over.append(h("div", {class: "atlas-rec-chip atlas-micro"}, `${String(sel.route_name ?? sel.route_id ?? "").padStart(2, "0")}   /   STOP ${sel.seq}`),
      h("div", {class: "atlas-rec-north"}, h("span", {"aria-hidden": "true"}, "N ↑"), h("span", {class: "atlas-visually-hidden"}, "North is up")),
      h("div", {class: "atlas-rec-legend"}, h("i", {class: "atlas-rec-key-route", "aria-hidden": "true"}), h("b", {}, `Route ${sel.route_name ?? sel.route_id ?? ""}`),
        h("i", {class: "atlas-rec-key-stop", "aria-hidden": "true"}), h("span", {}, "This stop"),
        sel.bus ? [h("i", {class: "atlas-rec-key-bus", "aria-hidden": "true"}), h("span", {}, busName(sel.bus))] : null));
  }

  return {
    mount() {
      header.querySelector(".atlas-actions").append(region, home);
      root.insertBefore(column, stage);
      stage.append(over);
      stage.after(phoneTools, credits, foot);
      phone.addEventListener("change", placeTools);
      placeTools();
      built = null;
    },
    unmount() { phone.removeEventListener("change", placeTools); for (const n of [region, home, column, over, phoneTools, credits, foot]) n.remove(); },
    draw() { const k = built; draw(); if (k !== built) overlay(); },
    focus() { title.focus({preventScroll: true}); },
  };
}

// The record evidence: what a record is made of, as published, and how this
// page checked it. `fmt(t, sec)` is the view's clock words on the record's date.
export function evidenceRows(result, fmt) {
  const sel = result.selected;
  const minutes = sel.minutes_late == null ? "–" : `${sel.minutes_late >= 0 ? "+" : "−"}${Math.abs(sel.minutes_late).toFixed(2)} min`;
  return [
    ["Service date", longDate(sel.date)],
    ["Route", `${sel.route_name ?? "–"} (route ID ${sel.route_id ?? "–"})`],
    ["Trip", sel.trip],
    ["Stop", `${sel.stop_name}, stop ${sel.stop_id}, stop ${sel.seq} of the trip`],
    ["Scheduled", fmt(sel.scheduled_s, true)],
    [sel.measure === "arrival" ? "Arrived" : "Left", sel.timed_s == null ? "Untimed" : `${fmt(sel.timed_s, true)} (estimated from GPS)`],
    ["Timed at", sel.measure === "arrival" ? "Arrival (the last stop of a trip)" : "Departure"],
    ["Difference", minutes],
    ["Result", sel.status],
    ["Timed from", sel.timed_from ?? (sel.timed_s == null ? "No time, so no source" : "–"), sel.source],
    ["Bus", sel.bus ?? "None named"],
    ["Record mark", sel.mark ? `s1.${sel.mark}` : "–"],
  ];
}
