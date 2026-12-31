import { HISTORY_DAYS, RESPONSE_TIMES_LIMIT, STATUS_DATA_STALE_MS, STATUS_LOGS_LIMIT, STATUS_MONITORS } from "./monitors";
import { normalizeMonitorUrl } from "./monitor-url.mjs";
import { truncateUptimePercent } from "./uptime";

export { truncateUptimePercent };

export type MonitorState = "up" | "down" | "standby" | "unknown";

export type StatusDay = {
  date: string;
  uptime: number | null;
};

export type AllTimeUptimeSource = "logs" | "vendor";

export type StatusMonitor = {
  name: string;
  state: MonitorState;
  averageResponseMs: number | null;
  lastCheckedAt: string | null;
  allTimeUptime: number | null;
  allTimeUptimeSource: AllTimeUptimeSource | null;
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
  logsLimit?: number;
};

type RawMonitor = {
  friendly_name?: unknown;
  url?: unknown;
  status?: unknown;
  create_datetime?: unknown;
  average_response_time?: unknown;
  custom_uptime_ranges?: unknown;
  all_time_uptime_ratio?: unknown;
  response_times?: unknown;
  logs?: unknown;
};

type TimeInterval = { start: number; end: number };

type ParsedLog = {
  type: number;
  datetime: number;
  duration: number | null;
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

function newestResponseSample(samples: unknown): { datetime: number; value: number } | null {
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
  if (newestValue === null || !Number.isFinite(newestDatetime)) return null;
  return { datetime: newestDatetime, value: newestValue };
}

function newestResponseMs(samples: unknown): number | null {
  return newestResponseSample(samples)?.value ?? null;
}

// Oldest-first windowed samples drop the newest checks when the vendor hits
// the requested limit. A full page is treated as truncated.
function responseTimesTruncated(samples: unknown): boolean {
  return Array.isArray(samples) && samples.length >= RESPONSE_TIMES_LIMIT;
}

function warnTruncatedResponseTimes(monitorName: string): void {
  console.warn("status response_times reached the request limit", monitorName);
}

// Live 2026-12-31 probe: windowed response_times datetime values match real UTC
// with no timezone shift, even though the account timezone is -360.
function lastCheckedAtFromSamples(samples: unknown): string | null {
  const newest = newestResponseSample(samples);
  if (!newest) return null;
  return new Date(newest.datetime * 1000).toISOString();
}

function dataAgeIsStale(
  monitors: { lastCheckedAt: string | null }[],
  checkedAt: string,
  now: Date,
): boolean {
  let newestMs: number | null = null;
  for (const monitor of monitors) {
    if (!monitor.lastCheckedAt) continue;
    const parsed = Date.parse(monitor.lastCheckedAt);
    if (!Number.isFinite(parsed)) continue;
    if (newestMs === null || parsed > newestMs) newestMs = parsed;
  }
  const ageSource = newestMs ?? Date.parse(checkedAt);
  if (!Number.isFinite(ageSource)) return false;
  return now.getTime() - ageSource > STATUS_DATA_STALE_MS;
}

function parseLogs(value: unknown): ParsedLog[] | null {
  if (!Array.isArray(value)) return null;
  const logs: ParsedLog[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const type = (entry as { type?: unknown }).type;
    const datetime = (entry as { datetime?: unknown }).datetime;
    const duration = (entry as { duration?: unknown }).duration;
    if (typeof type !== "number" || !Number.isFinite(type)) continue;
    if (typeof datetime !== "number" || !Number.isFinite(datetime)) continue;
    logs.push({
      type,
      datetime,
      duration: typeof duration === "number" && Number.isFinite(duration) ? duration : null,
    });
  }
  logs.sort((left, right) => left.datetime - right.datetime);
  return logs;
}

function intervalEnd(log: ParsedLog, nextDatetime: number | null, nowSeconds: number): number {
  if (log.duration !== null && log.duration > 0) return log.datetime + log.duration;
  // duration 0 or missing: close at the next event, or treat the latest event as ongoing.
  if (nextDatetime !== null) return nextDatetime;
  return nowSeconds;
}

function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const sorted = intervals
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start - right.start);
  const merged: TimeInterval[] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) merged.push({ start: interval.start, end: interval.end });
    else last.end = Math.max(last.end, interval.end);
  }
  return merged;
}

function overlapSeconds(start: number, end: number, windowStart: number, windowEnd: number): number {
  const overlapStart = Math.max(start, windowStart);
  const overlapEnd = Math.min(end, windowEnd);
  return overlapEnd > overlapStart ? overlapEnd - overlapStart : 0;
}

function intervalsOverlapSeconds(intervals: TimeInterval[], windowStart: number, windowEnd: number): number {
  let total = 0;
  for (const interval of intervals) {
    total += overlapSeconds(interval.start, interval.end, windowStart, windowEnd);
  }
  return total;
}

function clipIntervals(intervals: TimeInterval[], windowStart: number, windowEnd: number): TimeInterval[] {
  const clipped: TimeInterval[] = [];
  for (const interval of intervals) {
    const start = Math.max(interval.start, windowStart);
    const end = Math.min(interval.end, windowEnd);
    if (end > start) clipped.push({ start, end });
  }
  return clipped;
}

function subtractIntervals(base: TimeInterval[], cut: TimeInterval[]): TimeInterval[] {
  let remaining = base;
  for (const slice of cut) {
    const next: TimeInterval[] = [];
    for (const interval of remaining) {
      if (slice.end <= interval.start || slice.start >= interval.end) {
        next.push(interval);
        continue;
      }
      if (slice.start > interval.start) next.push({ start: interval.start, end: slice.start });
      if (slice.end < interval.end) next.push({ start: slice.end, end: interval.end });
    }
    remaining = next;
  }
  return remaining;
}

function logIntervals(logs: ParsedLog[], type: number, nowSeconds: number): TimeInterval[] {
  const intervals: TimeInterval[] = [];
  for (let index = 0; index < logs.length; index += 1) {
    const log = logs[index];
    if (!log || log.type !== type) continue;
    const next = logs[index + 1]?.datetime ?? null;
    intervals.push({ start: log.datetime, end: intervalEnd(log, next, nowSeconds) });
  }
  return mergeIntervals(intervals);
}

function roundUptime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

// Log datetime values are real UTC, the same as response_times. They are not
// packed in the account timezone the way create_datetime is.
// Returns null when logs are absent so the caller can fall back to ratios.
export function dailyUptimeFromLogs(
  logs: unknown,
  now: Date,
  createdUtc: number | null,
): StatusDay[] | null {
  const parsed = parseLogs(logs);
  if (!parsed) return null;
  const nowSeconds = now.getTime() / 1000;
  const down = logIntervals(parsed, 1, nowSeconds);
  const paused = logIntervals(parsed, 99, nowSeconds);
  const days: StatusDay[] = [];
  for (let daysAgo = HISTORY_DAYS - 1; daysAgo >= 0; daysAgo -= 1) {
    const date = utcDate(now, daysAgo);
    const dayStart = Date.parse(`${date}T00:00:00.000Z`) / 1000;
    const dayEnd = dayStart + 86400;
    if (createdUtc !== null && dayEndUtc(date) < createdUtc) {
      days.push({ date, uptime: null });
      continue;
    }
    const observedStart = createdUtc !== null ? Math.max(dayStart, createdUtc) : dayStart;
    const observedEnd = Math.min(dayEnd, nowSeconds);
    if (observedEnd <= observedStart) {
      days.push({ date, uptime: null });
      continue;
    }
    const pausedSeconds = intervalsOverlapSeconds(paused, observedStart, observedEnd);
    const observed = observedEnd - observedStart - pausedSeconds;
    if (observed <= 0) {
      days.push({ date, uptime: null });
      continue;
    }
    const downInWindow = clipIntervals(down, observedStart, observedEnd);
    const pausedInWindow = clipIntervals(paused, observedStart, observedEnd);
    const downSeconds = intervalsOverlapSeconds(
      subtractIntervals(downInWindow, pausedInWindow),
      observedStart,
      observedEnd,
    );
    const uptime = roundUptime(100 * (1 - Math.min(downSeconds, observed) / observed));
    days.push({ date, uptime: Math.min(100, Math.max(0, uptime)) });
  }
  return days;
}

function parseVendorAllTimeRatio(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100) {
    return truncateUptimePercent(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const first = value.trim().split("-")[0] ?? "";
    const parsed = Number(first);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) return truncateUptimePercent(parsed);
  }
  return null;
}

function logsCoverCreation(logs: unknown, createdUtc: number | null, logsLimit: number): boolean {
  const parsed = parseLogs(logs);
  if (!parsed || createdUtc === null) return false;
  // An empty logs array is a complete history with zero downtime. The vendor
  // returns that shape for monitors that have never logged an event.
  if (parsed.length === 0) return true;
  const oldest = parsed[0]?.datetime;
  if (typeof oldest !== "number") return false;
  // A full page of newest logs whose oldest event is after creation may have
  // dropped earlier downtime, so the all-time figure would be partial.
  if (parsed.length >= logsLimit && oldest > createdUtc) return false;
  return true;
}

// Availability from create_datetime until now. Type-1 down intervals are
// unavailable. Standby is not a down log, so it counts as available. Type-99
// paused intervals are removed from both the numerator and the denominator.
// Reuses the same log interval helpers as dailyUptimeFromLogs.
export function allTimeUptimeFromLogs(
  logs: unknown,
  now: Date,
  createdUtc: number | null,
): number | null {
  const parsed = parseLogs(logs);
  if (!parsed || createdUtc === null) return null;
  const nowSeconds = now.getTime() / 1000;
  if (nowSeconds <= createdUtc) return null;
  const down = logIntervals(parsed, 1, nowSeconds);
  const paused = logIntervals(parsed, 99, nowSeconds);
  const pausedSeconds = intervalsOverlapSeconds(paused, createdUtc, nowSeconds);
  const observed = nowSeconds - createdUtc - pausedSeconds;
  if (observed <= 0) return null;
  const downInWindow = clipIntervals(down, createdUtc, nowSeconds);
  const pausedInWindow = clipIntervals(paused, createdUtc, nowSeconds);
  const downSeconds = intervalsOverlapSeconds(
    subtractIntervals(downInWindow, pausedInWindow),
    createdUtc,
    nowSeconds,
  );
  const raw = 100 * (1 - Math.min(downSeconds, observed) / observed);
  return truncateUptimePercent(Math.min(100, Math.max(0, raw)));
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
    if (spec.standbyCapable && health === "down") state = "down";
    else if (spec.standbyCapable && state === "up" && health === "standby") state = "standby";
    const createdUtc = raw ? creationCutoff(raw.create_datetime, timezone) : null;
    // WORKAROUND(uptimerobot-ratio-bug): v2 custom_uptime_ranges and
    // all_time_uptime_ratio return 0.000 for every range, including ranges
    // before create_datetime, while a monitor is currently down. Observed
    // 2026-12-30 on fields-aux. Vendor reference: UptimeRobot support email
    // thread "API v2 getMonitors returns 0.000 uptime for every range, including
    // before monitor creation, while a monitor is down"
    // (support@uptimerobot.com). Support confirmed the bug on 2026-12-30 and
    // passed it to their developers; no ticket number was issued and there is no
    // fix ETA.
    // When the vendor patches this, remove dailyUptimeFromLogs and the logs
    // request, and map daily bars from custom_uptime_ranges again. Keep the
    // create_datetime cutoff: support says pre-creation days may read 100.
    const fromLogs = raw ? dailyUptimeFromLogs(raw.logs, options.now, createdUtc) : null;
    const days = raw
      ? (fromLogs ?? parseDays(raw.custom_uptime_ranges, options.now, createdUtc))
      : parseDays("", options.now, null);
    const vendorAllTime = raw ? parseVendorAllTimeRatio(raw.all_time_uptime_ratio) : null;
    let allTimeUptime = vendorAllTime;
    let allTimeUptimeSource: AllTimeUptimeSource | null = vendorAllTime === null ? null : "vendor";
    const logsLimit = options.logsLimit ?? STATUS_LOGS_LIMIT;
    if (raw && logsCoverCreation(raw.logs, createdUtc, logsLimit)) {
      // WORKAROUND(uptimerobot-alltime-bug): v2 all_time_uptime_ratio read
      // 100.000 for fields-aux after an 81-minute outage on 2026-12-30, after
      // the monitor had recovered. Same UptimeRobot support email thread as
      // uptimerobot-ratio-bug; follow-up sent 2026-12-30 23:52 UTC; no ticket
      // number. Once fixed, use all_time_uptime_ratio directly (still through
      // truncateUptimePercent) and delete allTimeUptimeFromLogs.
      const fromLogsAllTime = allTimeUptimeFromLogs(raw.logs, options.now, createdUtc);
      if (fromLogsAllTime !== null) {
        allTimeUptime = fromLogsAllTime;
        allTimeUptimeSource = "logs";
      }
    }
    if (!raw || state === "unknown") {
      allTimeUptime = null;
      allTimeUptimeSource = null;
    }
    const truncated = raw ? responseTimesTruncated(raw.response_times) : false;
    if (truncated) warnTruncatedResponseTimes(spec.name);
    return {
      name: spec.name,
      state,
      // Same truncation guard as lastCheckedAt: a full oldest-first page
      // would otherwise report latency from a sample that is not the newest.
      averageResponseMs: raw && !truncated ? newestResponseMs(raw.response_times) : null,
      lastCheckedAt: raw && !truncated ? lastCheckedAtFromSamples(raw.response_times) : null,
      allTimeUptime,
      allTimeUptimeSource,
      days,
    };
  });

  const historyDays = HISTORY_DAYS;
  const historyLabel = "Daily uptime for the last 90 days.";
  const checkedAt = options.now.toISOString();

  return {
    source: options.source === "fixture" ? "fixture" : "live",
    stale: options.stale || dataAgeIsStale(mapped, checkedAt, options.now),
    checkedAt,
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
