"""The archive on Zenodo: one record, one version for each closed month.

    python -m pipeline.zenodo build --data data-branch --releases work/releases --out work/zenodo
    python -m pipeline.zenodo deposit --target sandbox --out work/zenodo
    python -m pipeline.zenodo deposit --target zenodo --out work/zenodo --publish

Zenodo (CERN's free research archive) gives the archive a DOI. The record's
concept DOI always points to the newest version; each version has its own
DOI. GitHub's Zenodo link is not used: it archives only each Release's
source code, never the data files, and would fire on every Release.

``build`` makes, from a data branch checkout and the Release files, the
files of one version, in ``--out``:

- ``raw-YYYY-MM.zip`` for every closed month: the month's raw Release files
  (stored, not compressed again). Raw files never change, so these zips are
  carried from version to version unchanged.
- ``parsed-YYYY-MM.zip`` for every closed month: its parsed tables, stop
  events, rider alerts and TIDES files, as the manifests name them now.
- ``data-branch-<date>.zip``: the whole ``data`` branch at the checked-out
  commit (``git archive``).
- ``MANIFEST.json``: every file, every file inside each zip with its
  SHA-256, the ``data`` commit, the version lock and the version label (the
  newest closed month).

Zips are written with fixed timestamps and sorted names, so the same inputs
give the same bytes, and a file whose bytes did not change is not uploaded
again.

``deposit`` finds the record by its title among the token owner's
depositions. With none it creates one; with a published one it opens a new
version (Zenodo copies the previous version's files into it); an open draft
is reused, so a failed run resumes. In the draft, a file with the same name
and MD5 is kept, a changed one is replaced, one no longer built is removed,
and the metadata is set. Nothing is published without ``--publish``, which
the workflow passes only when its ``publish`` input is true. No code path
deletes a published version or a file of one. Requests are retried on 5xx.
The token is read only from ``ZENODO_TOKEN``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import zipfile
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any

import requests

from pipeline import release
from pipeline.common import RELEASE_MANIFESTS, load_json, sha256_file
from pipeline.config import PACIFIC, REPO

ZENODO_VERSION = "zenodo/0.1.0"
BASES = {"zenodo": "https://zenodo.org", "sandbox": "https://sandbox.zenodo.org"}
TITLE = "Open Island Transit Data: Island Transit's live bus feed, archived, with on-time figures"
SITE = "https://islandtransitdata.org/"
ZIP_TIME = (1980, 1, 1, 0, 0, 0)
MAX_FILES = 100  # Zenodo's limit per record
RETRIES = 5


# --- building one version ---------------------------------------------------------


def closed_months(data: Path) -> list[str]:
    """Months with a monthly report (``reports/YYYY-MM.json``)."""
    return sorted(p.stem for p in (data / "reports").glob("????-??.json"))


def month_files(data: Path, month: str) -> dict[str, list[dict[str, Any]]]:
    """Release tag -> every file the manifests name in it for ``month``."""
    out: dict[str, dict[str, dict[str, Any]]] = {}
    for manifest in RELEASE_MANIFESTS:
        days = (load_json(data / "manifest" / f"{manifest}.json") or {}).get("days", {})
        for day, entry in days.items():
            tag = entry.get("release_tag")
            if day.startswith(month) and tag:
                for f in entry.get("files", []):
                    out.setdefault(tag, {})[f["name"]] = f
    return {tag: [files[n] for n in sorted(files)] for tag, files in sorted(out.items())}


Fetch = Callable[[str, str, Path, str], Path]


def github_fetch(repo: str) -> Fetch:
    def fetch(tag: str, name: str, dest: Path, sha256: str) -> Path:
        return release.fetch(tag, repo, name, dest, sha256)

    return fetch


def write_zip(path: Path, members: list[tuple[str, Path]]) -> list[dict[str, Any]]:
    """A stored zip with fixed timestamps; returns its members' entries."""
    entries = []
    tmp = path.with_suffix(".part")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED) as z:
        for name, src in sorted(members):
            info = zipfile.ZipInfo(name, date_time=ZIP_TIME)
            info.external_attr = 0o644 << 16
            with src.open("rb") as fh, z.open(info, "w") as out:
                for chunk in iter(lambda: fh.read(1 << 20), b""):
                    out.write(chunk)
            entries.append({"name": name, "bytes": src.stat().st_size, "sha256": sha256_file(src)})
    tmp.replace(path)
    return entries


def git_archive(data: Path, path: Path) -> str:
    """The data branch checkout at HEAD as a zip; returns the commit."""
    commit = subprocess.run(
        ["git", "-C", str(data), "rev-parse", "HEAD"], capture_output=True, text=True, check=True
    ).stdout.strip()
    subprocess.run(
        ["git", "-C", str(data), "archive", "--format=zip", "-o", str(path.resolve()), commit],
        check=True,
    )
    return commit


def build(data: Path, releases: Path, out: Path, fetch: Fetch) -> dict[str, Any]:
    """Write every file of the version into ``out``; return the manifest."""
    out.mkdir(parents=True, exist_ok=True)
    months = closed_months(data)
    if not months:
        raise RuntimeError("no closed month: nothing to deposit")
    files: list[dict[str, Any]] = []
    for month in months:
        for tag, entries in month_files(data, month).items():
            members = []
            for f in entries:
                path = fetch(tag, f["name"], releases / tag, f["sha256"])
                if sha256_file(path) != f["sha256"]:
                    raise RuntimeError(f"{tag}/{f['name']}: SHA-256 differs from its manifest")
                members.append((f["name"], path))
            name = f"{tag}.zip"
            inner = write_zip(out / name, members)
            files.append(_entry(out / name, inner))
    snapshot = f"data-branch-{_latest_day(data)}.zip"
    commit = git_archive(data, out / snapshot)
    files.append(_entry(out / snapshot, None))
    lock = load_json(Path(__file__).with_name("versions.lock.json")) or {}
    manifest = {
        "zenodo_version": ZENODO_VERSION,
        "version": months[-1],
        "closed_months": months,
        "data_commit": commit,
        "stage_versions": {k: v["version"] for k, v in lock.get("stages", {}).items()},
        "files": files,
    }
    (out / "MANIFEST.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    if len(files) + 1 > MAX_FILES:
        raise RuntimeError(f"{len(files) + 1} files: over Zenodo's {MAX_FILES} per record")
    return manifest


def _entry(path: Path, inner: list[dict[str, Any]] | None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "name": path.name,
        "bytes": path.stat().st_size,
        "sha256": sha256_file(path),
        "md5": md5_file(path),
    }
    if inner is not None:
        out["contains"] = inner
    return out


def _latest_day(data: Path) -> str:
    days = (load_json(data / "manifest" / "raw.json") or {}).get("days", {})
    return max(days) if days else date.today().isoformat()


def md5_file(path: Path) -> str:
    h = hashlib.md5(usedforsecurity=False)
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --- Zenodo's deposit API ------------------------------------------------------------


class Zenodo:
    """The few calls of Zenodo's deposit API that a version needs."""

    def __init__(self, base: str, token: str, session: requests.Session | None = None):
        self.base = base.rstrip("/")
        self.http = session or requests.Session()
        self.http.headers["Authorization"] = f"Bearer {token}"

    def call(self, method: str, url: str, **kw: Any) -> requests.Response:
        if not url.startswith("http"):
            url = f"{self.base}{url}"
        for attempt in range(RETRIES):
            body: Any = kw.get("data")
            if body is not None and hasattr(body, "seek"):
                body.seek(0)  # a file is sent again from its start
            r = self.http.request(method, url, timeout=600, **kw)
            if r.status_code < 500:
                if r.status_code >= 400:
                    raise RuntimeError(f"{method} {url}: {r.status_code} {r.text[:500]}")
                return r
            time.sleep(min(60, 2**attempt))
        raise RuntimeError(f"{method} {url}: {r.status_code} after {RETRIES} tries")

    def mine(self) -> list[dict[str, Any]]:
        r = self.call("GET", "/api/deposit/depositions", params={"size": 100, "sort": "mostrecent"})
        return [
            d
            for d in r.json()
            if d.get("title") == TITLE or (d.get("metadata") or {}).get("title") == TITLE
        ]

    def draft(self) -> dict[str, Any]:
        """The open draft of the record: reused, else a new version of the
        published record, else a new record."""
        records = self.mine()
        drafts = [d for d in records if not d.get("submitted")]
        if drafts:
            return drafts[0]
        published = [d for d in records if d.get("submitted")]
        if not published:
            return self.call("POST", "/api/deposit/depositions", json={}).json()
        latest = max(published, key=lambda d: d["id"])
        r = self.call("POST", latest["links"]["newversion"])
        return self.call("GET", r.json()["links"]["latest_draft"]).json()

    def files(self, draft: dict[str, Any]) -> list[dict[str, Any]]:
        return self.call("GET", f"/api/deposit/depositions/{draft['id']}/files").json()

    def remove(self, draft: dict[str, Any], file_id: str) -> None:
        if draft.get("submitted"):
            raise RuntimeError("refusing to change a published version")
        self.call("DELETE", f"/api/deposit/depositions/{draft['id']}/files/{file_id}")

    def upload(self, draft: dict[str, Any], path: Path, md5: str) -> None:
        url = f"{draft['links']['bucket']}/{path.name}"
        with path.open("rb") as fh:
            r = self.call("PUT", url, data=fh, headers={"Content-Type": "application/octet-stream"})
        got = r.json().get("checksum", "")
        if got != f"md5:{md5}":
            raise RuntimeError(f"{path.name}: Zenodo holds {got}, expected md5:{md5}")

    def set_metadata(self, draft: dict[str, Any], metadata: dict[str, Any]) -> dict[str, Any]:
        url = f"/api/deposit/depositions/{draft['id']}"
        return self.call("PUT", url, json={"metadata": metadata}).json()

    def publish(self, draft: dict[str, Any]) -> dict[str, Any]:
        return self.call("POST", f"/api/deposit/depositions/{draft['id']}/actions/publish").json()


def metadata(manifest: dict[str, Any], repo: str, today: date, orcid: str | None) -> dict[str, Any]:
    creator: dict[str, Any] = {"name": "Fladager-McCullough, Davin"}
    if orcid:
        creator["orcid"] = orcid
    months = ", ".join(manifest["closed_months"])
    return {
        "upload_type": "dataset",
        "title": TITLE,
        "creators": [creator],
        "description": (
            "<p>An independent archive of Island Transit's public GTFS-Realtime feeds "
            "(Whidbey and Camano Islands, Washington), saved every 20 seconds since "
            "November 19, 2026, with the tables parsed from it, stop times and on-time "
            "figures inferred from the bus positions, and the same months in the TIDES "
            f"format. This version holds the closed months {months}.</p>"
            "<p>Every arrival and departure time is inferred from bus positions; none is "
            "Island Transit's own record. The project is not affiliated with Island Transit. "
            f'Methods, limits and the codebook: <a href="{SITE}">{SITE}</a>.</p>'
            "<p>The derived tables are released under CC BY 4.0. The raw responses are "
            "republished as received, and no rights are claimed in them.</p>"
            "<p><code>MANIFEST.json</code> lists every file, and every file inside each zip, "
            "with its SHA-256.</p>"
        ),
        "access_right": "open",
        "license": "cc-by-4.0",
        "keywords": [
            "public transit",
            "GTFS-Realtime",
            "on-time performance",
            "data quality",
            "TIDES",
            "Island Transit",
            "Whidbey Island",
            "Camano Island",
        ],
        "related_identifiers": [
            {
                "identifier": f"https://github.com/{repo}",
                "relation": "isSupplementTo",
                "resource_type": "software",
            },
            {
                "identifier": SITE,
                "relation": "isDocumentedBy",
                "resource_type": "publication-other",
            },
        ],
        "version": manifest["version"],
        "publication_date": today.isoformat(),
    }


def deposit(
    api: Zenodo, out: Path, repo: str, today: date, orcid: str | None, publish: bool
) -> dict[str, Any]:
    """Bring the draft's files and metadata to the version in ``out``; publish
    only with ``publish``. Returns the draft or the published version."""
    manifest = json.loads((out / "MANIFEST.json").read_text(encoding="utf-8"))
    want = {f["name"]: f["md5"] for f in manifest["files"]}
    want["MANIFEST.json"] = md5_file(out / "MANIFEST.json")
    draft = api.draft()
    have = {f["filename"]: f for f in api.files(draft)}
    for name, f in have.items():
        if want.get(name) != f["checksum"].removeprefix("md5:"):
            print(f"remove {name}")
            api.remove(draft, f["id"])
    for name, md5 in want.items():
        if name in have and have[name]["checksum"].removeprefix("md5:") == md5:
            print(f"keep {name}")
            continue
        print(f"upload {name}")
        api.upload(draft, out / name, md5)
    final = {f["filename"]: f["checksum"].removeprefix("md5:") for f in api.files(draft)}
    if final != want:
        raise RuntimeError(f"the draft's files are not the version's: {sorted(final)}")
    draft = api.set_metadata(draft, metadata(manifest, repo, today, orcid))
    print(f"draft {draft['id']}: {draft.get('links', {}).get('html', '')}")
    if not publish:
        print("not published (no --publish)")
        return draft
    done = api.publish(draft)
    print(f"published {done.get('doi', '')} (concept {done.get('conceptdoi', '')})")
    return done


def main() -> int:
    ap = argparse.ArgumentParser(description="The archive on Zenodo.")
    sub = ap.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="make the files of one version")
    b.add_argument("--data", type=Path, default=Path("data-branch"))
    b.add_argument("--releases", type=Path, default=Path("work/releases"))
    b.add_argument("--out", type=Path, default=Path("work/zenodo"))
    b.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    d = sub.add_parser("deposit", help="bring the draft to the built version")
    d.add_argument("--target", choices=sorted(BASES), required=True)
    d.add_argument("--out", type=Path, default=Path("work/zenodo"))
    d.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", REPO))
    d.add_argument("--publish", action="store_true", help="publish the draft (never by default)")
    args = ap.parse_args()
    if args.command == "build":
        m = build(args.data, args.releases, args.out, github_fetch(args.repo))
        files, commit = len(m["files"]) + 1, m["data_commit"]
        print(f"version {m['version']}: {files} files, data commit {commit}")
        return 0
    token = os.environ.get("ZENODO_TOKEN")
    if not token:
        ap.error("ZENODO_TOKEN is not set")
    from pipeline.common import utcnow

    today = utcnow().astimezone(PACIFIC).date()
    api = Zenodo(BASES[args.target], token)
    deposit(api, args.out, args.repo, today, os.environ.get("ZENODO_ORCID") or None, args.publish)
    return 0


if __name__ == "__main__":
    sys.exit(main())
