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
