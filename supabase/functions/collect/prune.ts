// Prune: free space in the collector, one archived day at a time.
//
// A day's stored responses are deleted only when all of these hold:
//   1. the day is listed in the archive manifest on GitHub,
//   2. every file the manifest lists for it can be downloaded at its recorded size
//      (a one-byte ranged GET; GitHub's file host refuses HEAD requests),
//   3. the database's own row count and digest for the day equal the manifest's
//      (checked again inside the database by prune_raw),
//   4. the day is at least 3 days old.
// Since collect/0.5.0 (migration 0014) two more kinds of rows go the same way,
// once the day is at least 7 days old:
//   - the day's fetch_log rows, after its fetch-log-<date>.csv is confirmed;
//     prune_fetch_log refuses while any stored response of the day remains
//     and checks the count and first and last fetch ids against the manifest;
//   - the day's rider alerts (agency_alert_fetch), after its
//     raw-agency-alerts-<date>.parquet is confirmed; prune_agency_alerts
//     checks the count and digest of the manifest's agency_alerts block.

export interface ManifestFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface AgencyAlertsBlock {
  status: string;
  fetch_rows?: number;
  digest?: string;
  files?: string[];
}

export interface ManifestDay {
  service_date: string;
  raw_rows: number;
  digest: string;
  fetch_rows?: number;
  first_fetch_id?: number | null;
  last_fetch_id?: number | null;
  release_tag?: string;
  files: ManifestFile[];
  static?: { static_fetch_id: number; sha256: string | null; file?: string }[];
  agency_alerts?: AgencyAlertsBlock;
}

export interface Manifest {
  days: Record<string, ManifestDay>;
}

const DAY_MS = 86_400_000;

/** Calendar date (YYYY-MM-DD) in America/Los_Angeles for an instant. */
export function pacificDate(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  return parts; // en-CA formats as YYYY-MM-DD
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Stored responses are kept 3 days; the fetch log and rider alerts 7. */
export const RAW_MIN_AGE_DAYS = 3;
export const LOG_MIN_AGE_DAYS = 7;

/**
 * The days to try, oldest first: Pacific days still stored, at least
 * `minAge` days before today (Pacific), whose manifest entry passes `usable`.
 * The list comes from the days actually stored (collect/0.3.1), so one day
 * that can never be pruned takes one place and does not starve later days.
 */
function storedDaysToPrune(
  manifest: Manifest,
  storedDays: string[] | null,
  now: Date,
  minAge: number,
  maxDays: number,
  usable: (day: string, entry: ManifestDay) => boolean,
): string[] {
  const last = addDays(pacificDate(now), -minAge);
  const out: string[] = [];
  for (const day of [...new Set(storedDays ?? [])].sort()) {
    if (day > last) break;
    const entry = manifest.days?.[day];
    if (entry && entry.release_tag && usable(day, entry)) out.push(day);
    if (out.length >= maxDays) break;
  }
  return out;
}

/**
 * Days whose stored responses to try (`stored_raw_days`, migration 0009):
 * at least 3 days old, in the manifest with a release tag and files.
 */
export function daysToPrune(
  manifest: Manifest,
  storedDays: string[] | null,
  now: Date,
  maxDays = 14,
): string[] {
  return storedDaysToPrune(
    manifest,
    storedDays,
    now,
    RAW_MIN_AGE_DAYS,
    maxDays,
    (_, e) => (e.files?.length ?? 0) > 0,
  );
}

/** The day's fetch-log file in the manifest, if listed. */
export function fetchLogFile(
  day: string,
  entry: ManifestDay,
): ManifestFile | undefined {
  return entry.files?.find((f) => f.name === `fetch-log-${day}.csv`);
}

/** The day's rider-alerts file in the manifest, if its block reads "ok". */
export function agencyAlertsFile(
  day: string,
  entry: ManifestDay,
): ManifestFile | undefined {
  const block = entry.agency_alerts;
  if (
    block?.status !== "ok" || typeof block.fetch_rows !== "number" ||
    !block.digest
  ) {
    return undefined;
  }
  const name = block.files?.[0] ?? `raw-agency-alerts-${day}.parquet`;
  return entry.files?.find((f) => f.name === name);
}

/**
 * Days whose fetch-log rows to try (`stored_fetch_log_days`, migration 0014):
 * at least 7 days old, with a listed fetch-log file and the counts
 * prune_fetch_log checks.
 */
export function fetchLogDaysToPrune(
  manifest: Manifest,
  storedDays: string[] | null,
  now: Date,
  maxDays = 14,
): string[] {
  return storedDaysToPrune(
    manifest,
    storedDays,
    now,
    LOG_MIN_AGE_DAYS,
    maxDays,
    (day, e) =>
      fetchLogFile(day, e) !== undefined && typeof e.fetch_rows === "number" &&
      typeof e.first_fetch_id === "number" &&
      typeof e.last_fetch_id === "number",
  );
}

/**
 * Days whose rider alerts to try (`stored_agency_alert_days`, migration
 * 0014): at least 7 days old, with an "ok" agency_alerts block and its file.
 */
export function alertDaysToPrune(
  manifest: Manifest,
  storedDays: string[] | null,
  now: Date,
  maxDays = 14,
): string[] {
  return storedDaysToPrune(
    manifest,
    storedDays,
    now,
    LOG_MIN_AGE_DAYS,
    maxDays,
    (day, e) => agencyAlertsFile(day, e) !== undefined,
  );
}

/**
 * Days whose rider alerts are archived ("ok"): a later day's rows may name an
 * earlier day's row only if that later day's file already carries the body.
 */
export function archivedAlertDays(manifest: Manifest): string[] {
  return Object.entries(manifest.days ?? {})
    .filter(([day, e]) => agencyAlertsFile(day, e) !== undefined)
    .map(([day]) => day)
    .sort();
}

export function assetUrl(repo: string, tag: string, name: string): string {
  return `https://github.com/${repo}/releases/download/${tag}/${name}`;
}

/**
 * Total size from a Content-Range header such as "bytes 0-0/1158375".
 * Null when the header is absent or does not state a total.
 */
export function totalFromContentRange(header: string | null): number | null {
  const m = header ? /^bytes\s+\d+-\d+\/(\d+)$/.exec(header.trim()) : null;
  return m ? Number(m[1]) : null;
}

/**
 * True only when the response proves the file exists at the recorded size:
 * a 206 whose Content-Range total equals it. Anything else, including a
 * response that states no size, is not a confirmation.
 */
export function sizeConfirmed(status: number, contentRange: string | null, bytes: number): boolean {
  return status === 206 && totalFromContentRange(contentRange) === bytes;
}
