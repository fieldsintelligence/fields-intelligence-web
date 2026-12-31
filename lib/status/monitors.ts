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
// Data-age stale threshold. A 2026-12-31 read-only probe of the current 48 h
// response_times window found the newest raw sample about 29-33 minutes old.
// 45 minutes covers that lag, one 5-minute check interval, minute truncation,
// and the 60 s cache/refresh, so the banner stays off under normal vendor lag.
export const STATUS_DATA_STALE_MS = 45 * 60 * 1000;
export const STATUS_CACHE_MS = 60_000;
export const STATUS_FAILURE_CACHE_MS = 15_000;
export const STATUS_FETCH_TIMEOUT_MS = 8_000;
// All-time uptime needs logs back to create_datetime. 500 covers 90 days of
// daily bars and a typical creation window unless a monitor flaps far more
// than the 5-minute check interval. Hitting this cap with the oldest log
// after creation is treated as incomplete.
export const STATUS_LOGS_LIMIT = 500;
