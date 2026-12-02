// Standby prune: which days the standby collector may delete, and how a
// deletion is proved safe. Pure functions; index.ts does the requests.
//
// A standby day is deleted only when all of these hold:
//   1. the main archive manifest lists the day with a `standby` block whose
//      status is "ok" (pipeline/archive/standby.py wrote it after reading
//      every standby row of the day and checking the standby's own count
//      and digest),
//   2. every standby file the block names can be downloaded at its recorded
//      size (a one-byte ranged GET),
//   3. the standby database's own count and digest for the day equal the
//      block's (checked again inside the database by prune_standby),
//   4. the day is at least 3 days old.

export interface ManifestFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface StandbyBlock {
  status: string;
  fetch_rows?: number;
  digest?: string;
  files?: string[];
}

export interface ManifestDay {
  release_tag?: string;
  files: ManifestFile[];
  standby?: StandbyBlock;
}

export interface Manifest {
  days: Record<string, ManifestDay>;
}

const DAY_MS = 86_400_000;

export function pacificDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export interface Plan {
  day: string;
  tag: string;
  files: ManifestFile[];
  fetchRows: number;
  digest: string;
}

/**
 * Days to try, oldest first: the Pacific days the standby still stores
 * (`standby_stored_days`, standby migration 0002), up to 3 days before today
 * (Pacific). A day whose block is missing or not "ok", or that names a file
 * the day's file list lacks, is left out: it stays stored. Since
 * standby-prune/0.1.1 only stored days are listed, so a day kept for good no
 * longer fills the cap with days pruned already and starves later days.
 */
export function daysToPrune(
  manifest: Manifest,
  storedDays: string[] | null,
  now: Date,
  maxDays = 14,
): { plans: Plan[]; kept: string[] } {
  const plans: Plan[] = [];
  const kept: string[] = [];
  const last = addDays(pacificDate(now), -3);
  for (const day of [...new Set(storedDays ?? [])].sort()) {
    if (day > last) break;
    const entry = manifest.days?.[day];
    const s = entry?.standby;
    const names = s?.files ?? [];
    const files = names.map((n) => entry?.files?.find((f) => f.name === n));
    if (
      !entry?.release_tag || !s || s.status !== "ok" || typeof s.fetch_rows !== "number" ||
      !s.digest || !names.length || files.some((f) => f === undefined)
    ) {
      kept.push(day);
      continue;
    }
    plans.push({
      day,
      tag: entry.release_tag,
      files: files as ManifestFile[],
      fetchRows: s.fetch_rows,
      digest: s.digest,
    });
    if (plans.length >= maxDays) break;
  }
  return { plans, kept };
}

export function assetUrl(repo: string, tag: string, name: string): string {
  return `https://github.com/${repo}/releases/download/${tag}/${name}`;
}

export function totalFromContentRange(header: string | null): number | null {
  const m = header ? /^bytes\s+\d+-\d+\/(\d+)$/.exec(header.trim()) : null;
  return m ? Number(m[1]) : null;
}

export function sizeConfirmed(status: number, contentRange: string | null, bytes: number): boolean {
  return status === 206 && totalFromContentRange(contentRange) === bytes;
}
