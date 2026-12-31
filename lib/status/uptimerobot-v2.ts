import { dailyUptimeRanges } from "./map";
import {
  RESPONSE_TIMES_LIMIT,
  RESPONSE_TIMES_WINDOW_HOURS,
  STATUS_FETCH_TIMEOUT_MS,
  STATUS_LOGS_LIMIT,
} from "./monitors";
import { parseGetMonitorsResponse } from "./schema";
import type { StatusSource } from "./source";

if (typeof window !== "undefined") {
  throw new Error("UptimeRobot adapter is server-only");
}

const UPTIMEROBOT_GET_MONITORS = "https://api.uptimerobot.com/v2/getMonitors";
const RATE_LIMIT_HEADERS = ["x-ratelimit-remaining", "x-ratelimit-limit", "retry-after"] as const;

function vendorFailure(value: unknown): { type: string; parameter: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { stat?: unknown; error?: unknown };
  if (record.stat !== "fail") return null;
  const error = record.error;
  if (typeof error !== "object" || error === null) return { type: "fail", parameter: "" };
  const detail = error as { type?: unknown; parameter_name?: unknown };
  return {
    type: typeof detail.type === "string" && detail.type.length > 0 ? detail.type : "fail",
    parameter: typeof detail.parameter_name === "string" ? detail.parameter_name : "",
  };
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error ? String(error.name) : "";
  return name === "TimeoutError" || name === "AbortError";
}

function rateLimitDetail(headers: Headers | undefined): string {
  if (!headers) return "";
  const parts: string[] = [];
  for (const name of RATE_LIMIT_HEADERS) {
    const value = headers.get(name);
    if (value) parts.push(`${name}=${value}`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function logAdapterFailure(reason: string, headers?: Headers): void {
  console.error(`status adapter failed: ${reason}${rateLimitDetail(headers)}`);
}

function unavailable(): never {
  throw new Error("uptimerobot unavailable");
}

export const uptimeRobotV2Source: StatusSource = {
  async readMonitors(apiKey, now) {
    const end = Math.floor(now.getTime() / 1000);
    // A 2 h window stays inside the 7-day API cap. At a 1-minute interval
    // that is 120 samples, well under response_times_limit 600.
    const start = end - RESPONSE_TIMES_WINDOW_HOURS * 3600;
    // Omit logs_start_date and logs_end_date. The vendor rejects
    // logs_start_date=0 as invalid, and omitting the pair returns newest-first
    // logs up to logs_limit. Completeness is still judged by count == limit
    // and the oldest log versus create_datetime.
    const body = new URLSearchParams({
      api_key: apiKey,
      format: "json",
      timezone: "1",
      response_times: "1",
      // Windowed samples are oldest-first. The mapper treats a returned count
      // at this limit as possibly truncated and hides lastCheckedAt.
      response_times_limit: String(RESPONSE_TIMES_LIMIT),
      response_times_start_date: String(start),
      response_times_end_date: String(end),
      custom_uptime_ranges: dailyUptimeRanges(now),
      all_time_uptime_ratio: "1",
      logs: "1",
      logs_limit: String(STATUS_LOGS_LIMIT),
    });
    let response: Response;
    try {
      response = await fetch(UPTIMEROBOT_GET_MONITORS, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(STATUS_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      logAdapterFailure(isTimeoutError(error) ? "timeout" : "network");
      unavailable();
    }
    if (!response.ok) {
      logAdapterFailure(`HTTP ${response.status}`, response.headers);
      unavailable();
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      logAdapterFailure("non-JSON", response.headers);
      unavailable();
    }
    const failure = vendorFailure(json);
    if (failure) {
      const detail = ["stat:fail", failure.type, failure.parameter].filter((part) => part.length > 0).join(" ");
      logAdapterFailure(detail, response.headers);
      unavailable();
    }
    const payload = parseGetMonitorsResponse(json);
    if (!payload) {
      logAdapterFailure("non-JSON", response.headers);
      unavailable();
    }
    return payload;
  },
};
