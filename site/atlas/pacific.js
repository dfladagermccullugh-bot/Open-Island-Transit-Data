// The Pacific wall clock of a replay second (Service Atlas P2, F1).
//
// A replay day and its stop records count time in real elapsed seconds from
// Pacific midnight at the start of the service date (scripts/site_views.py,
// `replay_day` and `replay_records`). Elapsed seconds stay the axis for
// sampling, playback and a record's identity. Only a label is turned into a
// clock time, here: start at Pacific midnight of the service date, add the
// seconds, and read the clock in Pacific time. So on the day the clocks go
// back, 7,200 seconds after midnight is 1:00 AM; on the day they go forward,
// 3:00 AM; and a second after the day's last one is midnight, 00:00, never
// 24:00. The viewer's own time zone is never used.
//
//   midnight(date)              the instant (ms) of 00:00 Pacific on that date
//   localHMS(date, seconds)     "HH:MM:SS", 24-hour
//   stopsClock(date, seconds)   "HH:MM", as a Stops row shows a scheduled time
//   clockWords(date, seconds)   "7:05:51 AM"; in the hour that happens twice
//                               when the clocks go back, "1:30:00 AM PDT" and
//                               "1:30:00 AM PST", so the two are not the same words
//
// The Python side of the same rule is `local_clock` in scripts/site_views.py.

export const ZONE = "America/Los_Angeles";

const FIELDS = {year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"};
const wall = new Intl.DateTimeFormat("en-US", {timeZone: ZONE, hourCycle: "h23", ...FIELDS});
const named = new Intl.DateTimeFormat("en-US", {timeZone: ZONE, timeZoneName: "short", hour: "numeric"});

function parts(ms) {
  const out = {};
  for (const {type, value} of wall.formatToParts(ms)) if (type !== "literal") out[type] = value;
  // An engine that writes the first hour of a day as "24" means 00.
  if (out.hour === "24") out.hour = "00";
  return out;
}
// How far the Pacific wall clock is ahead of UTC at an instant, in ms (negative).
function offsetAt(ms) {
  const whole = Math.floor(ms / 1000) * 1000, p = parts(whole);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - whole;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const midnights = new Map();
export function midnight(date) {
  let t = midnights.get(date);
  if (t != null) return t;
  const m = DATE.exec(date ?? "");
  if (!m) throw new RangeError(`not a service date: ${date}`);
  const asUTC = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  // The instant whose Pacific wall clock reads 00:00 on that date. Pacific
  // clocks change at 2 AM, so midnight is never skipped or repeated; two
  // steps settle the offset whatever it was a day before.
  t = asUTC - offsetAt(asUTC);
  t = asUTC - offsetAt(t);
  midnights.set(date, t);
  return t;
}

const instant = (date, seconds) => midnight(date) + Math.floor(seconds) * 1000;

export function localHMS(date, seconds) {
  const p = parts(instant(date, seconds));
  return `${p.hour}:${p.minute}:${p.second}`;
}

export const stopsClock = (date, seconds) => localHMS(date, seconds).slice(0, 5);

// The same wall time an hour earlier or later on the same date: only in the
// hour that happens twice when the clocks go back.
function repeated(date, seconds) {
  const t = instant(date, seconds), here = localHMS(date, seconds);
  return [t - 3600_000, t + 3600_000].some(u => {
    const p = parts(u);
    return `${p.year}-${p.month}-${p.day}` === date && `${p.hour}:${p.minute}:${p.second}` === here;
  });
}

export function clockWords(date, seconds) {
  const time = localHMS(date, seconds), h = Number(time.slice(0, 2));
  const words = `${(h + 11) % 12 + 1}${time.slice(2)} ${h < 12 ? "AM" : "PM"}`;
  if (!repeated(date, seconds)) return words;
  const zone = named.formatToParts(instant(date, seconds)).find(x => x.type === "timeZoneName")?.value;
  return zone ? `${words} ${zone}` : words;
}
