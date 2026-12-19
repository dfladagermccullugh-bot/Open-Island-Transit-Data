// The owner of stop-record navigation in the Replay view (Service Atlas P2, F2).
//
// Revision 5's navigator (handoff section 17), moved into the site with the
// corrections of section 18 (N1 to N4) and section 20. It decides what the
// reader sees while records are read. It has no page of its own: the view
// (atlas.js) calls it from its addresses, its Back and Forward, Try again
// and "as it is now", and draws `state()`. Scrubbing, Play and the camera
// never call it.
//
// The rules (handoff sections 17, 18 and 20; Davin's decision of December 18, 2026):
//   V1  A new record navigation (a link, Back or Forward to another record,
//       Try again, "as it is now") is the only thing that reads the network.
//       It confirms the replay index (record-reader.js, F1).
//   V2  An address that names the record already on screen (another `t`,
//       another way to draw) is not a new record navigation: it reads
//       nothing. Only its clock and its way to draw are taken, as the
//       address names them: no `t` is the record's own second, no `view`
//       the plain way to draw (section 21).
//   V3  One navigation at a time. A new one gives up the one before it (its
//       requests are cancelled), and a result that comes back after it was
//       given up is never drawn and never changes memory. Leaving the record
//       (the ordinary Replay page, a story, the fleet, Cancel, closing the
//       view) gives up the pending one too (`leave`).
//   V4  The record on screen stays as it is while another is read, and when
//       that read fails: the failure is a card with Try again for the link
//       that was asked for.
//   V5  Try again and "as it is now" read past memory and every cache. If
//       they fail, they say so; they never bring back a saved answer.
//   N1  The same record asked for again while it is being read: one read,
//       and the latest time and way to draw that were asked for win.
//   N4  A read that fails after such a request keeps the latest address for
//       Try again.
import {parseRecordLink, resolveRecord, unavailable} from "./record-reader.js";

// The results that show a record. `no_service` (F1, C2): a day on the
// explicit list of days without service, whose record has no time.
export const SHOWN = new Set([null, "untimed", "no_service", "bus_missing", "bus_ambiguous", "bus_not_drawn"]);
export const shows = r => r?.selected != null && SHOWN.has(r.reason ?? null);
// The record that a link names: the same date, trip, stop position, stop and
// mark. The clock and the way to draw are not part of it.
export const identity = k => (k ? [k.date, k.trip, k.seq, k.stop ?? "", k.fp ?? ""].join("~") : null);
// The second a record opens at when its address names none: its time, or its
// scheduled time when it has no time.
export const ownSecond = r => r?.selected?.timed_s ?? r?.selected?.scheduled_s ?? null;

// recordNav({io, clock, base, noService}) -> the navigation owner
//   io          the reader's requests (record-io.js, browserIO)
//   clock       replay-clock.js
//   base        the page's address, for the cards' links
//   noService   a Set of the days without service, or null (record-reader.js, C2)
export function recordNav({io, clock, base, noService = null}) {
  const pairs = new Map();
  let shown = null, card = null, pending = null, version = 0;
  // The time and the way to draw that the latest address asked for.
  const view = {t: null, kind: null};

  async function open(href, {fresh = false} = {}) {
    const link = parseRecordLink(href);
    if (!link.record) {
      // A link that is refused when it is read: no network, a card; the record on screen stays.
      if (link.problem) { pending?.controller.abort(); pending = null; card = {...unavailable(link, base), requested: href, reason: link.problem}; return {state: "card"}; }
      // Not a record (N2): whatever was on its way is given up.
      leave();
      return {state: "not_a_record"};
    }
    const id = identity(link.record);
    // V2: the record on screen, named again. Only its clock and its way to draw may change.
    // The address is the whole request: an address with no second means the
    // record's own second, as a fresh opening of it does (handoff section 21,
    // finding 2), and one with no way to draw means the plain one.
    if (!fresh && shown && shown.id === id) {
      pending?.controller.abort(); pending = null; card = null;
      view.t = link.clock ?? ownSecond(shown.result);
      view.kind = link.kind ?? null;
      shown = Object.freeze({...shown, href});
      return {state: "same"};
    }
    // N1, N4: the same request already on its way: wait for it, read nothing more, and keep the latest address.
    if (pending && pending.id === id && pending.fresh === fresh) {
      pending.href = href;
      pending.intent = link;
      return pending.promise;
    }
    // V3: a new navigation gives up the one before it.
    pending?.controller.abort();
    const controller = new AbortController();
    const mine = {id, fresh, href, controller, intent: link};
    pending = mine;
    mine.promise = (async () => {
      const r = await resolveRecord(link.record, io, clock, {pairs, fresh, signal: controller.signal, ...(noService ? {noService} : {})});
      if (pending !== mine || r.reason === "superseded") return {state: "superseded"};
      pending = null;
      const latest = mine.intent;
      if (shows(r)) {
        // V4: a new object each time; the one before it is left as it was.
        shown = Object.freeze({id, href: mine.href, key: latest.record, result: r, version: ++version});
        card = null;
        view.kind = latest.kind ?? null;
        view.t = latest.clock ?? ownSecond(r);
        return {state: "shown"};
      }
      card = {...unavailable(r, base, latest.record), requested: mine.href, reason: r.reason};
      return {state: "card"};
    })();
    return mine.promise;
  }

  // Leave records: the pending read is given up, and nothing is on screen.
  // What memory holds stays: each later navigation confirms the index again.
  function leave() {
    pending?.controller.abort();
    pending = null;
    card = null;
    shown = null;
  }

  return {
    open, leave,
    // V5: Try again reads the asked link past memory and every cache.
    retry: () => (card?.requested ? open(card.requested, {fresh: true}) : Promise.resolve({state: "nothing_to_retry"})),
    // A card's action: "as it is now" and Try again are fresh reads; any other is an ordinary page to go to.
    act(action) {
      if (action?.act === "retry") return this.retry();
      if (action?.fresh && action.href) return open(action.href, {fresh: true});
      return Promise.resolve({state: "leave", href: action?.href ?? null});
    },
    // Is a read on its way?
    busy: () => pending != null,
    state: () => ({shown, card, pending: pending?.href ?? null, view: {...view}}),
    // For tests: what memory holds, by day. Read only.
    memory: () => [...pairs].map(([d, p]) => ({day: d, records: p.entry?.records?.sha256?.slice(0, 12) ?? null, validUntil: p.validUntil ?? null})),
  };
}
