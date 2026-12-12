# Future ideas (not planned)

Notes from the design mockups of December 2, 2026. Each item could be
possible, but the data or code for it does not exist yet. None of them is
part of a plan. Look at them again when the technical work starts again.

Built since the mockups, and so removed from this list: trends over the last
90 days (the Trends page offers it once 90 service days exist) and the
change from the previous 28 days (the home page shows it once 56 service
days exist); weekdays and weekends apart (the Routes page and
`current.by_day_type` in the period files); the heatmap of hour of day by
day of week (Trends); the median delay for each route and each stop (Routes
and Stops). Crowding was session 5 of `docs/plan-2026-12-10.md`; it is held (row below).

| Idea from the mockups | What it would need |
|---|---|
| "Next scheduled buses (live estimates)" at a stop | The browser would have to read the live feed. Passio may block that (CORS), and a relay would be a server, which the project does not have |
| Trends over all time | Only time: the data starts on November 19, 2026 |
| Route groups (Whidbey, Camano, commuter) | A reviewed grouping of routes, and new splits in the period files (`pipeline/periods.py`) |
| Compare one route against another, "Add route to compare" | Route-level files that line up by day and hour |
| A delay histogram for each route and stop | The route views count departures by minutes from the schedule; a chart and its tests |
| A "very late (more than 10 minutes)" band | A new published band. That is a definition change, so it needs Davin's approval |
| Ferry connections tab | The deferred ferry checks (WSDOT sailings) |
| A reason for a bad day ("rain, traffic") | An outside source such as weather or incident records |
| "Major timing point" labels for stops | A rule for which stops are major, from the printed timetables |
| Crowding by route and hour | A crowding level that follows riders getting off as well as on; Island Transit's answer on the passenger counter (`docs/decisions.md`, December 12, 2026) |
