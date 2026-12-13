# TIDES table schemas, v1.0

Copied unchanged from the TIDES specification
(https://github.com/TIDES-transit/TIDES, tag `v1.0`, commit
`b2cb23178e00cb58dbdb1b9a5a8626818278ecbb`, folder `spec/`). TIDES is licensed under
Apache 2.0 and CC BY 4.0 (see that repository).

`pipeline/tides.py` writes three TIDES tables for each closed month and
checks them against these schemas. To move to a newer TIDES release, copy
its schemas into a new folder, change `TIDES_TAG` in `pipeline/tides.py`
and bump the monthly stage's version.
