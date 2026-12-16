"""``scripts/check_read_key.py`` says when the archive cannot read raw bodies,
and when the publishable key still can (D2)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import check_read_key as ck


def test_a_read_key_that_sees_a_row_passes():
    assert ck.verdict("secret", (200, 1), None) == []


def test_a_read_key_that_sees_nothing_fails():
    # Row-level security answers 200 with no rows; a revoked grant answers 401.
    assert ck.verdict("secret", (200, 0), None) == ["the secret key read no raw row (HTTP 200)"]
    assert ck.verdict("publishable", (401, 0), None)


def test_closed_needs_the_publishable_key_to_see_nothing():
    assert ck.verdict("secret", (200, 1), (401, 0)) == []
    assert ck.verdict("secret", (200, 1), (200, 1)) == ["the publishable key still reads raw rows"]


def test_standby_asks_the_standby_project_with_its_own_keys(monkeypatch, capsys):
    """DUE-43: --standby reads the standby's raw_export with STANDBY_READ_KEY,
    and with --closed also with the standby's publishable key."""
    asked = []
    monkeypatch.setattr(ck, "rows_seen", lambda key, url: asked.append((key, url)) or (200, 1))
    monkeypatch.delenv("STANDBY_SECRET_KEY", raising=False)
    assert ck.main(["--standby"]) == 0
    assert asked == [(ck.STANDBY_READ_KEY, ck.STANDBY_URL)]
    assert "standby read key: publishable" in capsys.readouterr().out
    asked.clear()
    assert ck.main(["--standby", "--closed"]) == 1  # until standby migration 0004
    assert asked[1] == (ck.STANDBY_PUBLISHABLE_KEY, ck.STANDBY_URL)


def test_the_standby_read_key_falls_back_to_the_publishable_key(monkeypatch):
    import importlib

    from pipeline import config

    monkeypatch.delenv("STANDBY_SECRET_KEY", raising=False)
    assert importlib.reload(config).STANDBY_READ_KEY == config.STANDBY_PUBLISHABLE_KEY
    monkeypatch.setenv("STANDBY_SECRET_KEY", "sb_secret_test")
    assert importlib.reload(config).STANDBY_READ_KEY == "sb_secret_test"
    monkeypatch.delenv("STANDBY_SECRET_KEY")
    importlib.reload(config)
