// The Replay page's side of the 3D view: what the page gives the view (its
// day, its clock), what it does when the view closes or fails, and what the
// line under the "3D view" button then says. Loaded with the view, never
// before: the page itself keeps only the few lines that start it
// (site/replay.qmd).
//
// One view at a time. Each opening is a session with a signal: Back while it
// loads, or the Cancel button on its loading screen, aborts the session, and
// nothing that arrives for it afterwards reaches the page or the address.
//
// One clock at a time. Play on the 2D page stops when the view is asked for.
// When the view goes, the page takes its day and its whole second through
// the page's `handoff` (site/replay.qmd): a clock that is already on the page
// is moved there, and a clock whose day file is still on its way is made at
// that second. A day or a time the reader then picks by hand comes first.

import {json, h, longDate} from "../lib.js";
import {clockExact as pacificExact} from "../pacific.js";

const PARAMS = ["view", "story", "t", "bus", "cam", "evidence", "etrip", "gps"];
// A stop record's keys (F2): taken out with the view's own when the page's
// switch for records is on, in any letters. Off, the address keeps them, as before.
const RECORD = ["rec", "stop", "fp", "rv"];
const dropParams = url => {
  for (const k of PARAMS) url.searchParams.delete(k);
  if (window.OITD_ATLAS_LINKS === true) for (const k of [...url.searchParams.keys()]) if (RECORD.includes(k.toLowerCase())) url.searchParams.delete(k);
};
const WHAT = {
  "no-webgl": "This browser cannot draw the 3D view (it needs WebGL 2).",
  lost: "The 3D view stopped working.",
  failed: "The 3D view could not be loaded. Check your connection, then try again.",
};

// A real calendar date written as 2026-12-14, or null.
export function isoDay(text) {
  const d = new Date(`${text}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(+d) && d.toISOString().slice(0, 10) === text ? text : null;
}
// "9:39 AM", "9:39:45 AM": to the second when the time is not on a whole
// minute, on the Pacific clock of `date` (pacific.js; F2). Each moment of a
// message has its own date, so a message that names two days reads each time
// on its own day.
export const clockExact = (date, s) => pacificExact(date, s);
// Why a replay does not have a day: it is older than the days kept, or it never was one.
export function without(days, d) {
  return days.length && d < days[0]
    ? `The 2D replay keeps ${days.length === 1 ? "only the newest day" : `the last ${days.length} days`} and no longer has that day.`
    : "That day is not in the 2D replay.";
}

// What the line under the button says once the 3D view has gone: {fixed, now}.
// `fixed` stays true whatever the reader does next: what happened, and the
// day and time the view had. `now` says where the 2D replay stands at that
// moment; the page takes it away when the reader moves the clock or the day.
// "The same day and time" is said only when the page is in fact there.
//   shown  {day, t} of the clock on the page (t null: no clock), or null
//   flat   the flat map is switched on: a view that failed to load is then
//          not called "the 3D view", because it may have been the flat map
export function report({failure = null, opened = false, day = null, t = null, restored = false, days = [], shown = null, flat = false} = {}) {
  const moment = (d, s) => `${longDate(d)}${s != null ? ` at ${clockExact(d, s)}` : ""}`;
  const here = shown?.day ? `The replay now shows ${moment(shown.day, shown.t)}.` : "The 2D replay has no day to show.";
  const fixed = failure ? [flat && failure === "failed" ? "The map view could not be loaded. Check your connection, then try again." : WHAT[failure]] : [];
  let now = null;
  if (day == null || (restored && t == null)) {
    if (!failure) return null;
    now = here;
  } else if (restored) {
    if (!failure) return null;
    now = `The 2D replay below is at the same day and time: ${moment(day, t)}.`;
  } else {
    fixed.push(`${opened ? "You were viewing" : "The address asks for"} ${moment(day, t)}.`);
    if (!days.includes(day)) fixed.push(without(days, day));
    now = here;
  }
  return {fixed: fixed.join(" "), now, after: failure === "lost" ? "You can open the 3D view again." : ""};
}

// makeHost({button, help, usual, mapData, days, noService, handoff, flat}) -> the page's handle on the view
//   button, help   the "3D view" button and the line under it
//   usual          what that line says when nothing happened
//   days           the replay days, oldest first
//   handoff        the page's clock hand-over (site/replay.qmd)
//   flat           the page's switch for the flat map (window.OITD_ATLAS_FLAT)
export function makeHost({button, help, usual, mapData, days, noService, handoff, flat = true}) {
  const pick = () => document.getElementById("day-pick");
  // A part after "#" that cannot be decoded ("#%") names no day.
  const hashDay = () => { try { return isoDay(decodeURIComponent(location.hash.slice(1))); } catch (e) { return null; } };
  const picked = () => pick()?.value ?? null;
  // The clock on the page, as {day, t}; null while a day's file is on its way.
  const shownNow = () => {
    const at = handoff.shown;
    return at ? {day: at.day, t: at.input && !at.input.disabled ? +at.input.value : null} : null;
  };
  const settledNow = () => handoff.shown != null && handoff.shown.day === picked();

  // Whoever waits for the page to put a clock up is told when it has.
  const waiters = new Set();
  handoff.ready = () => { for (const w of [...waiters]) w(); };
  // The page shows the day its picker names (its file has arrived, or failed).
  // A file that never answers is not waited for beyond 20 seconds.
  function settled() {
    if (settledNow()) return Promise.resolve(true);
    return new Promise(done => {
      const end = ok => { waiters.delete(check); clearTimeout(limit); done(ok); };
      const check = () => { if (settledNow()) end(true); };
      const limit = setTimeout(() => end(false), 20_000);
      waiters.add(check);
    });
  }
  // `quiet`: the page changes its day and writes nothing to the address. The
  // open view asks so every time: it owns the address while it is open, and
  // a day written by the page would land on whatever entry is current then
  // (the story a reader is leaving for the fleet, or the entry that Back
  // went to). The hand-over when the view has gone is not quiet: the page's
  // address then names the day it shows.
  function setDay(d, {quiet = false} = {}) {
    const select = pick();
    if (!select || ![...select.options].some(o => o.value === d)) return false;
    if (select.value === d) return true;
    select.value = d;
    // The view changes the day, not the reader: a time it asked for stays.
    handoff.own = true;
    handoff.quiet = quiet;
    try { select.dispatchEvent(new Event("change", {bubbles: true})); } finally { handoff.own = false; handoff.quiet = false; }
    return true;
  }
  // The page takes over where the 3D view was: the same day and whole
  // second. Resolves to whether the page is then exactly there. The time is
  // bound to the day: when that day's clock is not on the page yet, the
  // clock is made at that second (handoff.seek), however late its file
  // arrives. A later hand-over, or a day the reader picks, takes its place.
  async function show(d, s) {
    if (!setDay(d)) return false;
    const exact = () => { const at = shownNow(); return at?.day === d && (s == null || at.t === s); };
    // Also for a clock that is on the page now: if the page is about to make
    // that day's clock again, the new one starts at the same second.
    handoff.seek = s == null ? null : {day: d, t: s};
    if (handoff.shown?.day === d) {
      if (s != null) handoff.shown.input?.dispatchEvent(new CustomEvent("replay:seek", {detail: s}));
      return exact();
    }
    await settled();
    return exact();
  }

  // The line under the button. The part that says where the replay stands
  // now (data-now) is taken away by the page once the reader moves the clock
  // or the day (handoff.touched, site/replay.qmd).
  // `again`: the address of a stop record that did not open, asked for once
  // more by its button (a new load of the page: the view's own code may be
  // what is missing, and a browser may remember that).
  function say(text, again = null) {
    if (text == null) { help.textContent = usual; return; }
    help.replaceChildren(text.fixed, ...(text.now ? [text.fixed ? " " : "", h("span", {"data-now": ""}, text.now)] : []), text.after ? ` ${text.after}` : "");
    if (again) {
      const b = h("button", {type: "button", class: "btn btn-sm btn-outline-secondary try-again btn-quarto"}, "Try again");
      b.addEventListener("click", () => location.replace(again));
      help.append(" ", b);
    }
  }

  // The view now opening or open: {signal, cancel, atlas, pushed}. `leaves`
  // numbers the hand-backs, so that only the latest one writes the line.
  let session = null, leaves = 0, tries = 0;

  function contextFor(s) {
    return {
      mapData, days, noService, flat, signal: s.ctl.signal,
      day: picked, setDay,
      // The loading screen's Cancel button: one step back when the opening
      // made a step, else the page's own address in place of the view's.
      cancel: () => {
        if (session !== s) return;
        if (s.pushed) return history.back();
        const url = new URL(location.href);
        dropParams(url);
        history.replaceState(null, "", url);
        giveUp(s);
        button.focus({preventScroll: true});
      },
      // The view has gone from the screen. From here on a new one may open.
      onLeave: () => { if (session === s) session = null; button.disabled = false; return ++leaves; },
      // What the page then does, and says: only for the latest view to leave,
      // and not under a view that has opened since.
      handBack: async (leave, {failure = null, opened = false, day = null, t = null, held = false, again = null} = {}) => {
        const restored = held ? await show(day, t) : (await settled(), false);
        if (leave !== leaves || session) return;
        say(report({failure, opened, day, t, restored, days, shown: shownNow(), flat}), again);
      },
    };
  }

  // An opening is given up: by Back, or by Cancel. Nothing of it stays.
  function giveUp(s) {
    s.ctl.abort();
    if (session === s) session = null;
    button.disabled = false;
  }

  // What an address asks for, as a day and a time: used when the view's own
  // code cannot be loaded, so the page can still go there.
  async function askedMoment() {
    const q = new URL(location.href).searchParams, n = q.get("t");
    const t = n != null && n !== "" && Number.isFinite(+n) && +n >= 0 ? Math.floor(+n) : null;
    // A stop record names its day first in its `rec` (date~trip~stop position).
    const rec = window.OITD_ATLAS_LINKS === true ? isoDay((q.get("rec") ?? "").split("~")[0]) : null;
    if (rec) return {day: rec, t};
    if (!q.has("story")) return {day: hashDay() ?? picked(), t};
    const index = await json("atlas/stories/index.json");
    return {day: index?.stories?.find(x => x.id === q.get("story"))?.service_date ?? null, t};
  }

  // Open the view for the address the page now has.
  async function start({byHand = false} = {}) {
    if (session) return;
    const s = session = {ctl: new AbortController(), atlas: null, pushed: byHand};
    handoff.pause();
    try {
      // A browser may remember a module that failed to load under its
      // address, so a retry asks under a new one.
      const {openAtlas} = await import(`./atlas.js${tries ? `?retry=${tries}` : ""}`);
      if (s.ctl.signal.aborted) return;
      s.atlas = await openAtlas(contextFor(s));
      // No view came of it (it failed, or was given up): it has said so itself.
      if (!s.atlas && session === s) session = null;
    } catch (e) {
      if (s.ctl.signal.aborted || session !== s) return;
      // The view's code did not arrive. The address goes back to the page's
      // own, the line says what happened, and the button works again.
      session = null;
      tries += 1;
      console.warn("the 3D view could not be opened:", e);
      const leave = ++leaves;
      const asked = await askedMoment().catch(() => ({day: null, t: null}));
      if (leave !== leaves || session) return;
      const held = asked.day != null && days.includes(asked.day);
      const url = new URL(location.href), again = window.OITD_ATLAS_LINKS === true && url.searchParams.has("rec") ? url.href : null;
      dropParams(url);
      if (!held && asked.day != null) url.hash = picked() ? `#${picked()}` : "";
      history.replaceState(null, "", url);
      button.disabled = false;
      if (byHand) button.focus({preventScroll: true});
      const restored = held ? await show(asked.day, asked.t) : (await settled(), false);
      if (leave !== leaves || session) return;
      say(report({failure: "failed", ...asked, restored, days, shown: shownNow(), flat}), again);
    }
  }

  return {
    start,
    // A view is open or on its way.
    live: () => session != null,
    isOpen: () => session != null,
    controller: () => session?.atlas ?? null,
    // Back or Forward. An open view follows the address (and closes itself
    // for an address of the 2D page): true. An opening still on its way is
    // given up: false, and the page then looks at the address itself.
    navigate: () => {
      const s = session;
      if (s?.atlas) { s.atlas.navigated(); return true; }
      if (s) giveUp(s);
      return false;
    },
    stop: () => { waiters.clear(); if (session) { const s = session; giveUp(s); s.atlas?.close({fromHistory: true}); } },
  };
}
