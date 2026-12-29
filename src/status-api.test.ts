import assert from "node:assert/strict";
import { test } from "node:test";
import { importRepo } from "./support/blog-render.mjs";

const fixture = await importRepo("src/fixtures/uptimerobot-status.fixture.ts");
const INVENTED_UPTIMEROBOT_KEY = fixture.INVENTED_UPTIMEROBOT_KEY as string;
const uptimeRobotFixture = fixture.uptimeRobotFixture;

// #104 W1/W4. /api/status caching, stale fallback, no upstream error leakage,
// and fixture fallback when the read-only key is unset.

const route = await importRepo("app/api/status/route.ts");
const status = await importRepo("lib/status/load.ts");
const schema = await importRepo("lib/status/schema.ts");

const UPSTREAM_ERROR = "UPSTREAM_SECRET_ERROR_TEXT_do_not_leak";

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

test("caches a live UptimeRobot response for 300 seconds", async () => {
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
    assert.equal(first.json.source, "uptimerobot");
    assert.equal(second.json.source, "uptimerobot");
    assert.equal(uptimeRobotFetches, 1);
    now += 299_000;
    await getStatus();
    assert.equal(uptimeRobotFetches, 1);
    now += 2_000;
    await getStatus();
    assert.equal(uptimeRobotFetches, 2);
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
    assert.equal(fresh.json.source, "uptimerobot");
    mode = "fail";
    now += 301_000;
    const stale = await getStatus();
    assert.equal(stale.status, 200);
    assert.equal(stale.json.stale, true);
    assert.equal(stale.json.source, "uptimerobot");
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
    const stale = await getStatus();
    assert.equal(stale.status, 200);
    assert.equal(stale.json.stale, true);
    assert.equal(stale.json.source, "uptimerobot");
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
  const badDay = structuredClone(base);
  badDay.monitors[0]!.custom_uptime_ranges = `${Array.from({ length: 89 }, () => "100.000").join("-")}-150.000`;
  assert.equal(schema.parseGetMonitorsResponse(badDay), null);
  const missingHistory = structuredClone(base);
  delete (missingHistory.monitors[0] as { custom_uptime_ranges?: string }).custom_uptime_ranges;
  assert.equal(schema.parseGetMonitorsResponse(missingHistory), null);
});

test("a failed standby read is stale and does not show the model as Up", async () => {
  const previous = process.env.UPTIMEROBOT_API_KEY;
  process.env.UPTIMEROBOT_API_KEY = INVENTED_UPTIMEROBOT_KEY;
  status.resetStatusCache();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("uptimerobot.com")) return jsonResponse(uptimeRobotFixture);
    if (url.includes("/status/fields-sec")) return new Response("rate limited", { status: 429 });
    return jsonResponse({ status: "up" });
  }) as typeof fetch;
  try {
    const { status: code, json } = await getStatus();
    assert.equal(code, 200);
    assert.equal(json.stale, true);
    const monitors = json.monitors as { name: string; state: string }[];
    assert.notEqual(monitors.find((monitor) => monitor.name === "fields-sec")?.state, "up");
  } finally {
    globalThis.fetch = original;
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
