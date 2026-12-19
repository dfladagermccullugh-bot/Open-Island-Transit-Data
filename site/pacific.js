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

// --- F2: the labels of the Replay page and its view --------------------------
//
// The same rule as above, for the many labels that a page draws each frame.
// A Pacific service date has at most one change of offset, at 2 AM; it is
// found once per date (`shiftOf`), and a label is then plain arithmetic.
// `date` null: no day is known, and the seconds are read as hours, as before
// F2 (a page with no day draws no time anyway).
//
//   wallSeconds(date, s)   seconds after the wall clock's midnight, 0 to 86,399
//   clockFace(date, s, sec) "9:22", or "9:22:49" with sec
//   isPM(date, s)          the wall clock is past noon
//   zoneMark(date, s)      " PDT" or " PST" in the hour that happens twice, else ""
//   clockShort(date, s)    "9:22 AM"
//   clockExact(date, s)    "9:22 AM", "9:22:49 AM": to the second when the time
//                          is not on a whole minute; in the hour that happens
//                          twice, with its zone ("1:30 AM PDT", "1:30 AM PST")
//   elapsedAt(date, wall)  the first second of the date whose wall clock reads
//                          `wall` seconds after midnight; null for a wall time
//                          that the date does not have (2:30 AM when the clocks
//                          go forward)
//   wallTicks(date, lo, hi, step)  the seconds from lo to hi at which the wall
//                          clock reads a whole multiple of `step` (chart ticks)

const shifts = new Map();
// {at, by}: from second `at` of the date on, the wall clock is `by` seconds
// ahead of the elapsed seconds (3,600 when the clocks go forward, −3,600 when
// they go back); `at` is Infinity on an ordinary day.
function shiftOf(date) {
  let s = shifts.get(date);
  if (s) return s;
  const start = midnight(date), off = u => offsetAt(start + u * 1000);
  const before = off(0), after = off(26 * 3600);
  if (before === after) s = {at: Infinity, by: 0};
  else {
    // The first second at the later offset: a search over the date's seconds.
    let lo = 0, hi = 26 * 3600;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (off(mid) === before) lo = mid; else hi = mid; }
    s = {at: hi, by: (after - before) / 1000};
  }
  shifts.set(date, s);
  return s;
}
const mod = (a, n) => ((a % n) + n) % n;
export function wallSeconds(date, seconds) {
  const u = Math.floor(seconds);
  if (date == null) return mod(u, 86400);
  const s = shiftOf(date);
  return mod(u + (u >= s.at ? s.by : 0), 86400);
}
const two = n => String(n).padStart(2, "0");
export function clockFace(date, seconds, sec = false) {
  const w = wallSeconds(date, seconds);
  return `${(Math.floor(w / 3600) + 11) % 12 + 1}:${two(Math.floor(w / 60) % 60)}${sec ? `:${two(w % 60)}` : ""}`;
}
export const isPM = (date, seconds) => wallSeconds(date, seconds) >= 43200;
export function zoneMark(date, seconds) {
  if (date == null) return "";
  const s = shiftOf(date), u = Math.floor(seconds);
  // Only when the clocks go back: the hour before the change and the hour after it read the same.
  if (s.by >= 0 || u < s.at + s.by || u >= s.at - s.by) return "";
  const zone = named.formatToParts(instant(date, u)).find(x => x.type === "timeZoneName")?.value;
  return zone ? ` ${zone}` : "";
}
export const clockShort = (date, seconds) => `${clockFace(date, seconds)} ${isPM(date, seconds) ? "PM" : "AM"}`;
export function clockExact(date, seconds) {
  const w = wallSeconds(date, seconds);
  return `${clockFace(date, seconds, w % 60 !== 0)} ${isPM(date, seconds) ? "PM" : "AM"}${zoneMark(date, seconds)}`;
}
export function elapsedAt(date, wall) {
  if (date == null) return wall;
  for (const u of [wall - 3600, wall, wall + 3600]) if (u >= 0 && wallSeconds(date, u) === wall) return u;
  return null;
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
export function wallTicks(date, lo, hi, step) {
  // Offsets change by whole hours, so a step that divides an hour keeps its place; a longer one is looked for hour by hour.
  const g = gcd(step, 3600), out = [];
  for (let u = Math.ceil(lo / g) * g; u <= hi; u += g) if (wallSeconds(date, u) % step === 0) out.push(u);
  return out;
}
