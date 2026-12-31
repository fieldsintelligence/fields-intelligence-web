import { fixturePageModel } from "./fixture";
import { mapUptimeRobotToPage, type StatusPageModel } from "./map";
import {
  STATUS_CACHE_MS,
  STATUS_FAILURE_CACHE_MS,
  STATUS_FETCH_TIMEOUT_MS,
  STATUS_MONITORS,
} from "./monitors";
import {
  acquireStatusRefreshLock,
  readSharedStatus,
  releaseStatusRefreshLock,
  resetSharedStatusCache,
  sharedEntryIsFresh,
  writeSharedStatus,
} from "./shared-cache";
import type { StatusSource } from "./source";
import { withCurrentDataAge } from "./stale";
import { readStatusSnapshot, resetStatusSnapshot, writeStatusSnapshot } from "./snapshot";
import { uptimeRobotV2Source } from "./uptimerobot-v2";

type CacheEntry = {
  expiresAt: number;
  payload: StatusPageModel;
};

type SharedStatus = {
  cache: CacheEntry | null;
  urCache: { expiresAt: number; payload: unknown } | null;
  lastGood: StatusPageModel | null;
  inFlight: Promise<StatusPageModel> | null;
  failureUntil: number;
  background: Promise<void> | null;
};

const STORE_KEY = Symbol.for("fields.status.cache");

function store(): SharedStatus {
  const globalStore = globalThis as typeof globalThis & { [STORE_KEY]?: SharedStatus };
  if (!globalStore[STORE_KEY]) {
    globalStore[STORE_KEY] = {
      cache: null,
      urCache: null,
      lastGood: null,
      inFlight: null,
      failureUntil: 0,
      background: null,
    };
  }
  return globalStore[STORE_KEY];
}

const source: StatusSource = uptimeRobotV2Source;

export function resetStatusCache(): void {
  const shared = store();
  shared.cache = null;
  shared.urCache = null;
  shared.lastGood = null;
  shared.inFlight = null;
  shared.failureUntil = 0;
  shared.background = null;
  resetStatusSnapshot();
  resetSharedStatusCache();
}

export async function flushStatusBackgroundWork(): Promise<void> {
  const pending = store().background;
  if (pending) await pending;
}

function statusApiKey(): string {
  if (process.env.VERCEL_ENV === "production") {
    return process.env.UPTIMEROBOT_API_KEY?.trim() ?? "";
  }
  return process.env.UPTIMEROBOT_PREVIEW_API_KEY?.trim() ?? "";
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
        // Health routes may answer non-2xx with a JSON status body. fields-aux
        // returns 503 {"status":"down"} while it is down; that is a reading,
        // not a failed fetch.
        const body = (await response.json()) as { status?: unknown };
        if (body.status === "up" || body.status === "standby" || body.status === "down") {
          health[monitor.url] = { status: body.status };
        } else failedUrls.add(monitor.url);
      } catch {
        failedUrls.add(monitor.url);
      }
    }),
  );
  return { health, failedUrls };
}

function withUnknownHealth(page: StatusPageModel, failedUrls: Set<string>): StatusPageModel {
  if (failedUrls.size === 0) return page;
  return {
    ...page,
    monitors: page.monitors.map((monitor) => {
      const spec = STATUS_MONITORS.find((item) => item.name === monitor.name);
      if (!spec || !failedUrls.has(spec.url) || monitor.state !== "up") return monitor;
      return { ...monitor, state: "unknown", allTimeUptime: null, allTimeUptimeSource: null };
    }),
  };
}

async function pageFromUptimeRobot(payload: unknown, now: Date): Promise<StatusPageModel> {
  const { health, failedUrls } = await fetchHealth();
  const mapped = mapUptimeRobotToPage(payload, {
    now,
    health,
    // Page-wide stale is vendor fetch failure or data age, not a health miss.
    stale: false,
    source: "uptimerobot",
  });
  return withUnknownHealth(mapped, failedUrls);
}

function serveStale(shared: SharedStatus, page: StatusPageModel, ttlMs: number): StatusPageModel {
  const stale = { ...page, stale: true };
  shared.lastGood = stale;
  shared.cache = { expiresAt: Date.now() + ttlMs, payload: stale };
  return stale;
}

async function staleOrUnavailable(shared: SharedStatus, ttlMs: number): Promise<StatusPageModel> {
  if (shared.lastGood) return serveStale(shared, shared.lastGood, ttlMs);
  const snapshot = await readStatusSnapshot();
  if (snapshot) {
    const stale = serveStale(shared, snapshot, ttlMs);
    await writeSharedStatus(stale);
    return stale;
  }
  shared.failureUntil = Date.now() + STATUS_FAILURE_CACHE_MS;
  throw new Error("status unavailable");
}

function remember(shared: SharedStatus, page: StatusPageModel, ttlMs: number): void {
  shared.cache = { expiresAt: Date.now() + ttlMs, payload: page };
  if (!page.stale) shared.lastGood = page;
}

async function refreshFromVendor(): Promise<StatusPageModel> {
  const shared = store();
  const apiKey = statusApiKey();
  const now = new Date(Date.now());
  if (!apiKey) {
    if (!fixtureAllowed()) {
      if (shared.lastGood) return serveStale(shared, shared.lastGood, STATUS_FAILURE_CACHE_MS);
      const snapshot = await readStatusSnapshot();
      if (snapshot) return serveStale(shared, snapshot, STATUS_FAILURE_CACHE_MS);
      throw new Error("status unavailable");
    }
    return fixturePageModel(now);
  }

  if (shared.failureUntil > Date.now() && !shared.lastGood) {
    return staleOrUnavailable(shared, STATUS_CACHE_MS);
  }

  try {
    console.info("status vendor call");
    const payload = await source.readMonitors(apiKey, now);
    shared.urCache = { expiresAt: Date.now() + STATUS_CACHE_MS, payload };
    shared.failureUntil = 0;
    const page = await pageFromUptimeRobot(payload, now);
    remember(shared, page, STATUS_CACHE_MS);
    if (page.stale && !shared.lastGood) shared.lastGood = page;
    // Health misses no longer make a read stale. Save only a non-stale live
    // read, keeping that read's original flags. Vendor fetch failures never
    // reach this write, and data-age stale reads are not saved.
    if (!page.stale) await writeStatusSnapshot(page);
    await writeSharedStatus(page);
    return page;
  } catch {
    return staleOrUnavailable(shared, STATUS_CACHE_MS);
  }
}

async function waitForSharedOrRefresh(): Promise<StatusPageModel> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const shared = await readSharedStatus();
    if (shared) return withCurrentDataAge(shared.page);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const locked = await acquireStatusRefreshLock();
  if (!locked) {
    const snapshot = await readStatusSnapshot();
    if (snapshot) return serveStale(store(), snapshot, STATUS_CACHE_MS);
    throw new Error("status unavailable");
  }
  try {
    return await refreshFromVendor();
  } finally {
    await releaseStatusRefreshLock();
  }
}

function scheduleBackgroundRefresh(): void {
  const shared = store();
  if (shared.background) return;
  const work = (async () => {
    console.info("status background refresh");
    const locked = await acquireStatusRefreshLock();
    if (!locked) return;
    try {
      await refreshFromVendor();
    } catch {
      // Keep serving the existing shared entry when a refresh fails.
    } finally {
      await releaseStatusRefreshLock();
    }
  })().finally(() => {
    store().background = null;
  });
  shared.background = work;
  void import("@vercel/functions")
    .then(({ waitUntil }) => {
      waitUntil(work);
    })
    .catch(() => undefined);
}

async function loadFromSharedOrVendor(): Promise<StatusPageModel> {
  const apiKey = statusApiKey();
  const now = new Date(Date.now());
  if (!apiKey) {
    if (!fixtureAllowed()) {
      const shared = store();
      if (shared.lastGood) return serveStale(shared, shared.lastGood, STATUS_FAILURE_CACHE_MS);
      const snapshot = await readStatusSnapshot();
      if (snapshot) return serveStale(shared, snapshot, STATUS_FAILURE_CACHE_MS);
      throw new Error("status unavailable");
    }
    return fixturePageModel(now);
  }

  const entry = await readSharedStatus();
  if (entry) {
    const page = withCurrentDataAge(entry.page);
    remember(store(), page, STATUS_CACHE_MS);
    if (sharedEntryIsFresh(entry)) return page;
    scheduleBackgroundRefresh();
    return page;
  }

  const shared = store();
  if (shared.inFlight) return shared.inFlight;
  shared.inFlight = (async () => {
    const locked = await acquireStatusRefreshLock();
    if (!locked) return waitForSharedOrRefresh();
    try {
      const raced = await readSharedStatus();
      if (raced) {
        const page = withCurrentDataAge(raced.page);
        if (sharedEntryIsFresh(raced)) return page;
        scheduleBackgroundRefresh();
        return page;
      }
      return await refreshFromVendor();
    } finally {
      await releaseStatusRefreshLock();
    }
  })().finally(() => {
    store().inFlight = null;
  });
  return shared.inFlight;
}

export async function loadStatus(): Promise<StatusPageModel> {
  return loadFromSharedOrVendor();
}

export async function loadStatusFromSharedCache(): Promise<StatusPageModel | null> {
  const apiKey = statusApiKey();
  const now = new Date(Date.now());
  const entry = await readSharedStatus();
  if (entry) return withCurrentDataAge(entry.page);
  if (!apiKey && fixtureAllowed()) return fixturePageModel(now);
  const snapshot = await readStatusSnapshot();
  if (snapshot) return { ...snapshot, stale: true };
  return null;
}
