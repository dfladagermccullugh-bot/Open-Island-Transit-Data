// Run by clock.test.mjs in a child process, with TZ set to the viewer's time
// zone: every minute of the two days a year the clocks change and of an
// ordinary day, the next midnight and the second before the day, against an
// independent count of the Pacific wall clock. Prints "ok <zone>".
import assert from "node:assert/strict";
import {clockWords, localHMS, stopsClock} from "../../site/atlas/pacific.js";

const two = n => String(n).padStart(2, "0");
for (const [day, minutes, change] of [["2026-11-01", 1500, -60], ["2027-03-14", 1380, 60], ["2026-12-10", 1440, 0]]) {
  for (let i = 0; i < minutes; i++) {
    // Before 2 AM the wall clock is the elapsed time; from then on it is an hour behind (fall) or ahead (spring).
    const m = i + (i >= 120 ? change : 0), hms = `${two(Math.floor(m / 60))}:${two(m % 60)}:00`;
    assert.equal(localHMS(day, i * 60), hms, `${day} minute ${i}`);
    assert.equal(stopsClock(day, i * 60), hms.slice(0, 5), `${day} minute ${i}`);
  }
  assert.equal(localHMS(day, minutes * 60), "00:00:00", `${day}: the next midnight`);
  assert.equal(stopsClock(day, minutes * 60), "00:00", `${day}: never 24:00`);
  assert.equal(localHMS(day, -1), "23:59:59", `${day}: the second before`);
}
assert.equal(clockWords("2026-11-01", 5400), "1:30:00 AM PDT");
assert.equal(clockWords("2026-11-01", 9000), "1:30:00 AM PST");
assert.equal(clockWords("2026-11-01", 28800), "7:00:00 AM");
assert.equal(clockWords("2027-03-14", 28800), "9:00:00 AM");
assert.equal(clockWords("2026-12-10", 86400), "12:00:00 AM");
assert.equal(clockWords("2026-12-10", 43200 + 351), "12:05:51 PM");
console.log(`ok ${process.env.TZ}`);
