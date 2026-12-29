import { fixturePageModel } from "./fixture";
import { dailyUptimeRanges, mapUptimeRobotToPage, type StatusPageModel } from "./map";
import { STATUS_CACHE_MS, STATUS_MONITORS } from "./monitors";
import { parseGetMonitorsResponse } from "./schema";

const UPTIMEROBOT_GET_MONITORS = "https://api.uptimerobot.com/v2/getMonitors";

type CacheEntry = {
  expiresAt: number;
  payload: StatusPageModel;
};

let cache: CacheEntry | null = null;
let lastGood: StatusPageModel | null = null;

export function resetStatusCache(): void {
  cache = null;
  lastGood = null;
}

function readOnlyKey(): string {
  return process.env.UPTIMEROBOT_API_KEY?.trim() ?? "";
}

async function fetchHealth(): Promise<Record<string, { status?: string }>> {
  const health: Record<string, { status?: string }> = {};
  await Promise.all(
    STATUS_MONITORS.filter((monitor) => monitor.standbyCapable).map(async (monitor) => {
      try {
        const response = await fetch(monitor.url, {
          method: "GET",
          redirect: "follow",
          cache: "no-store",
        });
        if (!response.ok) return;
        const body = (await response.json()) as { status?: unknown };
        if (typeof body.status === "string") health[monitor.url] = { status: body.status };
      } catch {
        // Standby is optional. UptimeRobot still decides up versus down.
      }
    }),
  );
  return health;
}

async function fetchUptimeRobot(apiKey: string, now: Date): Promise<unknown> {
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
  });
  if (!response.ok) throw new Error("uptimerobot unavailable");
  const payload = parseGetMonitorsResponse(await response.json());
  if (!payload) throw new Error("uptimerobot unavailable");
  return payload;
}

export async function loadStatus(): Promise<StatusPageModel> {
  const apiKey = readOnlyKey();
  const now = new Date(Date.now());
  if (!apiKey) return fixturePageModel(now);

  if (cache && cache.expiresAt > Date.now()) return cache.payload;

  try {
    const payload = await fetchUptimeRobot(apiKey, now);
    const health = await fetchHealth();
    const page = mapUptimeRobotToPage(payload, {
      now,
      health,
      stale: false,
      source: "uptimerobot",
    });
    cache = { expiresAt: Date.now() + STATUS_CACHE_MS, payload: page };
    lastGood = page;
    return page;
  } catch {
    if (lastGood) {
      const stale = { ...lastGood, stale: true };
      cache = { expiresAt: Date.now() + STATUS_CACHE_MS, payload: stale };
      return stale;
    }
    throw new Error("status unavailable");
  }
}
