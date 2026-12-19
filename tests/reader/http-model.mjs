// A model of the site's server and of one browser's HTTP cache, with a clock:
// a test helper of the record reader (revision 5's, moved here in F1).
//
// What it models, after RFC 9111 and the Fetch standard's cache modes, as far
// as the record reader needs:
//
//   server   one origin (GitHub Pages behind its CDN). It serves one build at a
//            time (`deploy`), each file with `Cache-Control: max-age=600` (what
//            the live index sends), an `Age` (how long the CDN has held it) and
//            an ETag (the SHA-256 of its bytes). It can be down (`down`), and a
//            file it does not hold is a 404, which is not stored.
//   cache    the browser's HTTP cache: one entry per address, with the time it
//            was stored and the Age it came with. Its current age is that Age
//            plus the time since it was stored; it is fresh while that is
//            under max-age.
//   modes    "default": a fresh entry is used with no request; a stale one is
//            checked with the server (If-None-Match; a 304 answer refreshes the
//            entry). "no-cache": always checked with the server. "reload": the
//            server's copy, stored again. A server that is down fails the
//            request (fetch rejects), whatever the mode, unless "default"
//            found a fresh entry.
//   memory   what a page keeps in its own variables (the reader's `pairs`).
//            A tab keeps it; a reload of the page clears it; the HTTP cache
//            stays.
//
// `log` records what each request did: "index 200", "index 304",
// "index cache", "index fail", "day:<d> 200" and so on, and `bodyBytes` the
// bytes of every body sent.
import {createHash} from "node:crypto";

export const MAX_AGE = 600;
const sha = b => createHash("sha256").update(b).digest("hex");


export function makeWorld({maxAge = MAX_AGE} = {}) {
  let now = Date.UTC(2026, 11, 18, 4, 0, 0);
  const log = [], http = new Map();
  let bodyBytes = 0;
  const server = {state: null, down: false, cdnAge: 0, maxAge};
  const pathOf = url => new URL(url).pathname.replace(/^\/data\/views\/replay\//, "");
  function bytesOf(state, file) {
    if (!state) return null;
    // The index as the build wrote it, byte for byte.
    if (file === "index.json") return state.indexBytes;
    const m = /^(\d{4}-\d{2}-\d{2})(\.records)?\.json$/.exec(file);
    if (!m) return null;
    return (m[2] ? state.records : state.day)[m[1]] ?? null;
  }
  const label = file => (file === "index.json" ? "index" : file.endsWith(".records.json") ? `records:${file.slice(0, 10)}` : `day:${file.slice(0, 10)}`);
  const currentAge = e => e.age + (now - e.storedAt) / 1000;
  const fresh = e => currentAge(e) < e.maxAge;
  function response(e, how) {
    const headers = new Map([["cache-control", `max-age=${e.maxAge}`], ["age", String(Math.floor(how === "cache" ? currentAge(e) : e.age))], ["etag", `"${e.etag}"`]]);
    return {ok: true, status: 200, how, headers: {get: k => headers.get(k.toLowerCase()) ?? null}, arrayBuffer: async () => e.bytes.slice().buffer, json: async () => JSON.parse(new TextDecoder().decode(e.bytes))};
  }
  async function fetchModel(url, {cache = "default"} = {}) {
    const file = pathOf(url), name = label(file), e = http.get(file);
    if (cache === "default" && e && fresh(e)) { log.push(`${name} cache`); return response(e, "cache"); }
    if (server.down) { log.push(`${name} fail`); throw new TypeError("Failed to fetch"); }
    const bytes = bytesOf(server.state, file);
    if (!bytes) { log.push(`${name} 404`); return {ok: false, status: 404, how: "404", headers: {get: () => null}}; }
    const etag = sha(bytes);
    // A conditional request: the stored copy is the server's, so only the headers come back.
    if (cache !== "reload" && e && e.etag === etag) {
      Object.assign(e, {storedAt: now, age: server.cdnAge, maxAge: server.maxAge});
      log.push(`${name} 304`);
      return response(e, "304");
    }
    const entry = {bytes, etag, storedAt: now, age: server.cdnAge, maxAge: server.maxAge};
    http.set(file, entry);
    bodyBytes += bytes.length;
    log.push(`${name} 200`);
    return response(entry, "200");
  }
  return {
    server, http, log, fetch: fetchModel,
    now: () => now, advance(seconds) { now += seconds * 1000; },
    deploy(state, {cdnAge = 0} = {}) { server.state = state; server.cdnAge = cdnAge; },
    bodyBytes: () => bodyBytes,
    clearLog() { log.length = 0; },
  };
}

// Run a function with the reader's clock (`Date.now`) set to the model's.
export async function at(world, f) {
  const real = Date.now;
  Date.now = () => world.now();
  try { return await f(); } finally { Date.now = real; }
}
