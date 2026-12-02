# Future ideas (not planned)

Notes from the design mockups of December 2, 2026. Each item could be
possible, but the data or code for it does not exist yet. None of them is
part of a plan. Look at them again when the technical work starts again.

| Idea from the mockups | What it would need |
|---|---|
| "Next scheduled buses (live estimates)" at a stop | The browser would have to read the live feed. Passio may block that (CORS), and a relay would be a server, which the project does not have |
| Trends over the last 90 days and all time | Only time: the data starts on November 19, 2026 |
| Change from the previous 28 days | 56 service days of data (`previous_needs_service_days`) |
| Weekdays only, weekends only, by route group | New splits in the period files (`pipeline/periods.py`) |
| A heatmap of hour of day by day of week | Enough days for each cell, and a new summary |
| Compare one route against another, "Add route to compare" | Route-level files that line up by day and hour |
| Median delay for each route and each stop, and a delay histogram | Deviations kept per route and stop in the summaries |
| A "very late (more than 10 minutes)" band | A new published band. That is a definition change, so it needs Davin's approval |
| Ferry connections tab | The deferred ferry checks (WSDOT sailings) |
| A reason for a bad day ("rain, traffic") | An outside source such as weather or incident records |
| Occupancy shown on stop or route pages | `occupancy_status` is archived but not summarized |
| "Major timing point" labels for stops | A rule for which stops are major, from the printed timetables |
