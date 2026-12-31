# Status page go-live

The `/status` page and `/api/status` route read live monitor data in production with `UPTIMEROBOT_API_KEY`. Non-production (`VERCEL_ENV !== "production"`) never reads `UPTIMEROBOT_API_KEY`, so preview and development cannot spend the production key. Non-production uses `UPTIMEROBOT_PREVIEW_API_KEY` when that variable is set. Otherwise it serves invented fixture data with `source: "fixture"` and the existing `Preview data` notice. Production never serves that fixture. If `VERCEL_ENV=production` and the key is unset, the route returns the last good reading with `stale: true`, or a generic 503 when there is no last good reading anywhere.

A successful live read writes a last-good snapshot to Vercel Runtime Cache through `@vercel/functions` `getCache()`, with a 7-day TTL. If Runtime Cache is unavailable, the same snapshot is written to the Next.js Data Cache. The cache key is `fields.status.lastGood.v1.<VERCEL_ENV>`, using `development` when `VERCEL_ENV` is unset, so preview and production snapshots stay isolated if the cache is shared. Production reads ignore any snapshot whose `source` is not `"live"`, and production never writes a non-live snapshot. A snapshot is saved only from a live read that is not stale, and it keeps that read's original flags. Vendor `getMonitors` failures and data-age stale reads are never saved. A health fetch failure does not make the page stale, so a successful vendor read with a health miss can still be saved. Serving a snapshot still sets `stale: true`. The snapshot is the mapped page model and never contains the API key or the vendor request body. Instance memory still keeps `lastGood` for the failure path. A cold instance whose live read fails serves the durable snapshot with `stale: true`, which shows the existing stale banner. The route returns `Status is temporarily unavailable.` / 503 only when no snapshot exists in instance memory or the durable cache.

Every instance also reads a shared Runtime Cache entry first. The shared key is `fields.status.shared.v1.<VERCEL_ENV>`. If that entry is 60 seconds old or less, the route serves it and does not call the vendor. If the entry is older, the route serves it immediately and refreshes in the background with `waitUntil` from `@vercel/functions`, behind lock key `fields.status.refreshLock.v1.<VERCEL_ENV>` with a 15 second TTL. Requests never wait on the vendor while any shared entry exists. In steady state that budget is at most one vendor call per 60 seconds across instances, and at most two per 60 seconds when the lock race below hits. A cold miss with no shared entry may wait on the vendor, still behind the lock. `/status` server-renders from the shared cache, fixture, or snapshot only. A page load never calls the vendor. The browser then refreshes from `/api/status` with a cacheable fetch.

Production `/api/status` success responses send `Cache-Control` and `Vercel-CDN-Cache-Control` of `public, s-maxage=60, stale-while-revalidate=300`. Snapshot or other stale responses use `public, s-maxage=15`. The 503 response is `no-store`. Preview and other non-production responses are `no-store`. Cached responses do not set cookies and do not vary on cookies or auth. `vercel.json` does not transform `Cache-Control` on `/api/status`. The client recomputes stale from the newest `lastCheckedAt` against its own clock when that sample is older than 15 minutes, so a CDN or stale-while-revalidate copy still flags old data.

Runtime Cache exposes `get`, `set`, and `delete` only. There is no atomic set-if-absent. The refresh lock writes a random token with a 15 second TTL, then reads the key back. The winner is the instance whose token is present on that read. Race window: if instance B writes after instance A has already read its own token back, both can observe a match and both may call the vendor. The window is the time between a successful read-back and a competing write. Accepted by Gray Beard on 2026-12-31: the worst case of 2 vendor calls per refresh is well under the 10-per-minute key limit, and the edge cache sits in front of it. The production 50-request burst check therefore passes at 2 vendor calls or fewer.

Server logs used to count vendor calls and confirm writes, with no secrets:

- `status vendor call`
- `status shared cache written`
- `status snapshot written`
- `status background refresh`

Every adapter failure is logged once on the server, never with the API key or request body:

- `status adapter failed: timeout`
- `status adapter failed: network`
- `status adapter failed: HTTP <code>` plus `x-ratelimit-remaining`, `x-ratelimit-limit`, and `retry-after` when those headers are present
- `status adapter failed: non-JSON`
- `status adapter failed: stat:fail <type> <parameter>` when the vendor returns `stat: "fail"`

## Go-live

1. Create the eight monitors with the Main API key:

   ```bash
   UPTIMEROBOT_MAIN_KEY=... npm run uptimerobot:setup
   ```

   Add `--dry-run` to print the planned creates and updates without writing. The script never deletes monitors and never prints the key. It matches an existing monitor by URL after lowercasing the scheme and host and ignoring a trailing slash, then updates that monitor to the spec name and settings. A list response with `data` and no `nextLink` is the end of the list.

2. Set the **read-only** API key as `UPTIMEROBOT_API_KEY` in the Vercel project environment for Production only. Do not use a `NEXT_PUBLIC_` prefix, and do not paste the key into chat or the repository. Preview and Development must not receive that production key.

3. Optional: set a separate read-only key as `UPTIMEROBOT_PREVIEW_API_KEY` on Preview and Development if a preview should show live readings. Leave it unset to keep the fixture and the `Preview data` notice. Redeploy the preview. With the preview key unset, confirm `/api/status` returns `source: "fixture"` and `/status` shows `Preview data`.

Production publish is a later tagged release. This document does not change the deploy path in `docs/deploy.md`.

## What the route reads

- Current API: `GET https://api.uptimerobot.com/v3/monitors` lists monitors. Per-monitor uptime is `GET /v3/monitors/{id}/stats/uptime` for one range of up to 90 days, and average latency is `GET /v3/monitors/{id}/stats/response-time`. Those v3 stats calls are one range or one monitor at a time. The Free plan allows 10 API requests per minute.
- Daily bars, all-time uptime, the newest latency sample, and each monitor's last check time therefore come from one legacy call that still returns them in a single response: `POST https://api.uptimerobot.com/v2/getMonitors` with `timezone=1`, `response_times=1`, `response_times_start_date` / `response_times_end_date` covering the last 2 hours, `response_times_limit=600`, `all_time_uptime_ratio=1`, `logs=1`, `logs_limit=500`, and `custom_uptime_ranges` set to 90 UTC day ranges. The vendor returns windowed `response_times` oldest-first. A 2 h window is 120 samples at a 1-minute interval, well under 600. `response_times` feeds only the newest latency (`averageResponseMs`) and `lastCheckedAt`. Daily bars come from `logs`, or from `custom_uptime_ranges` when `logs` is absent. All-time uptime comes from `logs`, or from `all_time_uptime_ratio` when logs are missing or incomplete. When a monitor's returned `response_times` count is greater than or equal to the requested limit, the mapper treats the page as possibly truncated: `lastCheckedAt` and `averageResponseMs` are `null`, and the server logs a warning with the monitor name only. The request omits `response_times_average`, so the vendor default of `0` returns each raw check. The request omits `logs_start_date` and `logs_end_date`: the vendor rejects `logs_start_date=0`, and omitting the pair returns newest-first logs up to `logs_limit`. Completeness is still judged by a returned count equal to `logs_limit` and the oldest log versus `create_datetime`. A vendor `stat: "fail"` is written to the server log as `status adapter failed: stat:fail` with the error type and parameter name, never the API key. Timeout, network, HTTP, and non-JSON adapter failures are logged once with the same prefix. The page shows the `response_times` entry with the largest `datetime`. A missing or empty `response_times` list shows no latency figure. Each monitor's `lastCheckedAt` is that same max `datetime`, as a UTC ISO string, or `null` when there are no samples or the page may be truncated. The mapper treats those `datetime` values as real UTC. A 2026-12-31 live probe confirmed that with the production request (`timezone=1`, account offset `-360`). The read-only key is sent in the POST body. That v2 call sits behind a status-source adapter. The shared status cache freshness window is 60 seconds. The route checks the fields the page uses before mapping them. A payload that fails that check is treated like any other upstream failure.
- Daily bars use the log workaround in `dailyUptimeFromLogs` when the payload includes a `logs` array. See **Known vendor issues**. Log `datetime` values are real UTC, matching `response_times`. Each UTC day's observed window is `[max(dayStart, createdUtc), min(dayEnd, now)]`. Downtime is the overlap of type-1 intervals with that window. A down log with duration `0` or missing duration ends at the next log, or at `now` when it is the latest event. Paused type-99 time is excluded from observed time. Days entirely before creation, and days with zero observed seconds, stay no data. If `logs` is absent, the page falls back to `custom_uptime_ranges`. Displayed bar values and color thresholds go through `truncateUptimePercent` (one decimal, toward zero).
- The `/status` intro is two paragraphs: `Daily uptime for the last 90 days, where status is captured every 5 minutes and refreshed here every minute.` then the italic `Statuses shown below are reported as of the "last checked" time, and may be delayed up to an additional 60 seconds. For models, latency is unrelated to inference speed.`
- Each monitor card shows the state label, then all-time uptime as `<State> · Uptime: NN.N%` when a figure is available, then `Checked: <time>` from that monitor's `lastCheckedAt`. A null `lastCheckedAt` shows `Checked: —`. The time uses the browser zone after mount, with a UTC fallback. The page-wide build-time line is gone. `/api/status` still includes `checkedAt`. Unknown and no-data monitors omit the uptime part.
- Health routes are fetched for standby-capable monitors. The JSON body is parsed for any HTTP status. A string `status` of `up`, `standby`, or `down` is a valid reading, including a 503 body `{"status":"down"}` from fields-aux. A health fetch counts as failed only on a network error, a timeout, a redirect, a non-JSON body, or a missing or invalid `status`. A failed health fetch sets only that monitor to `unknown` and does not set page-wide `stale`.
- The stale banner is `true` when the vendor `getMonitors` fetch fails, or when the newest `lastCheckedAt` across monitors is older than 15 minutes. The client recomputes that 15-minute data-age check against its own clock. That window covers one 5-minute check interval, minute truncation, the 60 s shared cache, the 60 s client refresh, and headroom. A 2026-12-31 live probe found the newest sample 1.8-5.8 minutes old. When every monitor has a null `lastCheckedAt`, data age falls back to `checkedAt`. A health-route miss does not set this banner.
- All-time uptime is availability from the timezone-corrected `create_datetime` until now. Type-1 down intervals are unavailable. A down log with duration `0` or missing duration on the latest event stays open until now; otherwise it ends at `datetime + duration`, or at the next log. Standby counts as available. Paused type-99 time is removed from both the numerator and the denominator. `allTimeUptimeFromLogs` reuses the same log interval helpers as `dailyUptimeFromLogs`. An empty `logs` array is a complete history with zero downtime, so all-time uptime is computed from logs as `100.0` after paused time is excluded. The mapper falls back to the vendor `all_time_uptime_ratio` only when the `logs` field is missing or not an array, or when the returned count equals `logs_limit` and the oldest log is after `create_datetime`. That fallback stays labeled `Uptime:` and sets `allTimeUptimeSource` to `"vendor"` (`"logs"` when the log figure is used). `/api/status` includes `allTimeUptime` (`number | null`) and `allTimeUptimeSource` on each monitor.
- v2 `create_datetime` is packed in the account timezone. The adapter requests `timezone=1` and converts `true UTC = raw - timezone_minutes * 60`. The offset is accepted as a number or a numeric string. A UTC day whose end is before that creation time is no data, even when `custom_uptime_ranges` reports `100.000`. The creation day itself counts as data. Empty range gaps stay no data. If `timezone` is missing, a day is no data only when it ends before the earliest plausible creation (`raw - 14 hours`).
- The setup script checks v3 list, create, and update request and response shapes from the OpenAPI document before it acts on them. A missing `nextLink` ends the list.
- The page matches each spec monitor by the same URL normalization. A spec monitor that is absent from the upstream response shows `unknown` with 90 grey bars.
- Current standby is a row state only. History bars still follow UptimeRobot daily uptime, so a standby day that was available stays green.
- Free-plan data retention is 3 months, including response times, which covers the 90 daily bars.

## Known vendor issues

WORKAROUND(uptimerobot-ratio-bug): UptimeRobot v2 `custom_uptime_ranges` and `all_time_uptime_ratio` return `0.000` for every range, including ranges before `create_datetime`, while a monitor is currently down. Observed 2026-12-30 on fields-aux. The status mapper rebuilds each UTC day's uptime from monitor logs until the vendor patch lands. If `logs` is absent, mapping still uses `custom_uptime_ranges`.

Vendor reference: UptimeRobot support email thread "API v2 getMonitors returns 0.000 uptime for every range, including before monitor creation, while a monitor is down" (support@uptimerobot.com). Support confirmed the bug on 2026-12-30 and passed it to their developers; no ticket number was issued and there is no fix ETA.

When UptimeRobot patches the ratios, remove `dailyUptimeFromLogs`, stop requesting logs, and map daily bars from `custom_uptime_ranges` again. Keep the `create_datetime` cutoff, because support says days before a monitor existed may read 100% once it recovers.

WORKAROUND(uptimerobot-alltime-bug): UptimeRobot v2 `all_time_uptime_ratio` read `100.000` for fields-aux after an 81-minute outage on 2026-12-30, after the monitor had recovered. The correct figure is about 94.4%. The status mapper rebuilds all-time uptime from monitor logs in `allTimeUptimeFromLogs` until the vendor patch lands. An empty `logs` array counts as a complete history. Mapping falls back to the vendor ratio only when the `logs` field is missing or not an array, or when the page may not reach `create_datetime`.

Vendor reference: the same UptimeRobot support email thread as `uptimerobot-ratio-bug` (support@uptimerobot.com). Follow-up sent 2026-12-30 23:52 UTC; no ticket number was issued.

When UptimeRobot patches `all_time_uptime_ratio`, use that field directly (still through `truncateUptimePercent`) and delete `allTimeUptimeFromLogs`. The vendor-value path is already the fallback, so removing the workaround is deleting the logs branch.

Docs:

- https://uptimerobot.com/api/v3/
- https://cdn.uptimerobot.com/api/openapi.yaml
- https://uptimerobot.com/api/legacy/#getMonitors
- https://uptimerobot.com/api/legacy/
- https://help.uptimerobot.com/en/articles/11360873-what-is-uptimerobot-data-retention-and-how-does-it-work-in-different-plans
- https://uptimerobot.com/pricing/
