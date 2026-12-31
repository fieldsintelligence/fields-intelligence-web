// Runtime checks for the UptimeRobot v2 getMonitors fields the status page uses.
// Example and field tables: https://uptimerobot.com/api/legacy/#getMonitors
// Status codes: 0 paused, 1 not checked yet, 2 up, 8 seems down, 9 down.
// average_response_time, custom_uptime_ranges, and all_time_uptime_ratio are
// documented as rational numbers with 3 decimals. The published JSON example
// does not include them, so both a number and a 3-decimal string are accepted.
// all_time_uptime_ratio may also arrive as an up-down-paused triple; the first
// component is the uptime ratio.
// response_times entries are { datetime: number, value: number >= 0 }.
// logs entries are { type, datetime, duration? }. Extra log fields such as
// reason are kept when present. Log datetime values are real UTC.
// Unused monitor fields, including a null sub_type, are ignored.

import { HISTORY_DAYS, STATUS_MONITORS } from "./monitors";
import { normalizeMonitorUrl } from "./monitor-url.mjs";

export const UPTIMEROBOT_MONITOR_STATUSES = [0, 1, 2, 8, 9] as const;

export type GetMonitorsResponse = {
  stat: "ok";
  timezone?: number;
  pagination?: { offset: number; limit: number; total: number };
  monitors: GetMonitorsMonitor[];
};

export type ResponseTimeSample = {
  datetime: number;
  value: number;
};

export type MonitorLog = {
  type: number;
  datetime: number;
  duration?: number;
  reason?: unknown;
};

export type GetMonitorsMonitor = {
  friendly_name: string;
  url: string;
  status: (typeof UPTIMEROBOT_MONITOR_STATUSES)[number];
  create_datetime?: number;
  average_response_time?: string | number;
  custom_uptime_ranges: string | number;
  all_time_uptime_ratio?: string | number;
  response_times?: ResponseTimeSample[];
  logs?: MonitorLog[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStatus(value: unknown): value is GetMonitorsMonitor["status"] {
  return typeof value === "number" && (UPTIMEROBOT_MONITOR_STATUSES as readonly number[]).includes(value);
}

function parseNonNegative(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function parseResponseTimes(value: unknown): ResponseTimeSample[] | null {
  if (!Array.isArray(value)) return null;
  const samples: ResponseTimeSample[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    if (typeof entry.datetime !== "number" || !Number.isFinite(entry.datetime)) return null;
    if (typeof entry.value !== "number" || !Number.isFinite(entry.value) || entry.value < 0) return null;
    samples.push({ datetime: entry.datetime, value: entry.value });
  }
  return samples;
}

function parseLogs(value: unknown): MonitorLog[] | null {
  if (!Array.isArray(value)) return null;
  const logs: MonitorLog[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (typeof entry.type !== "number" || !Number.isFinite(entry.type)) continue;
    if (typeof entry.datetime !== "number" || !Number.isFinite(entry.datetime)) continue;
    const log: MonitorLog = { type: entry.type, datetime: entry.datetime };
    if (entry.duration !== undefined) {
      if (typeof entry.duration !== "number" || !Number.isFinite(entry.duration) || entry.duration < 0) continue;
      log.duration = entry.duration;
    }
    if (entry.reason !== undefined) log.reason = entry.reason;
    logs.push(log);
  }
  return logs;
}

function parseAllTimeRatio(value: unknown): string | number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const first = value.trim().split("-")[0] ?? "";
    const parsed = Number(first);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
      return value.includes("-") ? first : value;
    }
  }
  return null;
}

function parseHistory(value: unknown): string | number | null {
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== "string" || text.length === 0) return null;
  const parts = text.split("-");
  if (parts.length < 1 || parts.length > HISTORY_DAYS) return null;
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed === "") continue;
    const uptime = Number(trimmed);
    if (!Number.isFinite(uptime) || uptime < 0 || uptime > 100) return null;
  }
  return typeof value === "number" ? value : text;
}

function parseMonitor(value: unknown): GetMonitorsMonitor | null {
  if (!isRecord(value)) return null;
  if (typeof value.friendly_name !== "string" || value.friendly_name.length === 0) return null;
  if (typeof value.url !== "string" || value.url.length === 0) return null;
  if (!isStatus(value.status)) return null;
  if (value.create_datetime !== undefined) {
    if (typeof value.create_datetime !== "number" || !Number.isFinite(value.create_datetime)) return null;
  }
  if (value.average_response_time !== undefined && parseNonNegative(value.average_response_time) === null) {
    return null;
  }
  const history = parseHistory(value.custom_uptime_ranges);
  if (history === null) return null;
  let allTimeRatio: string | number | undefined;
  if (value.all_time_uptime_ratio !== undefined) {
    const parsedRatio = parseAllTimeRatio(value.all_time_uptime_ratio);
    if (parsedRatio === null) return null;
    allTimeRatio = parsedRatio;
  }
  let responseTimes: ResponseTimeSample[] | undefined;
  if (value.response_times !== undefined) {
    const parsedTimes = parseResponseTimes(value.response_times);
    if (parsedTimes === null) return null;
    responseTimes = parsedTimes;
  }
  let logs: MonitorLog[] | undefined;
  if (value.logs !== undefined) {
    const parsedLogs = parseLogs(value.logs);
    if (parsedLogs) logs = parsedLogs;
  }
  const monitor: GetMonitorsMonitor = {
    friendly_name: value.friendly_name,
    url: value.url,
    status: value.status,
    custom_uptime_ranges: history,
  };
  if (typeof value.create_datetime === "number") monitor.create_datetime = value.create_datetime;
  if (value.average_response_time !== undefined) {
    monitor.average_response_time = value.average_response_time as string | number;
  }
  if (allTimeRatio !== undefined) monitor.all_time_uptime_ratio = allTimeRatio;
  if (responseTimes) monitor.response_times = responseTimes;
  if (logs) monitor.logs = logs;
  return monitor;
}

function parseTimezoneMinutes(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function parsePagination(value: unknown): GetMonitorsResponse["pagination"] {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.offset !== "number" ||
    typeof value.limit !== "number" ||
    typeof value.total !== "number"
  ) {
    return undefined;
  }
  return { offset: value.offset, limit: value.limit, total: value.total };
}

export function parseGetMonitorsResponse(value: unknown): GetMonitorsResponse | null {
  if (!isRecord(value) || value.stat !== "ok") return null;
  if (!Array.isArray(value.monitors)) return null;
  const wanted = new Set(STATUS_MONITORS.map((monitor) => normalizeMonitorUrl(monitor.url)));
  const monitors: GetMonitorsMonitor[] = [];
  for (const item of value.monitors) {
    if (!isRecord(item) || typeof item.url !== "string" || !wanted.has(normalizeMonitorUrl(item.url))) continue;
    const monitor = parseMonitor(item);
    if (!monitor) return null;
    monitors.push(monitor);
  }
  const parsed: GetMonitorsResponse = { stat: "ok", monitors };
  const timezone = parseTimezoneMinutes(value.timezone);
  if (timezone !== undefined) parsed.timezone = timezone;
  const pagination = parsePagination(value.pagination);
  if (pagination) parsed.pagination = pagination;
  return parsed;
}
