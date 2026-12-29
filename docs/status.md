# Status page go-live

The `/status` page and `/api/status` route ship on preview builds with invented fixture data when `UPTIMEROBOT_API_KEY` is unset. The response then includes `source: "fixture"`.

## Go-live

1. Create the eight monitors with the Main API key:

   ```bash
   UPTIMEROBOT_MAIN_KEY=... npm run uptimerobot:setup
   ```

   Add `--dry-run` to print the planned creates and updates without writing. The script never deletes monitors and never prints the key.

2. Set the **read-only** API key as `UPTIMEROBOT_API_KEY` in the Vercel project environment. Do not use a `NEXT_PUBLIC_` prefix, and do not paste the key into chat or the repository.

3. Redeploy the preview so the route can call UptimeRobot. Confirm `/api/status` returns `source: "uptimerobot"` and `/status` no longer shows the fixture banner.

Production publish is a later tagged release. This document does not change the deploy path in `docs/deploy.md`.

## What the route reads

- Current API: `GET https://api.uptimerobot.com/v3/monitors` lists monitors. Per-monitor uptime is `GET /v3/monitors/{id}/stats/uptime` for one range of up to 90 days, and average latency is `GET /v3/monitors/{id}/stats/response-time`. Those v3 stats calls are one range or one monitor at a time. The Free plan allows 10 API requests per minute.
- Daily bars and the rolling average therefore come from one legacy call that still returns both in a single response: `POST https://api.uptimerobot.com/v2/getMonitors` with `response_times=1` and `custom_uptime_ranges` set to 90 UTC day ranges. The read-only key is sent in the POST body. The route checks that JSON against the documented `getMonitors` shape before mapping it. A payload that fails that check is treated like any other upstream failure.
- The setup script checks v3 list, create, and update request and response shapes from the OpenAPI document before it acts on them.
- Free-plan data retention is 3 months, including response times, which covers the 90 daily bars.

Docs:

- https://uptimerobot.com/api/v3/
- https://cdn.uptimerobot.com/api/openapi.yaml
- https://uptimerobot.com/api/legacy/#getMonitors
- https://uptimerobot.com/api/legacy/
- https://help.uptimerobot.com/en/articles/11360873-what-is-uptimerobot-data-retention-and-how-does-it-work-in-different-plans
- https://uptimerobot.com/pricing/
