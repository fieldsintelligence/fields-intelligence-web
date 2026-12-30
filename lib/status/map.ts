import { HISTORY_DAYS, STATUS_MONITORS } from "./monitors";
import { normalizeMonitorUrl } from "./monitor-url.mjs";

export type MonitorState = "up" | "down" | "standby" | "unknown";

export type StatusDay = {
  date: string;
  uptime: number | null;
};

export type StatusMonitor = {
  name: string;
  state: MonitorState;
  averageResponseMs: number | null;
  days: StatusDay[];
};

export type StatusPageModel = {
  source: "live" | "fixture";
  stale: boolean;
  checkedAt: string;
  historyDays: number;
  historyLabel: string;
  monitors: StatusMonitor[];
};

export type MapOptions = {
  now: Date;
  health: Record<string, { status?: string } | undefined>;
  stale: boolean;
  source: "uptimerobot" | "fixture";
};

type RawMonitor = {
  friendly_name?: unknown;
  url?: unknown;
  status?: unknown;
  create_datetime?: unknown;
  average_response_time?: unknown;
  custom_uptime_ranges?: unknown;
  response_times?: unknown;
};

// IANA offsets run from UTC-12 to UTC+14. Used only when timezone is missing.
const MAX_AHEAD_SECONDS = 14 * 3600;

function timezoneMinutes(payload: unknown): number | null {
  const value = (payload as { timezone?: unknown })?.timezone;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

// v2 packs some epochs in the account zone. Live measurement: timezone -600
// (minutes, UTC-10) and true UTC = raw - timezone * 60.
export function utcFromUptimeRobotEpoch(raw: number, timezone: number | null): number {
  if (timezone === null) return raw - MAX_AHEAD_SECONDS;
  return raw - timezone * 60;
}

function dayEndUtc(date: string): number {
  return Date.parse(`${date}T23:59:59.000Z`) / 1000;
}

function creationCutoff(raw: unknown, timezone: number | null): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return utcFromUptimeRobotEpoch(raw, timezone);
}

function utcDate(now: Date, daysAgo: number): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

function newestResponseMs(samples: unknown): number | null {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  let newestDatetime = Number.NEGATIVE_INFINITY;
  let newestValue: number | null = null;
  for (const sample of samples) {
    if (typeof sample !== "object" || sample === null) continue;
    const datetime = (sample as { datetime?: unknown }).datetime;
    const value = (sample as { value?: unknown }).value;
    if (typeof datetime !== "number" || !Number.isFinite(datetime)) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    if (datetime >= newestDatetime) {
      newestDatetime = datetime;
      newestValue = value;
    }
  }
  return newestValue;
}

function parseDays(ranges: unknown, now: Date, createdUtc: number | null): StatusDay[] {
  const text = typeof ranges === "number" && Number.isFinite(ranges) ? String(ranges) : ranges;
  const parts =
    typeof text === "string" && text.length > 0 ? text.split("-").slice(-HISTORY_DAYS) : [];
  const count = parts.length;
  const days = parts.map((part, index) => {
    const trimmed = part.trim();
    const uptime = trimmed === "" ? null : Number(trimmed);
    const date = utcDate(now, count - 1 - index);
    const beforeCreation = createdUtc !== null && dayEndUtc(date) < createdUtc;
    return {
      date,
      uptime: beforeCreation ? null : uptime !== null && Number.isFinite(uptime) ? uptime : null,
    };
  });
  const padded: StatusDay[] = [];
  for (let daysAgo = HISTORY_DAYS - 1; daysAgo >= count; daysAgo -= 1) {
    padded.push({ date: utcDate(now, daysAgo), uptime: null });
  }
  return padded.concat(days);
}

function baseState(status: unknown): MonitorState {
  return status === 2 ? "up" : "down";
}

export function mapUptimeRobotToPage(payload: unknown, options: MapOptions): StatusPageModel {
  const monitors = Array.isArray((payload as { monitors?: unknown })?.monitors)
    ? ((payload as { monitors: RawMonitor[] }).monitors ?? [])
    : [];
  const timezone = timezoneMinutes(payload);
  const byUrl = new Map<string, RawMonitor>();
  for (const monitor of monitors) {
    if (typeof monitor.url === "string") byUrl.set(normalizeMonitorUrl(monitor.url), monitor);
  }

  const mapped = STATUS_MONITORS.map((spec) => {
    const raw = byUrl.get(normalizeMonitorUrl(spec.url));
    let state = raw ? baseState(raw.status) : "unknown";
    const health = options.health[spec.url]?.status;
    if (spec.standbyCapable && state === "up" && health === "standby") state = "standby";
    const createdUtc = raw ? creationCutoff(raw.create_datetime, timezone) : null;
    const days = raw
      ? parseDays(raw.custom_uptime_ranges, options.now, createdUtc)
      : parseDays("", options.now, null);
    return {
      name: spec.name,
      state,
      averageResponseMs: raw ? newestResponseMs(raw.response_times) : null,
      days,
    };
  });

  const historyDays = HISTORY_DAYS;
  const historyLabel = "Daily uptime for the last 90 days.";

  return {
    source: options.source === "fixture" ? "fixture" : "live",
    stale: options.stale,
    checkedAt: options.now.toISOString(),
    historyDays,
    historyLabel,
    monitors: mapped,
  };
}

export function dailyUptimeRanges(now: Date, days = HISTORY_DAYS): string {
  const endOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000 - 1;
  const ranges: string[] = [];
  for (let daysAgo = days - 1; daysAgo >= 0; daysAgo -= 1) {
    const end = endOfToday - daysAgo * 86400;
    const start = end - 86399;
    ranges.push(`${start}_${end}`);
  }
  return ranges.join("-");
}
