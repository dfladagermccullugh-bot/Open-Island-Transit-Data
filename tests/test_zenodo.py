"""pipeline/zenodo.py against a local fake of Zenodo's deposit API.

The sandbox cannot reach zenodo.org, so every real call runs on GitHub's
runners (``.github/workflows/zenodo.yml``, first on sandbox.zenodo.org).
"""

import hashlib
import json
import re
import subprocess
import threading
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from pipeline import zenodo

TODAY = date(2026, 12, 13)


class FakeZenodo:
    """Depositions, their files and the actions a version needs."""

    def __init__(self):
        self.deps: dict[int, dict] = {}
        self.next_id = 100
        self.fail_puts = 0
        self.calls: list[str] = []

    def new(self, files=None, concept=None):
        i = self.next_id
        self.next_id += 1
        self.deps[i] = {
            "id": i,
            "submitted": False,
            "metadata": {},
            "files": dict(files or {}),
            "conceptrecid": concept or str(i),
        }
        return self.deps[i]

    def view(self, d, base):
        return {
            "id": d["id"],
            "submitted": d["submitted"],
            "title": d["metadata"].get("title", ""),
            "metadata": d["metadata"],
            "conceptrecid": d["conceptrecid"],
            "doi": f"10.5072/zenodo.{d['id']}" if d["submitted"] else "",
            "conceptdoi": f"10.5072/zenodo.{d['conceptrecid']}",
            "links": {
                "bucket": f"{base}/api/files/b{d['id']}",
                "html": f"{base}/deposit/{d['id']}",
                "newversion": f"{base}/api/deposit/depositions/{d['id']}/actions/newversion",
                "latest_draft": f"{base}/api/deposit/depositions/{d['id']}",
            },
        }


@pytest.fixture
def fake():
    state = FakeZenodo()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def reply(self, code, body=None):
            data = json.dumps(body).encode() if body is not None else b""
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def body(self):
            n = int(self.headers.get("Content-Length") or 0)
            return self.rfile.read(n)

        def route(self, method):
            state.calls.append(f"{method} {self.path}")
            assert self.headers["Authorization"] == "Bearer secret-token"
            base = f"http://127.0.0.1:{self.server.server_port}"
            path = self.path.split("?")[0]
            payload = self.body()
            if m := re.fullmatch(r"/api/files/b(\d+)/(.+)", path):
                d = state.deps[int(m[1])]
                if state.fail_puts:
                    state.fail_puts -= 1
                    return self.reply(500, {"message": "try again"})
                if d["submitted"]:
                    return self.reply(403, {"message": "published"})
                md5 = hashlib.md5(payload).hexdigest()
                d["files"][m[2]] = {"md5": md5, "size": len(payload), "id": f"f{len(state.calls)}"}
                return self.reply(
                    201, {"key": m[2], "size": len(payload), "checksum": f"md5:{md5}"}
                )
            if path == "/api/deposit/depositions":
                if method == "GET":
                    return self.reply(200, [state.view(d, base) for d in state.deps.values()])
                return self.reply(201, state.view(state.new(), base))
            m = re.fullmatch(r"/api/deposit/depositions/(\d+)(/.*)?", path)
            d = state.deps[int(m[1])]
            rest = m[2] or ""
            if rest == "" and method == "GET":
                return self.reply(200, state.view(d, base))
            if rest == "" and method == "PUT":
                if d["submitted"]:
                    return self.reply(403, {})
                d["metadata"] = json.loads(payload)["metadata"]
                return self.reply(200, state.view(d, base))
            if rest == "/files":
                return self.reply(
                    200,
                    [
                        {"id": f["id"], "filename": n, "filesize": f["size"], "checksum": f["md5"]}
                        for n, f in d["files"].items()
                    ],
                )
            if m2 := re.fullmatch(r"/files/(.+)", rest):
                if d["submitted"]:
                    return self.reply(403, {})
                d["files"] = {n: f for n, f in d["files"].items() if f["id"] != m2[1]}
                return self.reply(204)
            if rest == "/actions/publish":
                d["submitted"] = True
                return self.reply(202, state.view(d, base))
            if rest == "/actions/newversion":
                new = state.new(files=d["files"], concept=d["conceptrecid"])
                new["metadata"] = dict(d["metadata"])
                view = state.view(d, base)
                view["links"]["latest_draft"] = f"{base}/api/deposit/depositions/{new['id']}"
                return self.reply(201, view)
            return self.reply(404, {})

        def do_GET(self):
            self.route("GET")

        def do_POST(self):
            self.route("POST")

        def do_PUT(self):
            self.route("PUT")

        def do_DELETE(self):
            self.route("DELETE")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state.base = f"http://127.0.0.1:{server.server_port}"
    yield state
    server.shutdown()


def _world(tmp_path: Path, months=("2026-11",), parsed_text="v1") -> tuple[Path, Path]:
    """A data branch checkout (a git repository) and its Release files."""
    data, releases = tmp_path / "data", tmp_path / "releases"
    (data / "manifest").mkdir(parents=True)
    (data / "reports").mkdir()
    raw_days, parsed_days = {}, {}
    for month in months:
        (data / "reports" / f"{month}.json").write_text("{}")
        day = f"{month}-20"
        for tag, name, text, days in (
            (f"raw-{month}", f"raw-{day}.parquet", f"raw {month}", raw_days),
            (f"parsed-{month}", f"vehicles-{day}.parquet", f"{parsed_text} {month}", parsed_days),
        ):
            (releases / tag).mkdir(parents=True, exist_ok=True)
            (releases / tag / name).write_text(text)
            sha = hashlib.sha256(text.encode()).hexdigest()
            days[day] = {
                "release_tag": tag,
                "files": [{"name": name, "bytes": len(text), "sha256": sha}],
            }
    (data / "manifest" / "raw.json").write_text(json.dumps({"days": raw_days}))
    (data / "manifest" / "parsed.json").write_text(json.dumps({"days": parsed_days}))
    git = ["git", "-C", str(data), "-c", "user.name=t", "-c", "user.email=t@example.org"]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "add", "-A"], check=True)
    subprocess.run([*git, "commit", "-q", "-m", "data"], check=True)
    return data, releases


def local_fetch(tag, name, dest, sha256):
    return dest / name


def _deposit(fake, out, publish=False):
    api = zenodo.Zenodo(fake.base, "secret-token")
    return zenodo.deposit(api, out, "o/r", TODAY, None, publish)


def test_build_is_the_same_bytes_twice_and_lists_every_inner_file(tmp_path):
    data, releases = _world(tmp_path)
    a = zenodo.build(data, releases, tmp_path / "a", local_fetch)
    b = zenodo.build(data, releases, tmp_path / "b", local_fetch)
    assert a == b
    assert [f["name"] for f in a["files"]] == [
        "parsed-2026-11.zip",
        "raw-2026-11.zip",
        "data-branch-2026-11-20.zip",
    ]
    for f in a["files"][:2]:
        a_bytes = (tmp_path / "a" / f["name"]).read_bytes()
        assert a_bytes == (tmp_path / "b" / f["name"]).read_bytes()
    raw = next(f for f in a["files"] if f["name"] == "raw-2026-11.zip")
    assert raw["contains"] == [
        {
            "name": "raw-2026-11-20.parquet",
            "bytes": 11,
            "sha256": hashlib.sha256(b"raw 2026-11").hexdigest(),
        }
    ]
    assert a["version"] == "2026-11" and len(a["data_commit"]) == 40


def test_a_file_that_does_not_match_its_manifest_is_refused(tmp_path):
    data, releases = _world(tmp_path)
    (releases / "raw-2026-11" / "raw-2026-11-20.parquet").write_text("tampered")
    with pytest.raises(RuntimeError, match="SHA-256 differs"):
        zenodo.build(data, releases, tmp_path / "out", local_fetch)


def test_the_first_version_is_a_draft_until_publish_is_asked(tmp_path, fake):
    data, releases = _world(tmp_path)
    out = tmp_path / "out"
    zenodo.build(data, releases, out, local_fetch)
    draft = _deposit(fake, out)
    [d] = fake.deps.values()
    assert not d["submitted"] and draft["id"] == d["id"]
    assert set(d["files"]) == {
        "raw-2026-11.zip",
        "parsed-2026-11.zip",
        "data-branch-2026-11-20.zip",
        "MANIFEST.json",
    }
    assert d["metadata"]["license"] == "cc-by-4.0" and d["metadata"]["version"] == "2026-11"
    assert not any("publish" in c for c in fake.calls)
    # The same run again changes nothing: the draft is reused, no file is sent.
    fake.calls.clear()
    _deposit(fake, out)
    assert len(fake.deps) == 1 and not any(c.startswith("PUT /api/files") for c in fake.calls)
    done = _deposit(fake, out, publish=True)
    assert d["submitted"] and done["doi"]


def test_a_new_month_is_a_new_version_that_keeps_the_unchanged_raw_zip(tmp_path, fake):
    data, releases = _world(tmp_path)
    out = tmp_path / "out"
    zenodo.build(data, releases, out, local_fetch)
    first = _deposit(fake, out, publish=True)
    data2, releases2 = _world(tmp_path / "next", months=("2026-11", "2026-12"), parsed_text="v2")
    zenodo.build(data2, releases2, out, local_fetch)
    fake.calls.clear()
    second = _deposit(fake, out, publish=True)
    assert second["id"] != first["id"] and second["conceptrecid"] == first["conceptrecid"]
    sent = [c.split("/")[-1] for c in fake.calls if c.startswith("PUT /api/files")]
    # November's raw zip did not change, so it is carried over, not sent again;
    # November's parsed zip changed (v2), so it is replaced.
    assert "raw-2026-11.zip" not in sent and "parsed-2026-11.zip" in sent
    assert {"raw-2026-12.zip", "parsed-2026-12.zip", "MANIFEST.json"} <= set(sent)
    old = fake.deps[first["id"]]
    assert "data-branch-2026-11-20.zip" in old["files"]  # the published version is untouched
    new = fake.deps[second["id"]]
    assert "data-branch-2026-11-20.zip" not in new["files"]  # replaced by the newer snapshot


def test_a_failed_upload_is_retried_and_a_stopped_run_resumes(tmp_path, fake, monkeypatch):
    monkeypatch.setattr(zenodo.time, "sleep", lambda s: None)
    data, releases = _world(tmp_path)
    out = tmp_path / "out"
    zenodo.build(data, releases, out, local_fetch)
    fake.fail_puts = 2  # two 500s, then the upload goes through
    _deposit(fake, out)
    [d] = fake.deps.values()
    assert len(d["files"]) == 4
    fake.fail_puts = zenodo.RETRIES  # every try fails: the run stops
    (out / "MANIFEST.json").write_text((out / "MANIFEST.json").read_text() + " ")
    with pytest.raises(RuntimeError, match="after 5 tries"):
        _deposit(fake, out)
    _deposit(fake, out)  # the next run resumes in the same draft
    assert len(fake.deps) == 1 and len(d["files"]) == 4


def test_a_published_version_is_never_changed():
    api = zenodo.Zenodo("http://127.0.0.1:9", "t")
    with pytest.raises(RuntimeError, match="published"):
        api.remove({"id": 1, "submitted": True}, "f1")


def test_the_workflow_publishes_only_when_its_publish_input_is_true():
    root = Path(__file__).resolve().parents[1]
    text = (root / ".github" / "workflows" / "zenodo.yml").read_text()
    publish_lines = [line for line in text.splitlines() if "--publish" in line]
    assert publish_lines == ['          if [ "$PUBLISH" = "true" ]; then args+=(--publish); fi']
    assert "PUBLISH: ${{ inputs.publish }}" in text
    assert "        default: false" in text


def test_deposit_needs_the_token_from_the_environment(monkeypatch):
    import sys

    monkeypatch.delenv("ZENODO_TOKEN", raising=False)
    monkeypatch.setattr(sys, "argv", ["zenodo", "deposit", "--target", "sandbox"])
    with pytest.raises(SystemExit):
        zenodo.main()
