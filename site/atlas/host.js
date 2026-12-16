// The Replay page's side of the 3D view: what the page gives the view (its
// day, its clock), what it does when the view closes or fails, and what the
// line under the "3D view" button then says. Loaded with the view, never
// before: the page itself keeps only the few lines that start it
// (site/replay.qmd).

import {json, longDate} from "../lib.js";

const PARAMS = ["view", "story", "t", "bus", "cam", "evidence", "etrip"];
const WHAT = {
  "no-webgl": "This browser cannot draw the 3D view (it needs WebGL 2).",
  lost: "The 3D view stopped: the browser took back its graphics memory.",
  failed: "The 3D view could not be loaded. Check your connection, then try again.",
};

// A real calendar date written as 2026-12-14, or null.
export function isoDay(text) {
  const d = new Date(`${text}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(+d) && d.toISOString().slice(0, 10) === text ? text : null;
}
// "9:39 AM", "9:39:45 AM": to the second when the time is not on a whole minute.
export function clockExact(s) {
  const hh = Math.floor(s / 3600) % 24, mm = Math.floor(s / 60) % 60, ss = Math.floor(s % 60);
  return `${(hh + 11) % 12 + 1}:${String(mm).padStart(2, "0")}${ss ? `:${String(ss).padStart(2, "0")}` : ""} ${hh < 12 ? "AM" : "PM"}`;
}
// Why a replay does not have a day: it is older than the days kept, or it never was one.
export function without(days, d) {
  return days.length && d < days[0] ? `keeps ${days.length === 1 ? "only the newest day" : `the last ${days.length} days`} and no longer has that day` : "has no such day";
}

// makeHost({button, help, usual, mapData, days, noService}) -> {start, isOpen}
//   button, help   the "3D view" button and the line under it
//   usual          what that line says when nothing happened
//   days           the replay days, oldest first
export function makeHost({button, help, usual, mapData, days, noService}) {
  const pick = () => document.getElementById("day-pick");
  const clockEl = () => document.getElementById("replay-clock");
  const hashDay = () => isoDay(decodeURIComponent(location.hash.slice(1)));
  const moment = (d, s) => `${longDate(d)}${s != null ? ` at ${clockExact(s)}` : ""}`;
  const shownNow = () => { const d = pick()?.value, c = clockEl(); return d ? `shows ${moment(d, c && !c.disabled ? +c.value : null)}` : "has no day to show"; };
  // What the line under the button says once the 3D view has gone. It names
  // the day and time the view had, and the day and time the page shows.
  // "The same day and time" is said only when the page is in fact there.
  function report({failure = null, opened = false, day = null, t = null, restored = false} = {}) {
    const lines = failure ? [WHAT[failure]] : [];
    if (day == null || (restored && t == null)) {
      if (!failure) return usual;
      lines.push(`The 2D replay below ${shownNow()}.`);
    } else if (restored) {
      if (!failure) return usual;
      lines.push(`The 2D replay below is at the same day and time: ${moment(day, t)}.`);
    } else {
      lines.push(`${!failure ? "The 3D view was showing" : opened ? "It was showing" : "The address asks for"} ${moment(day, t)}.`);
      lines.push(days.includes(day) ? `The 2D replay below ${shownNow()}.` : `The 2D replay ${without(days, day)}. It ${shownNow()}.`);
    }
    if (failure === "lost") lines.push("You can open the 3D view again.");
    return lines.join(" ");
  }

  let open = null, opening = false, waiting = null, tries = 0;
  const ctx = {
    mapData, days, noService,
    day: () => pick()?.value ?? null,
    setDay: d => {
      const select = pick();
      if (!select || select.value === d || ![...select.options].some(o => o.value === d)) return;
      select.value = d;
      select.dispatchEvent(new Event("change", {bubbles: true}));
    },
    // The clock at an exact second (the slider's own steps are 20 seconds).
    setClock: s => {
      const c = clockEl();
      if (c && !c.disabled) c.dispatchEvent(new CustomEvent("replay:seek", {detail: s}));
    },
    // The page takes over where the 3D view was: the same day and second.
    // A day that is new to the page has a new slider, so the time is set
    // once that slider is there. Resolves to whether the page is now at
    // exactly that day (and that second, when one was given).
    show: (d, s) => new Promise(done => {
      const exact = () => { const c = clockEl(); return pick()?.value === d && (s == null || (c != null && !c.disabled && +c.value === s)); };
      const before = clockEl(), changed = pick()?.value !== d;
      if (changed) ctx.setDay(d);
      if (pick()?.value !== d) return done(false);
      if (!changed) { if (s != null) ctx.setClock(s); return done(exact()); }
      let turns = 0;
      clearInterval(waiting);
      waiting = setInterval(() => {
        const c = clockEl();
        if (c && c !== before) { clearInterval(waiting); if (s != null) ctx.setClock(s); done(exact()); }
        else if (++turns > 50) { clearInterval(waiting); done(false); }
      }, 100);
    }),
    onClose: info => { open = null; help.textContent = report(info); },
  };

  // What an address asks for, as a day and a time: used when the view's own
  // code cannot be loaded, so the page can still go there.
  async function askedMoment() {
    const q = new URL(location.href).searchParams, n = q.get("t");
    const t = n != null && n !== "" && Number.isFinite(+n) ? Math.round(+n) : null;
    if (!q.has("story")) return {day: hashDay() ?? pick()?.value ?? null, t};
    const index = await json("atlas/stories/index.json");
    return {day: index?.stories?.find(x => x.id === q.get("story"))?.service_date ?? null, t};
  }

  // Open the view for the address the page now has.
  async function start({byHand = false} = {}) {
    if (open || opening) return;
    opening = true;
    try {
      // A browser may remember a module that failed to load under its
      // address, so a retry asks under a new one.
      const {openAtlas} = await import(new URL(`./atlas.js${tries ? `?retry=${tries}` : ""}`, import.meta.url).href);
      open = await openAtlas(ctx);
    } catch (e) {
      // The view's code did not arrive. The address goes back to the page's
      // own, the line says what happened, and the button works again.
      tries += 1;
      console.warn("the 3D view could not be opened:", e);
      const asked = await askedMoment().catch(() => ({day: null, t: null}));
      const held = asked.day != null && days.includes(asked.day);
      const url = new URL(location.href);
      for (const k of PARAMS) url.searchParams.delete(k);
      if (!held && asked.day != null) url.hash = pick()?.value ? `#${pick().value}` : "";
      history.replaceState(null, "", url);
      const restored = held ? await ctx.show(asked.day, asked.t) : false;
      help.textContent = report({failure: "failed", ...asked, restored});
      button.disabled = false;
      if (byHand) button.focus({preventScroll: true});
    } finally {
      opening = false;
    }
  }

  return {
    start, isOpen: () => open != null || opening, controller: () => open,
    stop: () => { clearInterval(waiting); open?.close({fromHistory: true}); },
  };
}
