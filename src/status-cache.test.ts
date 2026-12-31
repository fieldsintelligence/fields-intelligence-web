import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { importRepo } from "./support/blog-render.mjs";

// #120. Edge cache headers, shared serve-stale read-through, page never
// calling the vendor, built-route CDN safety, and client stale recompute.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const fixture = await importRepo("src/fixtures/uptimerobot-status.fixture.ts");
const INVENTED_UPTIMEROBOT_KEY = fixture.INVENTED_UPTIMEROBOT_KEY as string;
const uptimeRobotFixture = fixture.uptimeRobotFixture;

if (process.env.VERCEL_ENV === undefined) process.env.VERCEL_ENV = "production";

const route = await importRepo("app/api/status/route.ts");
const status = await importRepo("lib/status/load.ts");

const FIXTURE_NOW_MS = Date.parse("2026-12-29T18:00:00.000Z");
const SUCCESS_CACHE = /(?:^|,\s*)public\b/i;
const S_MAXAGE_60 = /(?:s-maxage\s*=\s*60)\b/i;
const SWR_300 = /(?:stale-while-revalidate\s*=\s*300)\b/i;
const S_MAXAGE_15 = /(?:s-maxage\s*=\s*15)\b/i;
const NO_STORE = /(?:^|,\s*)no-store\b/i;

type Json = Record<string, unknown>;

function jsonResponse(body: unknown, statusCode = 200): Response {
  return new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });
}

function restoreEnv(name: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[name];
  else process.env[name] = previous;
}

function cacheControlOf(response: Response): string {
  return (
    response.headers.get("cache-control") ??
    response.headers.get("Cache-Control") ??
    response.headers.get("vercel-cdn-cache-control") ??
    response.headers.get("Vercel-CDN-Cache-Control") ??
    ""
  );
}

function cdnCacheControlOf(response: Response): string {
  return [response.headers.get("cache-control"), response.headers.get("vercel-cdn-cache-control")]
    .filter((value): value is string => Boolean(value))
    .join(", ");
}

async function getRoute(): Promise<Response> {
  return route.GET();
}

async function readJson(response: Response): Promise<Json> {
  return JSON.parse(await response.text()) as Json;
}

function liveFetch(onVendor?: () => void | Promise<void>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      await onVendor?.();
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
}

async function withLiveEnv<T>(run: () => Promise<T>): Promise<T> {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  try {
    return await run();
  } finally {
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
}

const STATUS_STORE_KEY = Symbol.for("fields.status.cache");

function coldStatusInstance(): void {
  const shared = (globalThis as typeof globalThis & {
    [STATUS_STORE_KEY]?: {
      cache: unknown;
      urCache: unknown;
      lastGood: unknown;
      inFlight: unknown;
      failureUntil: number;
    };
  })[STATUS_STORE_KEY];
  if (!shared) return;
  shared.cache = null;
  shared.urCache = null;
  shared.lastGood = null;
  shared.inFlight = null;
  shared.failureUntil = 0;
}

async function flushBackground(): Promise<void> {
  if (typeof status.flushStatusBackgroundWork === "function") {
    await status.flushStatusBackgroundWork();
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
}

test("success responses carry the CDN headers, snapshot responses get s-maxage 15, and the 503 is no-store", async () => {
  await withLiveEnv(async () => {
    const original = globalThis.fetch;
    const originalNow = Date.now;
    Date.now = () => FIXTURE_NOW_MS;
    globalThis.fetch = liveFetch();
    try {
      const success = await getRoute();
      assert.equal(success.status, 200);
      const successCache = cdnCacheControlOf(success);
      assert.match(successCache, SUCCESS_CACHE, `success Cache-Control is not public: ${successCache}`);
      assert.match(successCache, S_MAXAGE_60, `success Cache-Control is missing s-maxage=60: ${successCache}`);
      assert.match(successCache, SWR_300, `success Cache-Control is missing stale-while-revalidate=300: ${successCache}`);
      assert.equal(success.headers.get("set-cookie"), null, "success response set a cookie");

      const snapshot = await importRepo("lib/status/snapshot.ts");
      const fresh = await readJson(success);
      await snapshot.writeStatusSnapshot(fresh);
      status.resetStatusCache();
      await snapshot.writeStatusSnapshot(fresh);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (String(input).includes("uptimerobot.com")) throw new TypeError("fetch failed");
        return jsonResponse({ status: "up" });
      }) as typeof fetch;
      const stale = await getRoute();
      assert.equal(stale.status, 200);
      const staleJson = await readJson(stale);
      assert.equal(staleJson.stale, true);
      const staleCache = cdnCacheControlOf(stale);
      assert.match(staleCache, S_MAXAGE_15, `snapshot Cache-Control is missing s-maxage=15: ${staleCache}`);
      assert.equal(NO_STORE.test(staleCache), false, `snapshot response is no-store: ${staleCache}`);

      status.resetStatusCache();
      const unavailable = await getRoute();
      assert.equal(unavailable.status, 503);
      const unavailableCache = cacheControlOf(unavailable);
      assert.match(unavailableCache, NO_STORE, `503 Cache-Control is not no-store: ${unavailableCache}`);
    } finally {
      globalThis.fetch = original;
      Date.now = originalNow;
    }
  });
});

test("preview status responses are no-store", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousPreview = process.env.UPTIMEROBOT_PREVIEW_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  delete process.env.UPTIMEROBOT_API_KEY;
  delete process.env.UPTIMEROBOT_PREVIEW_API_KEY;
  process.env.VERCEL_ENV = "preview";
  status.resetStatusCache();
  try {
    const response = await getRoute();
    assert.equal(response.status, 200);
    const cache = cacheControlOf(response);
    assert.match(cache, NO_STORE, `preview Cache-Control is not no-store: ${cache}`);
  } finally {
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("UPTIMEROBOT_PREVIEW_API_KEY", previousPreview);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
});

test("a fresh shared entry produces zero vendor calls on a cold instance", async () => {
  await withLiveEnv(async () => {
    const original = globalThis.fetch;
    const originalNow = Date.now;
    let now = FIXTURE_NOW_MS;
    Date.now = () => now;
    let vendorCalls = 0;
    globalThis.fetch = liveFetch(() => {
      vendorCalls += 1;
    });
    try {
      const first = await getRoute();
      assert.equal(first.status, 200);
      assert.equal(vendorCalls, 1);
      coldStatusInstance();
      now += 30_000;
      const second = await getRoute();
      assert.equal(second.status, 200);
      assert.equal(vendorCalls, 1, "cold instance called the vendor while a fresh shared entry existed");
      const json = await readJson(second);
      assert.equal(json.source, "live");
    } finally {
      globalThis.fetch = original;
      Date.now = originalNow;
    }
  });
});

test("an expired entry is served immediately and produces exactly 1 background refresh", async () => {
  await withLiveEnv(async () => {
    const original = globalThis.fetch;
    const originalNow = Date.now;
    let now = FIXTURE_NOW_MS;
    Date.now = () => now;
    let vendorCalls = 0;
    let releaseVendor: (() => void) | undefined;
    const vendorGate = new Promise<void>((resolve) => {
      releaseVendor = resolve;
    });
    globalThis.fetch = liveFetch(async () => {
      vendorCalls += 1;
      if (vendorCalls > 1) await vendorGate;
    });
    try {
      const first = await getRoute();
      assert.equal(first.status, 200);
      assert.equal(vendorCalls, 1);
      now += 60_001;
      const started = Date.now();
      const expired = await Promise.race([
        getRoute(),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error("expired entry waited on the vendor")), 200);
        }),
      ]);
      const elapsed = Date.now() - started;
      assert.equal(expired.status, 200);
      assert.equal(elapsed < 200, true, `expired entry waited on the vendor for ${elapsed} ms`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(vendorCalls, 2, "expired entry did not start exactly one background refresh");
      const concurrent = await getRoute();
      assert.equal(concurrent.status, 200);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(vendorCalls, 2, "a second expired read started another vendor call");
      releaseVendor?.();
      await flushBackground();
      assert.equal(vendorCalls, 2);
    } finally {
      releaseVendor?.();
      globalThis.fetch = original;
      Date.now = originalNow;
    }
  });
});

test("N concurrent cold calls produce 1 vendor call (the lock)", async () => {
  await withLiveEnv(async () => {
    const original = globalThis.fetch;
    let vendorCalls = 0;
    globalThis.fetch = liveFetch(async () => {
      vendorCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    try {
      const loads = await Promise.all(
        Array.from({ length: 8 }, async (_, index) => {
          const instance = await importRepo(`lib/status/load.ts?bundle=cold-${index}`);
          return instance.loadStatus();
        }),
      );
      assert.equal(loads.every((page: { source?: string }) => page.source === "live"), true);
      assert.equal(vendorCalls, 1, `concurrent cold calls produced ${vendorCalls} vendor calls`);
    } finally {
      globalThis.fetch = original;
    }
  });
});

test("the write-then-read lock lets only one overlapping writer win", async () => {
  const shared = await importRepo("lib/status/shared-cache.ts");
  assert.equal(typeof shared.acquireStatusRefreshLock, "function", "shared cache lock is missing");
  const results = await Promise.all(
    Array.from({ length: 6 }, () => shared.acquireStatusRefreshLock() as Promise<boolean>),
  );
  const winners = results.filter(Boolean).length;
  assert.equal(winners, 1, `lock winners: ${winners}`);
  if (typeof shared.releaseStatusRefreshLock === "function") {
    await shared.releaseStatusRefreshLock();
  }
});

test("a page load never calls the vendor", async () => {
  await withLiveEnv(async () => {
    const original = globalThis.fetch;
    const originalNow = Date.now;
    Date.now = () => FIXTURE_NOW_MS;
    let vendorCalls = 0;
    globalThis.fetch = liveFetch(() => {
      vendorCalls += 1;
    });
    try {
      const primed = await getRoute();
      assert.equal(primed.status, 200);
      assert.equal(vendorCalls, 1);
      coldStatusInstance();
      const page = await importRepo("app/status/page.tsx");
      const tree = await page.default();
      const html = renderToStaticMarkup(tree);
      assert.equal(vendorCalls, 1, "a /status page load called the vendor");
      assert.equal(/uptimerobot/i.test(html), false, "status page contains UptimeRobot");
      assert.ok(html.includes("Public site") || html.includes("Service status"));
    } finally {
      globalThis.fetch = original;
      Date.now = originalNow;
    }
  });
});

test("the client fetch is cacheable and StatusBoard recomputes stale from lastCheckedAt", async () => {
  const board = readFileSync(join(ROOT, "components/StatusBoard.tsx"), "utf8");
  assert.equal(board.includes('cache: "no-store"') || board.includes("cache: 'no-store'"), false, "client fetch still bypasses the CDN cache");
  assert.ok(board.includes("/api/status"), "board does not fetch /api/status");

  const { StatusBoard } = await importRepo("components/StatusBoard.tsx");
  const { fixturePageModel } = await importRepo("lib/status/fixture.ts");
  const model = fixturePageModel();
  const oldIso = new Date(Date.now() - 16 * 60 * 1000).toISOString();
  const cached = {
    ...model,
    source: "live",
    stale: false,
    monitors: model.monitors.map((monitor: { lastCheckedAt: string | null }) => ({
      ...monitor,
      lastCheckedAt: oldIso,
    })),
  };
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: cached }));
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "https://fieldsintelligence.com/status",
    pretendToBeVisual: true,
  });
  const define = (key: string, value: unknown) => {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  define("window", dom.window);
  define("document", dom.window.document);
  define("navigator", dom.window.navigator);
  define("HTMLElement", dom.window.HTMLElement);
  define("Node", dom.window.Node);
  define("MutationObserver", dom.window.MutationObserver);
  define("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    configurable: true,
    writable: true,
    value: true,
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(cached), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const { createRoot } = require("react-dom/client");
  const { act } = React;
  const rootEl = dom.window.document.getElementById("root");
  assert.ok(rootEl, "missing test root");
  const root = createRoot(rootEl);
  try {
    await act(async () => {
      root.render(React.createElement(StatusBoard, { initial: cached }));
    });
    const text = dom.window.document.body.textContent ?? "";
    assert.ok(
      text.includes("The latest check did not complete. Some readings may be out of date."),
      `client did not recompute stale from lastCheckedAt: ${text}`,
    );
    assert.equal(html.includes("UptimeRobot"), false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
  }
});

test("vercel.json header rules do not override Cache-Control on /api/status", () => {
  const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as {
    headers?: unknown;
    routes?: Array<{ src?: string; headers?: unknown; transforms?: Array<{ target?: { key?: string } }> }>;
  };
  const routes = vercel.routes ?? [];
  for (const routeRule of routes) {
    const src = routeRule.src ?? "";
    const touchesApi = src.includes("api") || src === "/(.*)" || src.includes("api/status");
    if (!touchesApi && !src.includes("(?!")) continue;
    for (const transform of routeRule.transforms ?? []) {
      const key = transform.target?.key ?? "";
      assert.equal(/cache-control/i.test(key), false, `vercel.json transforms Cache-Control via ${src}`);
    }
  }
  const headers = JSON.stringify(vercel.headers ?? []);
  assert.equal(/cache-control/i.test(headers), false, "vercel.json headers override Cache-Control");
});

const BUILT_ROUTE = join(ROOT, ".next", "server", "app", "api", "status");
const skipWithoutBuild =
  !existsSync(BUILT_ROUTE) && process.env.CI !== "true" && "no .next build output (run `npm run build` first)";

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("no free port"));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.status > 0) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error(`server did not start: ${url}`);
}

test(
  "headers on the built /api/status route have no Set-Cookie and keep Cache-Control",
  { skip: skipWithoutBuild },
  async () => {
    assert.ok(existsSync(BUILT_ROUTE), "CI=true but the built /api/status route is missing");
    const port = await freePort();
    const child: ChildProcess = spawn("npx", ["next", "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: ROOT,
      env: { ...process.env, VERCEL_ENV: "preview", UPTIMEROBOT_API_KEY: "", UPTIMEROBOT_PREVIEW_API_KEY: "" },
      stdio: "ignore",
    });
    try {
      await waitForHttp(`http://127.0.0.1:${port}/api/status`, 30_000);
      const response = await fetch(`http://127.0.0.1:${port}/api/status`);
      assert.equal(response.status, 200, "built /api/status failed");
      assert.equal(response.headers.get("set-cookie"), null, "built /api/status set a cookie");
      const vary = response.headers.get("vary") ?? "";
      assert.equal(/cookie|authorization/i.test(vary), false, `built /api/status varies on cookies or auth: ${vary}`);
      const cache = [response.headers.get("cache-control"), response.headers.get("vercel-cdn-cache-control")]
        .filter(Boolean)
        .join(", ");
      assert.ok(cache.length > 0, "built /api/status is missing Cache-Control");
      assert.match(cache, NO_STORE, `preview built route is not no-store: ${cache}`);
      assert.equal(
        /private,\s*max-age=0,\s*must-revalidate/i.test(cache),
        false,
        `built route still sends the old private Cache-Control: ${cache}`,
      );
    } finally {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 2000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  },
);
