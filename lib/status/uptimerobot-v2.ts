import { dailyUptimeRanges } from "./map";
import { STATUS_FETCH_TIMEOUT_MS } from "./monitors";
import { parseGetMonitorsResponse } from "./schema";
import type { StatusSource } from "./source";

if (typeof window !== "undefined") {
  throw new Error("UptimeRobot adapter is server-only");
}

const UPTIMEROBOT_GET_MONITORS = "https://api.uptimerobot.com/v2/getMonitors";

export const uptimeRobotV2Source: StatusSource = {
  async readMonitors(apiKey, now) {
    const body = new URLSearchParams({
      api_key: apiKey,
      format: "json",
      response_times: "1",
      response_times_limit: "1",
      custom_uptime_ranges: dailyUptimeRanges(now),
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
