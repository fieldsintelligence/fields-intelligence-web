import specs from "./monitor-specs.json" with { type: "json" };

export type MonitorSpec = {
  name: string;
  url: string;
  followRedirections: boolean;
  standbyCapable: boolean;
  successHttpResponseCodes: string[];
};

// Spec table from issue #104. Chat accepts 200 or a 307 without following it.
// Installer checks follow the GitHub redirect and require the final 200.
export const STATUS_MONITORS: readonly MonitorSpec[] = specs;

export const HISTORY_DAYS = 90;
export const CHECK_INTERVAL_SECONDS = 300;
// Windowed v2 response_times come back oldest-first. A 2 h window is 120
// samples at a 1-minute interval, well under the request limit of 600.
// response_times only feeds newest latency and lastCheckedAt.
export const RESPONSE_TIMES_WINDOW_HOURS = 2;
export const RESPONSE_TIMES_LIMIT = 600;
// Data-age stale threshold. A 2026-12-31 11:47 AM CT live probe of the
// production request found the newest sample 1.8-5.8 minutes old. 15 minutes
// covers one 5-minute check interval, minute truncation, STATUS_CACHE_MS
// (60 s), the 60 s client refresh, and headroom.
export const STATUS_DATA_STALE_MS = 15 * 60 * 1000;
export const STATUS_CACHE_MS = 60_000;
export const STATUS_FAILURE_CACHE_MS = 15_000;
export const STATUS_FETCH_TIMEOUT_MS = 8_000;
// All-time uptime needs logs back to create_datetime. 500 covers 90 days of
// daily bars and a typical creation window unless a monitor flaps far more
// than the 5-minute check interval. Hitting this cap with the oldest log
// after creation is treated as incomplete.
export const STATUS_LOGS_LIMIT = 500;
