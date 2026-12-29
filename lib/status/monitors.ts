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
export const STATUS_CACHE_MS = 300_000;
export const STATUS_FAILURE_CACHE_MS = 15_000;
export const STATUS_FETCH_TIMEOUT_MS = 8_000;
