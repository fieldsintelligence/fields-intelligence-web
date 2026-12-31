import { dailyUptimeRanges } from "./map";
import { STATUS_FETCH_TIMEOUT_MS, STATUS_LOGS_LIMIT } from "./monitors";
import { parseGetMonitorsResponse } from "./schema";
import type { StatusSource } from "./source";

if (typeof window !== "undefined") {
  throw new Error("UptimeRobot adapter is server-only");
}

const UPTIMEROBOT_GET_MONITORS = "https://api.uptimerobot.com/v2/getMonitors";

export const uptimeRobotV2Source: StatusSource = {
  async readMonitors(apiKey, now) {
    const end = Math.floor(now.getTime() / 1000);
    // A 48 h window stays inside the 7-day API cap and still covers "now"
    // if start/end inherit the account timezone (docs) by up to ±14 h.
    const start = end - 48 * 3600;
    // Daily bars and all-time uptime are rebuilt from state-change logs.
    // Start at epoch so the window can cover create_datetime; retention still
    // caps what the vendor returns. STATUS_LOGS_LIMIT is the completeness cap.
    const logsStart = 0;
    const body = new URLSearchParams({
      api_key: apiKey,
      format: "json",
      timezone: "1",
      response_times: "1",
      response_times_limit: "600",
      response_times_start_date: String(start),
      response_times_end_date: String(end),
      custom_uptime_ranges: dailyUptimeRanges(now),
      all_time_uptime_ratio: "1",
      logs: "1",
      logs_limit: String(STATUS_LOGS_LIMIT),
      logs_start_date: String(logsStart),
      logs_end_date: String(end),
    });
    const response = await fetch(UPTIMEROBOT_GET_MONITORS, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(STATUS_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error("uptimerobot unavailable");
    const payload = parseGetMonitorsResponse(await response.json());
    if (!payload) throw new Error("uptimerobot unavailable");
    return payload;
  },
};
