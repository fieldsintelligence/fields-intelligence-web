# Status page go-live

The `/status` page and `/api/status` route use invented fixture data only in preview and development when `UPTIMEROBOT_API_KEY` is unset. The response then includes `source: "fixture"`. Production never serves that fixture. If `VERCEL_ENV=production` and the key is unset, the route returns the last good reading with `stale: true`, or a generic 503 when there is no last good reading.

## Go-live

1. Create the eight monitors with the Main API key:

   ```bash
   UPTIMEROBOT_MAIN_KEY=... npm run uptimerobot:setup
   ```

   Add `--dry-run` to print the planned creates and updates without writing. The script never deletes monitors and never prints the key. It matches an existing monitor by URL after lowercasing the scheme and host and ignoring a trailing slash, then updates that monitor to the spec name and settings. A list response with `data` and no `nextLink` is the end of the list.

2. Set the **read-only** API key as `UPTIMEROBOT_API_KEY` in the Vercel project environment. Do not use a `NEXT_PUBLIC_` prefix, and do not paste the key into chat or the repository.

3. Redeploy the preview so the route can call UptimeRobot. Confirm `/api/status` returns `source: "live"` and `/status` no longer shows the fixture banner.

Production publish is a later tagged release. This document does not change the deploy path in `docs/deploy.md`.

## What the route reads

- Current API: `GET https://api.uptimerobot.com/v3/monitors` lists monitors. Per-monitor uptime is `GET /v3/monitors/{id}/stats/uptime` for one range of up to 90 days, and average latency is `GET /v3/monitors/{id}/stats/response-time`. Those v3 stats calls are one range or one monitor at a time. The Free plan allows 10 API requests per minute.
- Daily bars and the newest latency sample therefore come from one legacy call that still returns both in a single response: `POST https://api.uptimerobot.com/v2/getMonitors` with `timezone=1`, `response_times=1`, `response_times_start_date` / `response_times_end_date` covering the last 48 hours, `response_times_limit=600`, `logs=1`, `logs_limit=200`, `logs_start_date` / `logs_end_date` covering the last 90 days, and `custom_uptime_ranges` set to 90 UTC day ranges. The page shows the `response_times` entry with the largest `datetime`. A missing or empty `response_times` list shows no latency figure. The read-only key is sent in the POST body. That v2 call sits behind a status-source adapter. The shared UptimeRobot cache TTL is 60 seconds. The route checks the fields the page uses before mapping them. A payload that fails that check is treated like any other upstream failure.
- Daily bars use the log workaround in `dailyUptimeFromLogs` when the payload includes a `logs` array. See **Known vendor issues**. Log `datetime` values are real UTC, matching `response_times`. Each UTC day's observed window is `[max(dayStart, createdUtc), min(dayEnd, now)]`. Downtime is the overlap of type-1 intervals with that window. A down log with duration `0` or missing duration ends at the next log, or at `now` when it is the latest event. Paused type-99 time is excluded from observed time. Days entirely before creation, and days with zero observed seconds, stay no data. If `logs` is absent, the page falls back to `custom_uptime_ranges`.
- v2 `create_datetime` is packed in the account timezone. The adapter requests `timezone=1` and converts `true UTC = raw - timezone_minutes * 60`. The offset is accepted as a number or a numeric string. A UTC day whose end is before that creation time is no data, even when `custom_uptime_ranges` reports `100.000`. The creation day itself counts as data. Empty range gaps stay no data. If `timezone` is missing, a day is no data only when it ends before the earliest plausible creation (`raw - 14 hours`).
- The setup script checks v3 list, create, and update request and response shapes from the OpenAPI document before it acts on them. A missing `nextLink` ends the list.
- The page matches each spec monitor by the same URL normalization. A spec monitor that is absent from the upstream response shows `unknown` with 90 grey bars.
- Current standby is a row state only. History bars still follow UptimeRobot daily uptime, so a standby day that was available stays green.
- Free-plan data retention is 3 months, including response times, which covers the 90 daily bars.

## Known vendor issues

WORKAROUND(uptimerobot-ratio-bug): UptimeRobot v2 `custom_uptime_ranges` and `all_time_uptime_ratio` return `0.000` for every range, including ranges before `create_datetime`, while a monitor is currently down. Observed 2026-12-30 on fields-aux. The status mapper rebuilds each UTC day's uptime from monitor logs until the vendor patch lands. If `logs` is absent, mapping still uses `custom_uptime_ranges`.

Vendor reference: UptimeRobot support email thread "API v2 getMonitors returns 0.000 uptime for every range, including before monitor creation, while a monitor is down" (support@uptimerobot.com). Support confirmed the bug on 2026-12-30 and passed it to their developers; no ticket number was issued and there is no fix ETA.

When UptimeRobot patches the ratios, remove `dailyUptimeFromLogs`, stop requesting logs, and map daily bars from `custom_uptime_ranges` again. Keep the `create_datetime` cutoff, because support says days before a monitor existed may read 100% once it recovers.

Docs:

- https://uptimerobot.com/api/v3/
- https://cdn.uptimerobot.com/api/openapi.yaml
- https://uptimerobot.com/api/legacy/#getMonitors
- https://uptimerobot.com/api/legacy/
- https://help.uptimerobot.com/en/articles/11360873-what-is-uptimerobot-data-retention-and-how-does-it-work-in-different-plans
- https://uptimerobot.com/pricing/
