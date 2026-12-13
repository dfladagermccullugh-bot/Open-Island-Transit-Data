# Examples

Short scripts that read the published data, and one longer walk-through. The
site's Download page and the main README show these files.
`scripts/check_examples.py` runs every one of them against the live data each
week, so they keep working.

| File | What it does | Needs |
|---|---|---|
| `quickstart.py` | Daily figures, then the latest day's stop events | `pandas pyarrow` |
| `quickstart.R` | The same in R | `readr arrow` |
| `quickstart.sql` | The same in DuckDB | `duckdb` |
| `decode_raw.py` | Decodes one day of raw feed answers and prints the buses | `pandas pyarrow gtfs-realtime-bindings` |
| `raw_to_on_time.ipynb` | From raw feed answers to on time, for one route at one timepoint on one day, compared with the published stop events | `pandas pyarrow gtfs-realtime-bindings` and Jupyter |

The notebook uses a simplified method. It is not the pipeline: the rules
that the published figures use are in `docs/methods.md`.
