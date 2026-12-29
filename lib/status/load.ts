import { fixturePageModel } from "./fixture";
import { mapUptimeRobotToPage, type StatusPageModel } from "./map";
import {
  STATUS_CACHE_MS,
  STATUS_FAILURE_CACHE_MS,
  STATUS_FETCH_TIMEOUT_MS,
  STATUS_MONITORS,
} from "./monitors";
import type { StatusSource } from "./source";
import { uptimeRobotV2Source } from "./uptimerobot-v2";

type CacheEntry = {
  expiresAt: number;
  payload: StatusPageModel;
};

let cache: CacheEntry | null = null;
let lastGood: StatusPageModel | null = null;
let inFlight: Promise<StatusPageModel> | null = null;
let failureUntil = 0;
const source: StatusSource = uptimeRobotV2Source;

export function resetStatusCache(): void {
  cache = null;
  lastGood = null;
  inFlight = null;
  failureUntil = 0;
}

function readOnlyKey(): string {
  return process.env.UPTIMEROBOT_API_KEY?.trim() ?? "";
}

function fixtureAllowed(): boolean {
  return process.env.VERCEL_ENV !== "production";
}

async function fetchHealth(): Promise<{
  health: Record<string, { status?: string }>;
  failedUrls: Set<string>;
}> {
  const health: Record<string, { status?: string }> = {};
  const failedUrls = new Set<string>();
  await Promise.all(
    STATUS_MONITORS.filter((monitor) => monitor.standbyCapable).map(async (monitor) => {
      try {
        const response = await fetch(monitor.url, {
          method: "GET",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(STATUS_FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
          failedUrls.add(monitor.url);
          return;
        }
        const body = (await response.json()) as { status?: unknown };
        if (typeof body.status === "string") health[monitor.url] = { status: body.status };
        else failedUrls.add(monitor.url);
      } catch {
        failedUrls.add(monitor.url);
      }
    }),
  );
  return { health, failedUrls };
}

function withoutFreshUp(
  page: StatusPageModel,
  failedUrls: Set<string>,
): StatusPageModel {
  if (failedUrls.size === 0) return page;
  return {
    ...page,
    stale: true,
    monitors: page.monitors.map((monitor) => {
      const spec = STATUS_MONITORS.find((item) => item.name === monitor.name);
      if (!spec || !failedUrls.has(spec.url) || monitor.state !== "up") return monitor;
      const previous = lastGood?.monitors.find((item) => item.name === monitor.name)?.state;
      return {
        ...monitor,
        state: previous && previous !== "up" ? previous : "standby",
      };
    }),
  };
}

async function loadFresh(): Promise<StatusPageModel> {
  const apiKey = readOnlyKey();
  const now = new Date(Date.now());
  if (!apiKey) {
    if (!fixtureAllowed()) {
      if (lastGood) {
        const stale = { ...lastGood, stale: true };
        cache = { expiresAt: Date.now() + STATUS_FAILURE_CACHE_MS, payload: stale };
        return stale;
      }
      throw new Error("status unavailable");
    }
    return fixturePageModel(now);
  }

  if (failureUntil > Date.now() && !lastGood) throw new Error("status unavailable");

  try {
    const payload = await source.readMonitors(apiKey, now);
    const { health, failedUrls } = await fetchHealth();
    const mapped = mapUptimeRobotToPage(payload, {
      now,
      health,
      stale: failedUrls.size > 0,
      source: "uptimerobot",
    });
    const page = withoutFreshUp(mapped, failedUrls);
    if (failedUrls.size === 0) {
      cache = { expiresAt: Date.now() + STATUS_CACHE_MS, payload: page };
      lastGood = page;
      failureUntil = 0;
      return page;
    }
    cache = { expiresAt: Date.now() + STATUS_FAILURE_CACHE_MS, payload: page };
    return page;
  } catch {
    if (lastGood) {
      const stale = { ...lastGood, stale: true };
      cache = { expiresAt: Date.now() + STATUS_CACHE_MS, payload: stale };
      return stale;
    }
    failureUntil = Date.now() + STATUS_FAILURE_CACHE_MS;
    throw new Error("status unavailable");
  }
}

export async function loadStatus(): Promise<StatusPageModel> {
  if (cache && cache.expiresAt > Date.now()) return cache.payload;
  if (inFlight) return inFlight;
  inFlight = loadFresh().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
