import assert from "node:assert/strict";
import { test } from "node:test";
import { importRepo } from "./support/blog-render.mjs";

// #104 setup script. Mocked UptimeRobot client. Never prints the main key.

const setup = await importRepo("scripts/uptimerobot-setup.mjs");
const schema = await importRepo("scripts/uptimerobot-schema.mjs");

const MAIN_KEY = "u900099-inventedmainkey000099";

type Monitor = {
  id: number;
  friendlyName: string;
  url: string;
  interval: number;
  type: string;
  status?: string;
  followRedirections?: boolean;
  httpMethodType?: string;
};

function desired(): Monitor[] {
  return setup.desiredMonitors() as Monitor[];
}

function matchingExisting(): Monitor[] {
  return desired().map((monitor, index) => ({ ...monitor, id: 8000 + index, status: "UP" }));
}

function capture() {
  const lines: string[] = [];
  return {
    lines,
    log: (line: string) => {
      lines.push(String(line));
    },
    error: (line: string) => {
      lines.push(String(line));
    },
  };
}

function assertNoKey(lines: string[], extra = "") {
  const dumped = `${lines.join("\n")}\n${extra}`;
  assert.equal(dumped.includes(MAIN_KEY), false, "main key leaked into output");
  assert.equal(dumped.includes("UPTIMEROBOT_MAIN_KEY="), false);
}

test("fails clearly when UPTIMEROBOT_MAIN_KEY is missing and does not print a key", async () => {
  const out = capture();
  const result = await setup.runSetup({
    env: {},
    argv: [],
    fetch: async () => {
      throw new Error("must not call the API without a key");
    },
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, false);
  assert.match(out.lines.join("\n"), /UPTIMEROBOT_MAIN_KEY/);
  assertNoKey(out.lines);
});

test("a list response with data and no nextLink is the end of the list", () => {
  const listed = schema.parseMonitorListResponse({
    data: [
      {
        id: 7001,
        friendlyName: "fieldsintelligence.com",
        url: "https://fieldsintelligence.com",
        status: "UP",
      },
    ],
  });
  assert.ok(listed, "live list shape without nextLink was rejected");
  assert.equal(listed.data.length, 1);
  assert.equal(listed.nextLink ?? null, null);
});

test("dry-run updates the existing fieldsintelligence.com monitor and does not create Public site", async () => {
  const created: unknown[] = [];
  const updated: { id: number; body: Record<string, unknown> }[] = [];
  const existing = [
    {
      id: 7001,
      friendlyName: "fieldsintelligence.com",
      url: "https://fieldsintelligence.com",
      interval: 300,
      type: "HTTP",
      status: "UP",
      followRedirections: true,
      httpMethodType: "GET",
      successHttpResponseCodes: ["2xx", "3xx"],
    },
  ];
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: ["--dry-run"],
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? "GET").toUpperCase() === "GET" && url.includes("/monitors")) {
        return Response.json({ data: existing });
      }
      return mockFetch({ existing, created, updated })(input, init);
    },
    log: out.log,
    error: out.error,
  });
  const lines = out.lines.join("\n");
  assert.equal(result.ok, true);
  assert.match(lines, /update Public site/);
  assert.equal(/create Public site/.test(lines), false);
  assert.equal(created.length, 0);
  assert.equal(updated.length, 0);
  assertNoKey(out.lines);
});

test("setup updates the live fieldsintelligence.com monitor to Public site and HTTP 200 only", async () => {
  const created: unknown[] = [];
  const updated: { id: number; body: Record<string, unknown> }[] = [];
  const existing = [
    {
      id: 7001,
      friendlyName: "fieldsintelligence.com",
      url: "https://fieldsintelligence.com",
      interval: 300,
      type: "HTTP",
      status: "UP",
      followRedirections: true,
      httpMethodType: "GET",
      successHttpResponseCodes: ["2xx", "3xx"],
    },
  ];
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? "GET").toUpperCase() === "GET" && url.includes("/monitors")) {
        return Response.json({ data: existing });
      }
      return mockFetch({ existing, created, updated })(input, init);
    },
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(
    created.some((body) => {
      const url = (body as { url?: string }).url ?? "";
      return url === "https://fieldsintelligence.com" || url === "https://fieldsintelligence.com/";
    }),
    false,
  );
  assert.equal(updated.length, 1);
  assert.equal(updated[0]?.id, 7001);
  assert.equal(updated[0]?.body.friendlyName, "Public site");
  assert.deepEqual(updated[0]?.body.successHttpResponseCodes, ["200"]);
  assertNoKey(out.lines);
});

test("setup updates the existing fieldsintelligence.com monitor instead of creating Public site", async () => {
  const created: unknown[] = [];
  const updated: { id: number; body: Record<string, unknown> }[] = [];
  const existing = [
    {
      id: 7001,
      friendlyName: "fieldsintelligence.com",
      url: "https://fieldsintelligence.com/",
      interval: 300,
      type: "HTTP",
      status: "UP",
      followRedirections: true,
      httpMethodType: "GET",
    },
  ];
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: mockFetch({ existing, created, updated }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(
    created.some((body) => (body as { url?: string }).url === "https://fieldsintelligence.com/"),
    false,
  );
  assert.equal(updated.length, 1);
  assert.equal(updated[0]?.id, 7001);
  assert.equal(updated[0]?.body.friendlyName, "Public site");
  assert.equal(updated[0]?.body.url, "https://fieldsintelligence.com/");
  assertNoKey(out.lines);
});

test("creates only the missing monitors", async () => {
  const created: unknown[] = [];
  const existing = matchingExisting().slice(0, 6);
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: mockFetch({ existing, created, updated: [] }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(created.length, 2);
  assertNoKey(out.lines);
});

test("no-ops when all eight monitors already match", async () => {
  const created: unknown[] = [];
  const updated: { id: number; body: Record<string, unknown> }[] = [];
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: mockFetch({ existing: matchingExisting(), created, updated }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(created.length, 0);
  assert.equal(updated.length, 0);
  assertNoKey(out.lines);
});

test("updates a monitor that drifted and never deletes", async () => {
  const existing = matchingExisting();
  existing[0] = { ...existing[0]!, interval: 60, url: "https://fieldsintelligence.com/" };
  const created: unknown[] = [];
  const updated: { id: number; body: Record<string, unknown> }[] = [];
  const deleted: string[] = [];
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: mockFetch({ existing, created, updated, deleted }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(created.length, 0);
  assert.equal(updated.length, 1);
  assert.equal(updated[0]?.body.interval, 300);
  assert.deepEqual(deleted, []);
  assertNoKey(out.lines);
});

test("dry-run prints planned actions and does not write", async () => {
  const created: unknown[] = [];
  const updated: { id: number; body: Record<string, unknown> }[] = [];
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: ["--dry-run"],
    fetch: mockFetch({ existing: [], created, updated }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(created.length, 0);
  assert.equal(updated.length, 0);
  assert.match(out.lines.join("\n"), /create/i);
  assert.match(out.lines.join("\n"), /Public site/);
  assertNoKey(out.lines);
});

test("API errors never include the main key", async () => {
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: async () =>
      new Response(`unauthorized ${MAIN_KEY}`, {
        status: 401,
      }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, false);
  assertNoKey(out.lines, JSON.stringify(result));
});

test("create and list shapes from the setup script match the v3 schemas", () => {
  for (const monitor of setup.desiredMonitors() as Record<string, unknown>[]) {
    assert.ok(schema.parseCreateMonitorRequest(monitor), `create request rejected for ${String(monitor.friendlyName)}`);
    assert.ok(schema.parseUpdateMonitorRequest(monitor), `update request rejected for ${String(monitor.friendlyName)}`);
  }
  const listed = schema.parseMonitorListResponse({
    data: matchingExisting(),
    nextLink: null,
  });
  assert.ok(listed, "list response fixture failed the schema");
  assert.equal(listed.data.length, 8);
  const created = schema.parseCreateMonitorResponse({
    id: 9001,
    friendlyName: "Public site",
    url: "https://fieldsintelligence.com/",
    status: "STARTED",
  });
  assert.ok(created, "create response fixture failed the schema");
  assert.equal(schema.parseMonitorListResponse({ data: "nope", nextLink: null }), null);
  assert.equal(schema.parseCreateMonitorResponse({ id: 1 }), null);
  assert.equal(schema.parseCreateMonitorRequest({ friendlyName: "Public site" }), null);
});

test("a malformed list response fails setup without printing the key", async () => {
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: async () =>
      Response.json({
        data: "not-a-list",
        nextLink: null,
        error: `upstream ${MAIN_KEY}`,
      }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, false);
  assert.match(out.lines.join("\n"), /unexpected shape/);
  assert.equal(out.lines.join("\n").includes("not-a-list"), false);
  assertNoKey(out.lines, JSON.stringify(result));
});

test("setup refuses a nextLink outside the UptimeRobot origin and does not send the key there", async () => {
  const out = capture();
  const seen: string[] = [];
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      if (!url.startsWith("https://api.uptimerobot.com/")) {
        return Response.json({ data: [], nextLink: null });
      }
      return Response.json({
        data: [],
        nextLink: "https://evil.example/steal",
      });
    },
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, false);
  assert.equal(seen.some((url) => url.includes("evil.example")), false);
  assertNoKey(out.lines, JSON.stringify(result));
});

test("setup fetches use a timeout", async () => {
  const out = capture();
  let sawSignal = false;
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: ["--dry-run"],
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) sawSignal = true;
      return mockFetch({ existing: matchingExisting(), created: [], updated: [] })(input, init);
    },
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.equal(sawSignal, true);
  assertNoKey(out.lines);
});

test("setup fails when a monitor name and URL match different existing monitors", async () => {
  const existing = matchingExisting();
  existing[0] = { ...existing[0]!, url: "https://fieldsintelligence.com/other" };
  existing[1] = { ...existing[1]!, friendlyName: "Public site alias", url: "https://fieldsintelligence.com/" };
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: [],
    fetch: mockFetch({ existing, created: [], updated: [] }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, false);
  assert.match(out.lines.join("\n"), /conflict/i);
  assertNoKey(out.lines);
});

test("setup reports a paused monitor", async () => {
  const existing = matchingExisting();
  existing[0] = { ...existing[0]!, status: "PAUSED" };
  const out = capture();
  const result = await setup.runSetup({
    env: { UPTIMEROBOT_MAIN_KEY: MAIN_KEY },
    argv: ["--dry-run"],
    fetch: mockFetch({ existing, created: [], updated: [] }),
    log: out.log,
    error: out.error,
  });
  assert.equal(result.ok, true);
  assert.match(out.lines.join("\n"), /paused/i);
  assertNoKey(out.lines);
});

test("desired monitors accept only 200, and Chat also accepts 307", () => {
  const monitors = setup.desiredMonitors() as { friendlyName: string; successHttpResponseCodes: string[] }[];
  for (const monitor of monitors) {
    if (monitor.friendlyName === "Fields Chat") {
      assert.deepEqual(monitor.successHttpResponseCodes, ["200", "307"]);
    } else {
      assert.deepEqual(monitor.successHttpResponseCodes, ["200"]);
    }
  }
});

test("desired monitors use the spec names, URLs, and 5-minute interval", () => {
  const monitors = desired();
  assert.equal(monitors.length, 8);
  assert.deepEqual(
    monitors.map((monitor) => [monitor.friendlyName, monitor.url, monitor.interval]),
    [
      ["Public site", "https://fieldsintelligence.com/", 300],
      ["Fields Chat", "https://chat.fieldsintelligence.com/", 300],
      ["fi-auth installer (sh)", "https://fieldsintelligence.com/install/fi-auth.sh", 300],
      ["fi-auth installer (ps1)", "https://fieldsintelligence.com/install/fi-auth.ps1", 300],
      ["Gateway", "https://ai.fieldsintelligence.com/status/gateway", 300],
      ["fields-core", "https://ai.fieldsintelligence.com/status/fields-core", 300],
      ["fields-sec", "https://ai.fieldsintelligence.com/status/fields-sec", 300],
      ["fields-aux", "https://ai.fieldsintelligence.com/status/fields-aux", 300],
    ],
  );
  const chat = monitors.find((monitor) => monitor.friendlyName === "Fields Chat");
  const sh = monitors.find((monitor) => monitor.friendlyName === "fi-auth installer (sh)");
  assert.equal(chat?.followRedirections, false);
  assert.equal(sh?.followRedirections, true);
});

function mockFetch(state: {
  existing: Monitor[];
  created: unknown[];
  updated: { id: number; body: Record<string, unknown> }[];
  deleted?: string[];
}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    assert.equal(auth.includes(MAIN_KEY), true);
    if (method === "DELETE") {
      state.deleted?.push(url);
      return new Response("{}", { status: 200 });
    }
    if (method === "GET" && url.includes("/monitors")) {
      return Response.json({ data: state.existing, nextLink: null });
    }
    if (method === "POST" && url.endsWith("/monitors")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      state.created.push(body);
      return Response.json(
        {
          id: 9100 + state.created.length,
          friendlyName: body.friendlyName,
          url: body.url,
          status: "STARTED",
        },
        { status: 201 },
      );
    }
    if (method === "PATCH") {
      const id = Number(url.split("/").pop());
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      state.updated.push({ id, body });
      return Response.json({
        id,
        friendlyName: body.friendlyName,
        url: body.url,
        status: "UP",
      });
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
}
