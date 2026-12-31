import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { importRepo } from "./support/blog-render.mjs";

const require = createRequire(import.meta.url);
const { renderToStaticMarkup } = require("react-dom/server");

const fixture = await importRepo("src/fixtures/uptimerobot-status.fixture.ts");
const INVENTED_UPTIMEROBOT_KEY = fixture.INVENTED_UPTIMEROBOT_KEY as string;
const uptimeRobotFixture = fixture.uptimeRobotFixture;

// #104 W1/W4. /api/status caching, stale fallback, no upstream error leakage,
// and fixture fallback when the read-only key is unset.

const route = await importRepo("app/api/status/route.ts");
const status = await importRepo("lib/status/load.ts");
const schema = await importRepo("lib/status/schema.ts");

// Live-path tests exercise production key selection. Preview coverage sets
// VERCEL_ENV=preview in the tests that need it.
if (process.env.VERCEL_ENV === undefined) process.env.VERCEL_ENV = "production";

const UPSTREAM_ERROR = "UPSTREAM_SECRET_ERROR_TEXT_do_not_leak";

async function flushStatusBackground(): Promise<void> {
  if (typeof status.flushStatusBackgroundWork === "function") {
    await status.flushStatusBackgroundWork();
  }
}

async function clearSharedEntry(): Promise<void> {
  const shared = await importRepo("lib/status/shared-cache.ts");
  if (typeof shared.clearSharedStatusEntry === "function") {
    await shared.clearSharedStatusEntry();
  }
}

type Json = Record<string, unknown>;

async function getStatus(): Promise<{ status: number; json: Json; text: string }> {
  const response = await route.GET();
  const text = await response.text();
  return { status: response.status, json: JSON.parse(text) as Json, text };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("missing UPTIMEROBOT_API_KEY returns fixture data, not a 500", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  delete process.env.UPTIMEROBOT_API_KEY;
  process.env.VERCEL_ENV = "preview";
  status.resetStatusCache();
  let fetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetches += 1;
    throw new Error("fixture mode must not call UptimeRobot");
  }) as typeof fetch;
  try {
    const { status: code, json, text } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.source, "fixture");
    assert.equal(json.stale, false);
    assert.equal(Array.isArray(json.monitors), true);
    assert.equal((json.monitors as unknown[]).length, 8);
    assert.equal(fetches, 0);
    assert.equal(text.includes("UPTIMEROBOT_API_KEY"), false);
    assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    status.resetStatusCache();
  }
});

test("caches a live UptimeRobot response for 60 seconds", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  let uptimeRobotFetches = 0;
  const original = globalThis.fetch;
  const originalNow = Date.now;
  let now = Date.parse("2026-12-29T18:00:00.000Z");
  Date.now = () => now;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.equal(url.includes(INVENTED_UPTIMEROBOT_KEY), false, "API key must not be placed in the URL");
    if (url.includes("uptimerobot.com")) {
      uptimeRobotFetches += 1;
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const first = await getStatus();
    const second = await getStatus();
    assert.equal(first.status, 200);
    assert.equal(first.json.source, "live");
    assert.equal(second.json.source, "live");
    assert.equal(uptimeRobotFetches, 1);
    const liveMonitors = first.json.monitors as { name: string; averageResponseMs: number | null }[];
    assert.equal(liveMonitors.find((monitor) => monitor.name === "Public site")?.averageResponseMs, 42);
    now += 59_900;
    await getStatus();
    assert.equal(uptimeRobotFetches, 1, "cache hit at 59.9 s");
    now += 100;
    await getStatus();
    assert.equal(uptimeRobotFetches, 1, "cache hit at 60 s");
    now += 1;
    await getStatus();
    await flushStatusBackground();
    assert.equal(uptimeRobotFetches, 2, "background refresh after 60 s");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("serves the last good response with stale true and hides the upstream error", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  let now = Date.parse("2026-12-29T18:00:00.000Z");
  Date.now = () => now;
  let mode: "ok" | "fail" = "ok";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      if (mode === "fail") {
        return new Response(UPSTREAM_ERROR, { status: 500 });
      }
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const fresh = await getStatus();
    assert.equal(fresh.json.stale, false);
    assert.equal(fresh.json.source, "live");
    mode = "fail";
    now += 301_000;
    await clearSharedEntry();
    const stale = await getStatus();
    assert.equal(stale.status, 200);
    assert.equal(stale.json.stale, true);
    assert.equal(stale.json.source, "live");
    assert.equal(Array.isArray(stale.json.monitors), true);
    assert.equal((stale.json.monitors as unknown[]).length, 8);
    assert.equal(stale.text.includes(UPSTREAM_ERROR), false);
    assert.equal(stale.text.includes(INVENTED_UPTIMEROBOT_KEY), false);
    assert.equal(stale.text.includes("500"), false);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("the invented fixture matches the getMonitors response schema", () => {
  const parsed = schema.parseGetMonitorsResponse(uptimeRobotFixture);
  assert.ok(parsed, "fixture failed the getMonitors schema");
  assert.equal(parsed.stat, "ok");
  assert.equal(parsed.pagination.total, 8);
  assert.equal(parsed.monitors.length, 8);
  assert.equal(parsed.monitors[0]?.status, 2);
  assert.equal(parsed.monitors[2]?.status, 9);
});

test("a malformed upstream payload is rejected safely and does not leak", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  let now = Date.parse("2026-12-29T18:00:00.000Z");
  Date.now = () => now;
  let mode: "ok" | "malformed" = "malformed";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      if (mode === "malformed") {
        return jsonResponse({
          stat: "ok",
          error: UPSTREAM_ERROR,
          monitors: "not-an-array",
        });
      }
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const first = await getStatus();
    assert.equal(first.status, 503);
    assert.equal(first.json.error, "Status is temporarily unavailable.");
    assert.equal(first.text.includes(UPSTREAM_ERROR), false);
    assert.equal(first.text.includes("not-an-array"), false);
    assert.equal(first.text.includes(INVENTED_UPTIMEROBOT_KEY), false);

    mode = "ok";
    status.resetStatusCache();
    const fresh = await getStatus();
    assert.equal(fresh.status, 200);
    assert.equal(fresh.json.stale, false);

    mode = "malformed";
    now += 301_000;
    await clearSharedEntry();
    const stale = await getStatus();
    assert.equal(stale.status, 200);
    assert.equal(stale.json.stale, true);
    assert.equal(stale.json.source, "live");
    assert.equal((stale.json.monitors as unknown[]).length, 8);
    assert.equal(stale.text.includes(UPSTREAM_ERROR), false);
    assert.equal(stale.text.includes("not-an-array"), false);
    assert.equal(stale.text.includes(INVENTED_UPTIMEROBOT_KEY), false);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("concurrent status reads share one in-flight UptimeRobot call", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  let uptimeRobotFetches = 0;
  let healthFetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      uptimeRobotFetches += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return jsonResponse(uptimeRobotFixture);
    }
    healthFetches += 1;
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const results = await Promise.all(Array.from({ length: 12 }, () => getStatus()));
    assert.equal(results.every((result) => result.status === 200), true);
    assert.equal(uptimeRobotFetches, 1);
    assert.equal(healthFetches, 3);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("a cold upstream failure is cached briefly", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  let uptimeRobotFetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("uptimerobot.com")) {
      uptimeRobotFetches += 1;
      return new Response(UPSTREAM_ERROR, { status: 500 });
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const first = await getStatus();
    const second = await getStatus();
    assert.equal(first.status, 503);
    assert.equal(second.status, 503);
    assert.equal(uptimeRobotFetches, 1);
    assert.equal(first.text.includes(UPSTREAM_ERROR), false);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("production with no key does not serve fixture data", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  delete process.env.UPTIMEROBOT_API_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("production without a key must not call UptimeRobot");
  }) as typeof fetch;
  try {
    const { status: code, json, text } = await getStatus();
    assert.equal(code, 503);
    assert.equal(json.error, "Status is temporarily unavailable.");
    assert.equal(json.source, undefined);
    assert.equal(text.includes("fixture"), false);
  } finally {
    globalThis.fetch = original;
    if (previousKey === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previousKey;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    status.resetStatusCache();
  }
});

test("upstream fetches time out and do not follow redirects", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const seen: { url: string; redirect?: string; signal?: AbortSignal | null }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, redirect: init?.redirect, signal: init?.signal ?? null });
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code } = await getStatus();
    assert.equal(code, 200);
    assert.equal(seen.length > 0, true);
    for (const call of seen) {
      assert.equal(call.redirect, "error", `${call.url} followed redirects`);
      assert.ok(call.signal, `${call.url} had no timeout signal`);
    }
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("the schema ignores unused monitor fields and rejects bad latency or days", () => {
  const base = {
    stat: "ok",
    monitors: [
      {
        friendly_name: "Public site",
        url: "https://fieldsintelligence.com/",
        status: 2,
        sub_type: null,
        average_response_time: "42.500",
        custom_uptime_ranges: Array.from({ length: 90 }, () => "100.000").join("-"),
      },
    ],
  };
  assert.ok(schema.parseGetMonitorsResponse(base), "unused sub_type null rejected the response");
  const badLatency = structuredClone(base);
  badLatency.monitors[0]!.average_response_time = "-1";
  assert.equal(schema.parseGetMonitorsResponse(badLatency), null);
  const validTimes = structuredClone(base) as typeof base & {
    monitors: Array<(typeof base.monitors)[0] & { response_times?: unknown }>;
  };
  validTimes.monitors[0]!.response_times = [
    { datetime: 1767116400, value: 623 },
    { datetime: 1767115200, value: 1027 },
  ];
  const parsedTimes = schema.parseGetMonitorsResponse(validTimes);
  assert.ok(parsedTimes, "valid response_times rejected the response");
  assert.deepEqual(parsedTimes.monitors[0]?.response_times, [
    { datetime: 1767116400, value: 623 },
    { datetime: 1767115200, value: 1027 },
  ]);
  const badTimes = structuredClone(validTimes);
  badTimes.monitors[0]!.response_times = [{ datetime: 1767116400, value: -1 }];
  assert.equal(schema.parseGetMonitorsResponse(badTimes), null);
  const badDatetime = structuredClone(validTimes);
  badDatetime.monitors[0]!.response_times = [{ datetime: "1767116400", value: 623 }];
  assert.equal(schema.parseGetMonitorsResponse(badDatetime), null);
  const badDay = structuredClone(base);
  badDay.monitors[0]!.custom_uptime_ranges = `${Array.from({ length: 89 }, () => "100.000").join("-")}-150.000`;
  assert.equal(schema.parseGetMonitorsResponse(badDay), null);
  const missingHistory = structuredClone(base);
  delete (missingHistory.monitors[0] as { custom_uptime_ranges?: string }).custom_uptime_ranges;
  assert.equal(schema.parseGetMonitorsResponse(missingHistory), null);
});

test("a failed standby read does not show the model as Up", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-12-29T18:00:00.000Z");
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-sec")) return new Response("rate limited", { status: 429 });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, false);
    const monitors = json.monitors as { name: string; state: string }[];
    assert.equal(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "unknown");
    assert.notEqual(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "up");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("the status page and the status API share one UptimeRobot call across bundles", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  const page = await importRepo("app/status/page.tsx?bundle=page");
  const api = await importRepo("app/api/status/route.ts?bundle=api");
  const pageLoad = await importRepo("lib/status/load.ts?bundle=page");
  const apiLoad = await importRepo("lib/status/load.ts?bundle=api");
  pageLoad.resetStatusCache();
  apiLoad.resetStatusCache();
  let uptimeRobotFetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      uptimeRobotFetches += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    await page.default();
    const response = await api.GET();
    assert.equal(response.status, 200);
    assert.equal(uptimeRobotFetches, 1);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    pageLoad.resetStatusCache();
    apiLoad.resetStatusCache();
  }
});

test("an api failure shows Unknown, not Standby", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-12-29T18:00:00.000Z");
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-")) return new Response("rate limited", { status: 429 });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, false);
    const monitors = json.monitors as { name: string; state: string }[];
    for (const name of ["fields-core", "fields-sec", "fields-aux"]) {
      assert.equal(monitors.find((monitor) => monitor.name === name)?.state, "unknown");
    }
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("an api failure does not keep an old Down when UptimeRobot now reports up", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  let now = Date.parse("2026-12-29T18:00:00.000Z");
  Date.now = () => now;
  let secStatus = 9;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      const payload = structuredClone(uptimeRobotFixture) as {
        monitors: { friendly_name: string; status: number }[];
      };
      const sec = payload.monitors.find((monitor) => monitor.friendly_name === "fields-sec");
      if (sec) sec.status = secStatus;
      return jsonResponse(payload);
    }
    if (secStatus === 2 && url.includes("/status/fields-sec")) {
      return new Response("rate limited", { status: 429 });
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const first = await getStatus();
    const firstMonitors = first.json.monitors as { name: string; state: string }[];
    assert.equal(firstMonitors.find((monitor) => monitor.name === "fields-sec")?.state, "down");
    secStatus = 2;
    now += 301_000;
    await getStatus();
    await flushStatusBackground();
    const second = await getStatus();
    const secondMonitors = second.json.monitors as { name: string; state: string }[];
    assert.equal(second.json.stale, false);
    assert.equal(secondMonitors.find((monitor) => monitor.name === "fields-sec")?.state, "unknown");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("an api failure keeps the UptimeRobot reading cached for 60 seconds", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  let now = Date.parse("2026-12-29T18:00:00.000Z");
  Date.now = () => now;
  let uptimeRobotFetches = 0;
  let healthFetches = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      uptimeRobotFetches += 1;
      return jsonResponse(uptimeRobotFixture);
    }
    healthFetches += 1;
    if (url.includes("/status/fields-sec")) return new Response("rate limited", { status: 429 });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const first = await getStatus();
    assert.equal(first.json.stale, false);
    assert.equal(uptimeRobotFetches, 1);
    const healthAfterFirst = healthFetches;
    now += 16_000;
    const second = await getStatus();
    assert.equal(second.json.stale, false);
    assert.equal(uptimeRobotFetches, 1);
    assert.equal(healthFetches, healthAfterFirst, "a health miss must not drop the 60 s page cache");
    now += 60_000;
    await getStatus();
    await flushStatusBackground();
    assert.equal(uptimeRobotFetches, 2);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("an unrelated monitor does not reject the getMonitors response", () => {
  const parsed = schema.parseGetMonitorsResponse({
    stat: "ok",
    monitors: [
      {
        friendly_name: "Public site",
        url: "https://fieldsintelligence.com/",
        status: 2,
        average_response_time: "42.500",
        custom_uptime_ranges: Array.from({ length: 90 }, () => "100.000").join("-"),
      },
      {
        friendly_name: "Unrelated",
        url: "",
        status: null,
        custom_uptime_ranges: null,
      },
    ],
  });
  assert.ok(parsed, "unrelated monitor rejected the response");
  assert.equal(parsed.monitors.length, 1);
  assert.equal(parsed.monitors[0]?.url, "https://fieldsintelligence.com/");
});

test("the /api/status historyLabel does not contain UptimeRobot", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  delete process.env.UPTIMEROBOT_API_KEY;
  process.env.VERCEL_ENV = "preview";
  status.resetStatusCache();
  try {
    const { json, text } = await getStatus();
    assert.equal(typeof json.historyLabel, "string");
    assert.equal(/uptimerobot/i.test(String(json.historyLabel)), false, "historyLabel contains UptimeRobot");
    assert.equal(/uptimerobot/i.test(text), false, "/api/status payload contains UptimeRobot");
  } finally {
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    status.resetStatusCache();
  }
});

test("the public status payload has no monitor IDs", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  delete process.env.UPTIMEROBOT_API_KEY;
  process.env.VERCEL_ENV = "preview";
  status.resetStatusCache();
  try {
    const { text, json } = await getStatus();
    assert.equal(text.includes('"id"'), false);
    assert.equal(/\b90000\d\b/.test(text), false);
    const monitors = json.monitors as Record<string, unknown>[];
    assert.equal(monitors.every((monitor) => !("id" in monitor)), true);
  } finally {
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    if (previousEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnv;
    status.resetStatusCache();
  }
});

test("the schema keeps timezone and create_datetime for no-data mapping", () => {
  const parsed = schema.parseGetMonitorsResponse({
    stat: "ok",
    timezone: -600,
    monitors: [
      {
        friendly_name: "Public site",
        url: "https://fieldsintelligence.com/",
        status: 2,
        create_datetime: 1798515282,
        custom_uptime_ranges: Array.from({ length: 90 }, () => "100.000").join("-"),
      },
    ],
  });
  assert.ok(parsed, "payload with timezone and create_datetime was rejected");
  assert.equal(parsed.timezone, -600);
  assert.equal(parsed.monitors[0]?.create_datetime, 1798515282);
});

test("a string timezone offset still marks the day before creation as no data", async () => {
  const { mapUptimeRobotToPage } = await importRepo("lib/status/map.ts");
  // Live account reading: raw create_datetime 1798551282, timezone -600.
  // True creation is 2026-12-29 23:34:42 UTC, so 2026-12-28 must be no data.
  const parsed = schema.parseGetMonitorsResponse({
    stat: "ok",
    timezone: "-600",
    monitors: [
      {
        friendly_name: "Public site",
        url: "https://fieldsintelligence.com/",
        status: 2,
        create_datetime: 1798551282,
        custom_uptime_ranges: Array.from({ length: 90 }, () => "100.000").join("-"),
      },
    ],
  });
  assert.ok(parsed, "payload with a string timezone was rejected");
  assert.equal(parsed.timezone, -600, "string timezone -600 was dropped");
  const page = mapUptimeRobotToPage(parsed, {
    now: new Date("2026-12-30T01:06:00.000Z"),
    health: {},
    stale: false,
    source: "uptimerobot",
  }) as { monitors: { name: string; days: { date: string; uptime: number | null }[] }[] };
  const days = page.monitors.find((monitor) => monitor.name === "Public site")?.days ?? [];
  assert.equal(days.find((day) => day.date === "2026-12-28")?.uptime, null);
  assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100);
});

test("getMonitors asks for a 2 hour response_times window", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  const now = Date.parse("2026-12-30T00:55:00.000Z");
  Date.now = () => now;
  let bodyText = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      bodyText = String(init?.body ?? "");
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code } = await getStatus();
    assert.equal(code, 200);
    const params = new URLSearchParams(bodyText);
    const start = Number(params.get("response_times_start_date"));
    const end = Number(params.get("response_times_end_date"));
    assert.equal(end - start, 2 * 3600, "response_times window is not 2 hours");
    const { RESPONSE_TIMES_WINDOW_HOURS, RESPONSE_TIMES_LIMIT } = await importRepo("lib/status/monitors.ts");
    assert.equal(RESPONSE_TIMES_WINDOW_HOURS, 2);
    assert.equal(Number(params.get("response_times_limit")), RESPONSE_TIMES_LIMIT);
    assert.equal(RESPONSE_TIMES_LIMIT, 600);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("getMonitors asks for timezone and a recent response_times window", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  const now = Date.parse("2026-12-30T00:55:00.000Z");
  Date.now = () => now;
  let bodyText = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      bodyText = String(init?.body ?? "");
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code } = await getStatus();
    assert.equal(code, 200);
    const params = new URLSearchParams(bodyText);
    assert.equal(params.get("timezone"), "1", "getMonitors did not request timezone=1");
    assert.equal(params.get("response_times"), "1");
    const start = Number(params.get("response_times_start_date"));
    const end = Number(params.get("response_times_end_date"));
    assert.equal(Number.isFinite(start) && Number.isFinite(end), true, "missing response_times date window");
    assert.equal(end - start <= 7 * 86400, true, "response_times window exceeds 7 days");
    assert.equal(end >= now / 1000 - 120, true, "response_times window does not reach now");
    assert.equal(start <= now / 1000 - 3600, true, "response_times window is shorter than 1 hour");
    const limit = Number(params.get("response_times_limit"));
    const windowSeconds = end - start;
    const samplesInWindow = Math.ceil(windowSeconds / 300);
    assert.equal(Number.isFinite(limit) && limit >= samplesInWindow, true, "response_times_limit must cover every 5-minute sample in the window");
    assert.equal(limit >= 120, true, "2 h at 60 samples/hour needs at least 120, and the request uses 600");
    const { RESPONSE_TIMES_LIMIT, RESPONSE_TIMES_WINDOW_HOURS, CHECK_INTERVAL_SECONDS } = await importRepo("lib/status/monitors.ts");
    const windowSamples = (RESPONSE_TIMES_WINDOW_HOURS * 3600) / CHECK_INTERVAL_SECONDS;
    assert.equal(RESPONSE_TIMES_LIMIT >= windowSamples, true);
    assert.equal(limit, RESPONSE_TIMES_LIMIT);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("getMonitors asks for a 90-day log window large enough to rebuild daily uptime", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  let bodyText = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      bodyText = String(init?.body ?? "");
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code } = await getStatus();
    assert.equal(code, 200);
    const params = new URLSearchParams(bodyText);
    assert.equal(params.get("logs"), "1", "getMonitors did not request logs=1");
    const limit = Number(params.get("logs_limit"));
    assert.equal(Number.isFinite(limit) && limit >= 100, true, "logs_limit is missing or below 100");
    assert.equal(params.has("logs_start_date"), false, "logs_start_date must not be sent");
    assert.equal(params.has("logs_end_date"), false, "logs_end_date must not be sent");
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("the schema keeps monitor logs so daily uptime can be rebuilt", () => {
  const parsed = schema.parseGetMonitorsResponse({
    stat: "ok",
    timezone: -600,
    monitors: [
      {
        friendly_name: "fields-aux",
        url: "https://ai.fieldsintelligence.com/status/fields-aux",
        status: 9,
        create_datetime: 1798551283,
        custom_uptime_ranges: Array.from({ length: 90 }, () => "0.000").join("-"),
        logs: [
          {
            type: 1,
            datetime: 1798668187,
            duration: 0,
            reason: { code: "503", detail: "503 Service Unavailable" },
          },
        ],
      },
    ],
  });
  assert.ok(parsed, "payload with logs was rejected");
  assert.deepEqual(parsed.monitors[0]?.logs, [
    {
      type: 1,
      datetime: 1798668187,
      duration: 0,
      reason: { code: "503", detail: "503 Service Unavailable" },
    },
  ]);
});

test("live /api/status rebuilds fields-aux history from logs when ratios are all zero", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  const now = Date.parse("2026-12-30T22:10:00.000Z");
  Date.now = () => now;
  const payload = structuredClone(uptimeRobotFixture) as {
    timezone: number;
    monitors: Array<{
      friendly_name: string;
      status: number;
      create_datetime: number;
      custom_uptime_ranges: string;
      logs?: unknown;
    }>;
  };
  payload.timezone = -600;
  const aux = payload.monitors.find((monitor) => monitor.friendly_name === "fields-aux");
  assert.ok(aux, "fixture is missing fields-aux");
  aux.status = 9;
  aux.create_datetime = 1798551283;
  aux.custom_uptime_ranges = Array.from({ length: 90 }, () => "0.000").join("-");
  aux.logs = [{ type: 1, datetime: 1798668187, duration: 0 }];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(payload);
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    const monitors = json.monitors as { name: string; state: string; days: { date: string; uptime: number | null }[] }[];
    const mapped = monitors.find((monitor) => monitor.name === "fields-aux");
    assert.equal(mapped?.state, "down");
    const days = mapped?.days ?? [];
    assert.equal(days.find((day) => day.date === "2026-12-28")?.uptime, null);
    assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100);
    const today = days.find((day) => day.date === "2026-12-30")?.uptime ?? null;
    const expected = 100 * (1 - (now / 1000 - 1798668187) / (now / 1000 - Date.parse("2026-12-30T00:00:00.000Z") / 1000));
    assert.equal(typeof today, "number");
    assert.ok(Math.abs((today as number) - expected) < 0.01, `today ${today} != ${expected}`);
    assert.notEqual(today, 0);
    assert.equal((today ?? 0) >= 95, true);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("live mapping marks the unloaded GB300 model as standby", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-sec")) return jsonResponse({ status: "standby" });
    if (url.includes("/status/fields-")) return jsonResponse({ status: "up" });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { json } = await getStatus();
    const monitors = json.monitors as { name: string; state: string }[];
    assert.equal(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "standby");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-core")?.state, "up");
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("the schema keeps all_time_uptime_ratio for vendor fallback", () => {
  const parsed = schema.parseGetMonitorsResponse({
    stat: "ok",
    timezone: -600,
    monitors: [
      {
        friendly_name: "fields-aux",
        url: "https://ai.fieldsintelligence.com/status/fields-aux",
        status: 2,
        create_datetime: 1798551283,
        custom_uptime_ranges: Array.from({ length: 90 }, () => "100.000").join("-"),
        all_time_uptime_ratio: "100.000",
      },
    ],
  });
  assert.ok(parsed, "payload with all_time_uptime_ratio was rejected");
  assert.equal(parsed.monitors[0]?.all_time_uptime_ratio, "100.000");
});

test("getMonitors omits logs_start_date and logs_end_date", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  let bodyText = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      bodyText = String(init?.body ?? "");
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code } = await getStatus();
    assert.equal(code, 200);
    const params = new URLSearchParams(bodyText);
    assert.equal(params.has("logs_start_date"), false, "logs_start_date must not be sent");
    assert.equal(params.has("logs_end_date"), false, "logs_end_date must not be sent");
    assert.equal(bodyText.includes("logs_start_date=0"), false, "logs_start_date=0 is rejected by the vendor");
    assert.equal(params.get("logs"), "1");
    const limit = Number(params.get("logs_limit"));
    assert.equal(Number.isFinite(limit) && limit >= 100, true, "logs_limit is missing or below 100");
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("a vendor stat fail is logged with the error type and parameter, never the API key", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalError = console.error;
  const logged: string[] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(" "));
  };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("uptimerobot.com")) {
      return jsonResponse({
        stat: "fail",
        error: {
          type: "invalid_parameter",
          parameter_name: "logs_start_date",
          message: "logs_start_date is invalid.",
        },
      });
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, text } = await getStatus();
    assert.equal(code, 503);
    const line = logged.join("\n");
    assert.match(line, /invalid_parameter/, "vendor error type was not logged");
    assert.match(line, /logs_start_date/, "vendor parameter name was not logged");
    assert.equal(line.includes(INVENTED_UPTIMEROBOT_KEY), false, "server log contains the API key");
    assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
    assert.equal(text.includes("invalid_parameter"), false, "vendor error leaked to the client");
  } finally {
    console.error = originalError;
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("getMonitors asks for all-time ratio and a log window that can cover creation", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  let bodyText = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      bodyText = String(init?.body ?? "");
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code } = await getStatus();
    assert.equal(code, 200);
    const params = new URLSearchParams(bodyText);
    assert.equal(params.get("all_time_uptime_ratio"), "1", "getMonitors did not request all_time_uptime_ratio=1");
    const limit = Number(params.get("logs_limit"));
    assert.equal(Number.isFinite(limit) && limit >= 200, true, "logs_limit was not raised for all-time coverage");
    assert.equal(params.has("logs_start_date"), false, "logs_start_date must not be sent");
    assert.equal(params.has("logs_end_date"), false, "logs_end_date must not be sent");
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("live /api/status includes truncated all-time uptime from logs for recovered fields-aux", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  const now = Date.parse("2026-12-31T00:00:00.000Z");
  Date.now = () => now;
  const payload = structuredClone(uptimeRobotFixture) as {
    timezone: number;
    monitors: Array<{
      friendly_name: string;
      status: number;
      create_datetime: number;
      custom_uptime_ranges: string;
      all_time_uptime_ratio?: string;
      logs?: unknown;
    }>;
  };
  payload.timezone = -600;
  const aux = payload.monitors.find((monitor) => monitor.friendly_name === "fields-aux");
  assert.ok(aux, "fixture is missing fields-aux");
  aux.status = 2;
  aux.create_datetime = 1798551283;
  aux.custom_uptime_ranges = Array.from({ length: 90 }, () => "0.000").join("-");
  aux.all_time_uptime_ratio = "100.000";
  aux.logs = [
    { type: 1, datetime: 1798668187, duration: 4877 },
    { type: 2, datetime: 1798668187 + 4877, duration: 0 },
  ];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(payload);
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json, text } = await getStatus();
    assert.equal(code, 200);
    const monitors = json.monitors as {
      name: string;
      allTimeUptime: number | null;
      allTimeUptimeSource: string | null;
    }[];
    const mapped = monitors.find((monitor) => monitor.name === "fields-aux");
    assert.equal(mapped?.allTimeUptime, 94.4);
    assert.equal(mapped?.allTimeUptimeSource, "logs");
    assert.equal(/uptimerobot/i.test(text), false, "/api/status payload contains UptimeRobot");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

const FIXTURE_NOW_MS = Date.parse("2026-12-29T18:00:00.000Z");
const STALE_BANNER = "The latest check did not complete. Some readings may be out of date.";

function fieldsAuxDownFixture(): unknown {
  const payload = structuredClone(uptimeRobotFixture) as {
    monitors: Array<{ friendly_name: string; status: number }>;
  };
  const aux = payload.monitors.find((monitor) => monitor.friendly_name === "fields-aux");
  if (aux) aux.status = 9;
  return payload;
}

test("a health 503 with {\"status\":\"down\"} gives monitor state down and stale false", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => FIXTURE_NOW_MS;
  const payload = fieldsAuxDownFixture();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(payload);
    if (url.includes("/status/fields-aux")) return jsonResponse({ status: "down" }, 503);
    if (url.includes("/status/fields-sec")) return jsonResponse({ status: "standby" });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, false, "a 503 health body with status down must not mark the page stale");
    const monitors = json.monitors as { name: string; state: string }[];
    assert.equal(monitors.find((monitor) => monitor.name === "fields-aux")?.state, "down");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-core")?.state, "up");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "standby");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("a timeout on one health URL makes that monitor unknown, with stale false and the other monitors unaffected", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => FIXTURE_NOW_MS;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-sec")) {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    }
    if (url.includes("/status/fields-core")) return jsonResponse({ status: "up" });
    if (url.includes("/status/fields-aux")) return jsonResponse({ status: "up" });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, false, "a single health timeout must not mark the page stale");
    const monitors = json.monitors as { name: string; state: string }[];
    assert.equal(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "unknown");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-core")?.state, "up");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-aux")?.state, "up");
    assert.equal(monitors.find((monitor) => monitor.name === "Public site")?.state, "up");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("old samples with a fresh build show the stale banner", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  const now = FIXTURE_NOW_MS + 16 * 60 * 1000;
  Date.now = () => now;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-sec")) return jsonResponse({ status: "standby" });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, true, "samples older than 15 minutes on a fresh build must mark the page stale");
    const { StatusBoard } = await importRepo("components/StatusBoard.tsx");
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const React = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: json }));
    assert.ok(html.includes(STALE_BANNER), "fresh build with old samples did not show the stale banner");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

test("a non-JSON 5xx health response makes that monitor unknown and leaves the page not stale", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => FIXTURE_NOW_MS;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-aux")) return new Response("internal error", { status: 500 });
    if (url.includes("/status/fields-sec")) return jsonResponse({ status: "standby" });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, false, "a non-JSON 5xx health response must not mark the page stale");
    const monitors = json.monitors as { name: string; state: string }[];
    assert.equal(monitors.find((monitor) => monitor.name === "fields-aux")?.state, "unknown");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-core")?.state, "up");
    assert.equal(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "standby");
    assert.equal(monitors.find((monitor) => monitor.name === "Public site")?.state, "up");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    if (previous === undefined) delete process.env.UPTIMEROBOT_API_KEY;
    else process.env.UPTIMEROBOT_API_KEY = previous;
    status.resetStatusCache();
  }
});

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

function restoreEnv(name: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[name];
  else process.env[name] = previous;
}

async function renderStatusPage(): Promise<string> {
  const page = await importRepo("app/status/page.tsx");
  const tree = await page.default();
  return renderToStaticMarkup(tree);
}

test("a cold instance with a stored durable snapshot serves the board stale when the adapter fails", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-12-29T18:00:00.000Z");
  let mode: "ok" | "fail" = "ok";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      if (mode === "fail") throw new TypeError("fetch failed");
      return jsonResponse(uptimeRobotFixture);
    }
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const fresh = await getStatus();
    assert.equal(fresh.status, 200);
    assert.equal(fresh.json.stale, false);
    assert.equal(fresh.json.source, "live");
    coldStatusInstance();
    await clearSharedEntry();
    mode = "fail";
    const stale = await getStatus();
    assert.equal(stale.status, 200, "cold instance with a durable snapshot returned unavailable");
    assert.equal(stale.json.stale, true);
    assert.equal(stale.json.source, "live");
    assert.equal(Array.isArray(stale.json.monitors), true);
    assert.equal((stale.json.monitors as unknown[]).length, 8);
    const html = await renderStatusPage();
    assert.equal(html.includes("Status is temporarily unavailable."), false);
    assert.ok(
      html.includes("The latest check did not complete. Some readings may be out of date."),
      "cold instance with a durable snapshot did not render the stale banner",
    );
    assert.equal(/uptimerobot/i.test(html), false, "status page contains UptimeRobot");
    const snapshotText = JSON.stringify(stale.json);
    assert.equal(snapshotText.includes(INVENTED_UPTIMEROBOT_KEY), false, "snapshot contains the API key");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
});

async function adapterFailureLogs(
  respond: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): Promise<{ code: number; text: string; logged: string[] }> {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalError = console.error;
  const logged: string[] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(" "));
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("uptimerobot.com")) return respond(input, init);
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const result = await getStatus();
    return { code: result.status, text: result.text, logged };
  } finally {
    console.error = originalError;
    globalThis.fetch = original;
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
}

function assertLoggedOnce(logged: string[], reason: string): string {
  const hits = logged.filter((line) => line.includes(reason));
  assert.equal(hits.length, 1, `expected exactly one log for ${reason}, got ${JSON.stringify(logged)}`);
  const line = hits[0] ?? "";
  assert.equal(line.includes(INVENTED_UPTIMEROBOT_KEY), false, "server log contains the API key");
  assert.equal(line.includes("api_key"), false, "server log contains the request body");
  return line;
}

test("adapter timeout logs timeout exactly once and never logs the API key", async () => {
  const timeout = new Error("The operation was aborted due to timeout");
  timeout.name = "TimeoutError";
  const { code, logged, text } = await adapterFailureLogs(async () => {
    throw timeout;
  });
  assert.equal(code, 503);
  assertLoggedOnce(logged, "timeout");
  assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
});

test("adapter network error logs network exactly once and never logs the API key", async () => {
  const { code, logged, text } = await adapterFailureLogs(async () => {
    throw new TypeError("fetch failed");
  });
  assert.equal(code, 503);
  assertLoggedOnce(logged, "network");
  assert.equal(logged.join("\n").includes("timeout"), false);
  assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
});

test("adapter HTTP error logs the status code exactly once and never logs the API key", async () => {
  const { code, logged, text } = await adapterFailureLogs(async () => {
    return new Response(UPSTREAM_ERROR, { status: 500 });
  });
  assert.equal(code, 503);
  assertLoggedOnce(logged, "HTTP 500");
  assert.equal(text.includes(UPSTREAM_ERROR), false);
  assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
});

test("adapter non-JSON body logs non-JSON exactly once and never logs the API key", async () => {
  const { code, logged, text } = await adapterFailureLogs(async () => {
    return new Response("not-json", { status: 200, headers: { "content-type": "text/plain" } });
  });
  assert.equal(code, 503);
  assertLoggedOnce(logged, "non-JSON");
  assert.equal(text.includes("not-json"), false);
  assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
});

test("adapter stat:fail logs the vendor type and parameter exactly once and never logs the API key", async () => {
  const { code, logged, text } = await adapterFailureLogs(async () => {
    return jsonResponse({
      stat: "fail",
      error: {
        type: "invalid_parameter",
        parameter_name: "logs_start_date",
        message: "logs_start_date is invalid.",
      },
    });
  });
  assert.equal(code, 503);
  const line = assertLoggedOnce(logged, "stat:fail");
  assert.match(line, /invalid_parameter/);
  assert.match(line, /logs_start_date/);
  assert.equal(text.includes("invalid_parameter"), false);
  assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
});

test("adapter HTTP 429 logs the status and rate-limit headers", async () => {
  const { code, logged, text } = await adapterFailureLogs(async () => {
    return new Response("rate limited", {
      status: 429,
      headers: {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-limit": "10",
        "retry-after": "12",
      },
    });
  });
  assert.equal(code, 503);
  const line = assertLoggedOnce(logged, "HTTP 429");
  assert.match(line, /x-ratelimit-remaining[=:]?\s*0/);
  assert.match(line, /x-ratelimit-limit[=:]?\s*10/);
  assert.match(line, /retry-after[=:]?\s*12/);
  assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
});

test("a cold adapter failure with no durable snapshot is still unavailable", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("uptimerobot.com")) throw new TypeError("fetch failed");
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json, text } = await getStatus();
    assert.equal(code, 503);
    assert.equal(json.error, "Status is temporarily unavailable.");
    const html = await renderStatusPage();
    assert.ok(html.includes("Status is temporarily unavailable."));
    assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
  } finally {
    globalThis.fetch = original;
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
});

test("non-production without the preview key uses the fixture and never reads UPTIMEROBOT_API_KEY", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousPreview = process.env.UPTIMEROBOT_PREVIEW_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  delete process.env.UPTIMEROBOT_PREVIEW_API_KEY;
  process.env.VERCEL_ENV = "preview";
  status.resetStatusCache();
  const original = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => {
    fetches += 1;
    throw new Error("preview without a preview key must not call the vendor");
  }) as typeof fetch;
  try {
    const { status: code, json, text } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.source, "fixture");
    assert.equal(fetches, 0);
    const html = await renderStatusPage();
    assert.ok(html.includes("Preview data. This is invented fixture status, not a live reading."));
    assert.equal(/uptimerobot/i.test(html), false, "status page contains UptimeRobot");
    assert.equal(text.includes(INVENTED_UPTIMEROBOT_KEY), false);
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const loadSrc = readFileSync(join(process.cwd(), "lib/status/load.ts"), "utf8");
    assert.match(
      loadSrc,
      /VERCEL_ENV\s*===\s*["']production["'][\s\S]{0,200}UPTIMEROBOT_API_KEY|UPTIMEROBOT_API_KEY[\s\S]{0,200}VERCEL_ENV\s*===\s*["']production["']/,
      "load.ts reads UPTIMEROBOT_API_KEY outside production",
    );
    assert.equal(
      /process\.env\.UPTIMEROBOT_API_KEY/.test(loadSrc) && !/VERCEL_ENV\s*===\s*["']production["']/.test(loadSrc),
      false,
      "non-production still reads UPTIMEROBOT_API_KEY",
    );
  } finally {
    globalThis.fetch = original;
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("UPTIMEROBOT_PREVIEW_API_KEY", previousPreview);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
});

function snapshotKeyFromModule(snapshot: {
  statusSnapshotKey?: () => string;
  STATUS_SNAPSHOT_KEY?: string;
}): string {
  if (typeof snapshot.statusSnapshotKey === "function") return snapshot.statusSnapshotKey();
  return snapshot.STATUS_SNAPSHOT_KEY ?? "";
}

test("snapshot cache key differs per VERCEL_ENV", async () => {
  const previousEnv = process.env.VERCEL_ENV;
  const snapshot = await importRepo("lib/status/snapshot.ts");
  try {
    process.env.VERCEL_ENV = "production";
    const production = snapshotKeyFromModule(snapshot);
    process.env.VERCEL_ENV = "preview";
    const preview = snapshotKeyFromModule(snapshot);
    process.env.VERCEL_ENV = "development";
    const development = snapshotKeyFromModule(snapshot);
    delete process.env.VERCEL_ENV;
    const unset = snapshotKeyFromModule(snapshot);

    assert.equal(production, "fields.status.lastGood.v1.production");
    assert.equal(preview, "fields.status.lastGood.v1.preview");
    assert.equal(development, "fields.status.lastGood.v1.development");
    assert.match(unset, /^fields\.status\.lastGood\.v1\.(development|local)$/);
    assert.notEqual(production, preview);
    assert.notEqual(production, development);
    assert.notEqual(preview, development);
    assert.notEqual(production, unset);
  } finally {
    restoreEnv("VERCEL_ENV", previousEnv);
  }
});

test("production ignores a fixture snapshot in the cache and returns 503 when no other snapshot exists", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-12-29T18:00:00.000Z");
  const snapshot = await importRepo("lib/status/snapshot.ts");
  const fixture = await importRepo("lib/status/fixture.ts");
  const { getCache } = await import("@vercel/functions");
  const memory = (globalThis as typeof globalThis & {
    [key: symbol]: { generation: number; record: unknown };
  })[Symbol.for("fields.status.snapshot")];
  const fixturePage = fixture.fixturePageModel(new Date("2026-12-29T18:00:00.000Z"));
  const planted = {
    generation: memory?.generation ?? 0,
    savedAt: Date.now(),
    page: fixturePage,
  };
  await getCache().set(snapshotKeyFromModule(snapshot), planted, { ttl: 60, name: "planted-fixture" });
  await getCache().set("fields.status.lastGood.v1", planted, { ttl: 60, name: "planted-fixture-legacy" });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("uptimerobot.com")) throw new TypeError("fetch failed");
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const result = await getStatus();
    assert.equal(result.status, 503, "production served a fixture snapshot");
    assert.equal(result.json.error, "Status is temporarily unavailable.");
    assert.equal(result.json.source, undefined);
    const html = await renderStatusPage();
    assert.equal(html.includes("Status is temporarily unavailable."), true);
    assert.equal(/uptimerobot/i.test(html), false, "status page contains UptimeRobot");
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
});

test("stale reads do not overwrite the stored snapshot, and a saved snapshot keeps its original flags", async () => {
  const previousKey = process.env.UPTIMEROBOT_API_KEY;
  const previousEnv = process.env.VERCEL_ENV;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  process.env.VERCEL_ENV = "production";
  status.resetStatusCache();
  const original = globalThis.fetch;
  const originalNow = Date.now;
  let nowMs = Date.parse("2026-12-29T18:00:00.000Z");
  Date.now = () => nowMs;
  let vendorMode: "ok" | "fail" = "ok";
  let healthMode: "ok" | "fail" = "ok";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) {
      if (vendorMode === "fail") throw new TypeError("fetch failed");
      return jsonResponse(uptimeRobotFixture);
    }
    if (healthMode === "fail") throw new TypeError("health fetch failed");
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  const snapshot = await importRepo("lib/status/snapshot.ts");
  try {
    const fresh = await getStatus();
    assert.equal(fresh.status, 200);
    assert.equal(fresh.json.stale, false);
    const storedFresh = await snapshot.readStatusSnapshot();
    assert.equal(storedFresh?.stale, false, "saved snapshot rewrote the original stale flag");
    assert.equal(storedFresh?.source, "live");
    const storedCheckedAt = storedFresh?.checkedAt;
    const storedMonitors = JSON.stringify(storedFresh?.monitors);

    nowMs += 61_000;
    healthMode = "fail";
    await getStatus();
    await flushStatusBackground();
    const healthMiss = await getStatus();
    assert.equal(healthMiss.status, 200);
    assert.equal(healthMiss.json.stale, false, "a health fetch failure must not mark the page stale");
    const storedAfterHealthMiss = await snapshot.readStatusSnapshot();
    assert.equal(storedAfterHealthMiss?.stale, false, "saved snapshot rewrote the original stale flag");
    assert.equal(storedAfterHealthMiss?.checkedAt, healthMiss.json.checkedAt);

    nowMs += 61_000;
    vendorMode = "fail";
    await clearSharedEntry();
    const vendorFail = await getStatus();
    assert.equal(vendorFail.status, 200);
    assert.equal(vendorFail.json.stale, true);
    const storedAfterVendorFail = await snapshot.readStatusSnapshot();
    assert.equal(storedAfterVendorFail?.stale, false, "vendor fetch failure overwrote the stored snapshot");
    assert.equal(storedAfterVendorFail?.checkedAt, healthMiss.json.checkedAt);

    status.resetStatusCache();
    vendorMode = "ok";
    healthMode = "ok";
    const freshAgain = await getStatus();
    assert.equal(freshAgain.status, 200);
    assert.equal(freshAgain.json.stale, false);
    const storedAgain = await snapshot.readStatusSnapshot();
    const storedAgainCheckedAt = storedAgain?.checkedAt;
    nowMs += 16 * 60 * 1000;
    const aged = await getStatus();
    assert.equal(aged.status, 200);
    assert.equal(aged.json.stale, true, "data-age stale read was not stale");
    const storedAged = await snapshot.readStatusSnapshot();
    assert.equal(storedAged?.stale, false, "data-age stale read overwrote the stored snapshot");
    assert.equal(storedAged?.checkedAt, storedAgainCheckedAt);
    assert.equal(storedFresh?.checkedAt, storedCheckedAt);
    assert.equal(JSON.stringify(storedFresh?.monitors), storedMonitors);
  } finally {
    globalThis.fetch = original;
    Date.now = originalNow;
    restoreEnv("UPTIMEROBOT_API_KEY", previousKey);
    restoreEnv("VERCEL_ENV", previousEnv);
    status.resetStatusCache();
  }
});
