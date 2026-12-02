// Open Island Transit Data: prune for the standby collector.
//
// Runs only in the standby project (supabase/standby/migrations/0001),
// started once a day by its pg_cron job `standby-prune`. See logic.ts for the
// rule. Every run writes to prune_log, whatever the outcome.

import { assetUrl, daysToPrune, type Manifest, sizeConfirmed } from "./logic.ts";

const VERSION = "standby-prune/0.1.1";
const USER_AGENT =
  "OpenIslandTransitData/0.3 (+https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data)";
const REPO = "dfladagermccullugh-bot/Open-Island-Transit-Data";
const MANIFEST_URL = `https://raw.githubusercontent.com/${REPO}/data/manifest/raw.json`;

type Json = Record<string, unknown>;

async function rpc(name: string, args: Json): Promise<unknown> {
  const base = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
  const res = await fetch(`${base}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": key, "Authorization": `Bearer ${key}` },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc ${name} failed: HTTP ${res.status} ${await res.text()}`);
  return await res.json();
}

async function confirmed(tag: string, name: string, bytes: number): Promise<boolean> {
  const res = await fetch(assetUrl(REPO, tag, name), {
    headers: { "User-Agent": USER_AGENT, "Range": "bytes=0-0" },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  await res.body?.cancel();
  return sizeConfirmed(res.status, res.headers.get("content-range"), bytes);
}

async function log(rows: Json[]): Promise<void> {
  try {
    await rpc("record_prune", { p_rows: rows.map((r) => ({ ...r, collector_version: VERSION })) });
  } catch (err) {
    console.error(err);
  }
}

async function prune(): Promise<Json> {
  const res = await fetch(MANIFEST_URL, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    await log([{ error: `manifest: HTTP ${res.status}` }]);
    throw new Error(`manifest: HTTP ${res.status}`);
  }
  const manifest = (await res.json()) as Manifest;
  const stored = (await rpc("standby_stored_days", {})) as string[] | null;
  const { plans, kept } = daysToPrune(manifest, stored, new Date());

  const results: Json[] = [];
  for (const p of plans) {
    try {
      for (const f of p.files) {
        if (!(await confirmed(p.tag, f.name, f.bytes))) {
          throw new Error(`archive file not confirmed: ${f.name}`);
        }
      }
      const deleted = await rpc("prune_standby", {
        p_date: p.day,
        p_fetch_rows: p.fetchRows,
        p_digest: p.digest,
      });
      results.push({ service_date: p.day, files_confirmed: p.files.length, deleted });
    } catch (err) {
      results.push({ service_date: p.day, error: (err as Error).message.slice(0, 300) });
    }
  }
  for (const day of kept) results.push({ service_date: day, note: "not archived yet: kept" });
  await log(results.length ? results : [{ note: "nothing to prune" }]);
  return { ok: true, days: results };
}

let confirmedSecret: string | null = null;

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function authorised(given: string): Promise<boolean> {
  if (given.length < 32) return false;
  if (confirmedSecret !== null && sameSecret(confirmedSecret, given)) return true;
  if ((await rpc("collector_secret_ok", { p_secret: given })) === true) {
    confirmedSecret = given;
    return true;
  }
  return false;
}

Deno.serve(async (req: Request) => {
  const given = req.headers.get("x-collector-secret") ?? "";
  try {
    if (!(await authorised(given))) return new Response("forbidden", { status: 403 });
  } catch (err) {
    console.error(err);
    return new Response("auth check failed", { status: 500 });
  }
  try {
    return Response.json(await prune());
  } catch (err) {
    console.error(err);
    return Response.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
});
