// The record reader's `io` in a browser (Service Atlas P2, F1): every request
// that the reader (./record-reader.js) makes goes through here. It is
// revision 5's adapter, moved into the site unchanged. No page loads it yet.
//
//   index({reload, revalidate, signal})
//     reload       Try again and "as it is now": `cache: "reload"`, past every cache
//     revalidate   every other record navigation: `cache: "no-cache"`, a
//                  conditional request. The server answers 304 with no body
//                  when the index has not changed, and the new index when it has
//     neither      `cache: "default"` (not used by the reader since revision 4)
//   It returns {index, confirmed, lifetime_s, at}:
//     confirmed    the server (or its CDN) sent or confirmed this copy now
//     lifetime_s   how long the copy may stand in if the index then cannot be
//                  read: its HTTP freshness left (freshnessLeft below), never
//                  below 0
//     at           the reader's clock when the answer came
//   day(date, {reload, signal}), records(date, {reload, signal})
//     `cache: "default"`, or "reload". Their bytes are checked against the
//     SHA-256 in the confirmed index, so a cached file of another build is
//     found and read again past the cache (record-reader.js, readPair).
//
// A request that fails (no network, a server error, a body that does not
// parse, a request given up by `signal`) gives null. Nothing is kept here:
// the HTTP cache is the browser's, and the pair in memory is the caller's.

// Revision 5 (handoff Section 17, finding 4): the lifetime follows RFC 9111.
// Never longer than this, whatever a header says: the live index sends
// max-age=600, and a longer header would be a change of the site to review.
export const OFFLINE_CEILING_S = 600;

// The freshness left of a response, in seconds, after RFC 9111:
//   5.2.2   `no-store` or `no-cache` in the response: 0 (it may not be used
//           again without asking the server). Exactly one `max-age` with a
//           plain number, else 0. Anything that cannot be read is 0.
//   4.2.3   current age at receipt = max(apparent age, corrected Age), where
//           apparent age = receipt time less the response's Date (0 when no
//           Date), and corrected Age = the Age header plus the time the
//           request took (receipt less request time).
//   left    = min(max-age, OFFLINE_CEILING_S) less that age, never below 0.
// A reader's clock that runs fast makes the apparent age larger, so the
// copy stands in for less time, never more.
export function freshnessLeft(headers, requestTime, responseTime) {
  const get = k => headers?.get?.(k) ?? null;
  if (!Number.isFinite(requestTime) || !Number.isFinite(responseTime) || responseTime < requestTime) return 0;
  const directives = (get("cache-control") ?? "").split(",").map(d => d.trim().toLowerCase()).filter(Boolean);
  const name = d => d.split("=")[0].trim();
  if (directives.some(d => name(d) === "no-store" || name(d) === "no-cache")) return 0;
  const maxAges = directives.filter(d => name(d) === "max-age");
  if (maxAges.length !== 1) return 0;
  const m = /^max-age\s*=\s*(\d{1,10})$/.exec(maxAges[0]);
  if (!m) return 0;
  const ageText = get("age");
  if (ageText != null && !/^\d{1,10}$/.test(ageText.trim())) return 0;
  const ageValue = ageText == null ? 0 : Number(ageText.trim());
  const dateText = get("date");
  let apparent = 0;
  if (dateText != null) {
    const date = Date.parse(dateText);
    if (!Number.isFinite(date)) return 0;
    apparent = Math.max(0, (responseTime - date) / 1000);
  }
  const corrected = ageValue + (responseTime - requestTime) / 1000;
  const age = Math.max(apparent, corrected);
  return Math.max(0, Math.min(Number(m[1]), OFFLINE_CEILING_S) - age);
}

export function browserIO(fetchFn, base, now = () => Date.now(), digest = null) {
  const url = file => new URL(`data/views/replay/${file}`, base).href;
  const bytes = async (file, reload, signal) => {
    try {
      const res = await fetchFn(url(file), {cache: reload ? "reload" : "default", ...(signal ? {signal} : {})});
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    } catch (e) { return null; }
  };
  return {
    async index({reload = false, revalidate = false, signal = null} = {}) {
      try {
        const asked = now();
        const res = await fetchFn(url("index.json"), {cache: reload ? "reload" : revalidate ? "no-cache" : "default", ...(signal ? {signal} : {})});
        const came = now();
        if (!res.ok) return null;
        const index = await res.json();
        return {index, confirmed: reload || revalidate, lifetime_s: freshnessLeft(res.headers, asked, came), at: came};
      } catch (e) { return null; }
    },
    day: (date, {reload = false, signal = null} = {}) => bytes(`${date}.json`, reload, signal),
    records: (date, {reload = false, signal = null} = {}) => bytes(`${date}.records.json`, reload, signal),
    sha256: digest ?? (async b => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map(x => x.toString(16).padStart(2, "0")).join("")),
  };
}
