import assert from "node:assert/strict";
import { test } from "node:test";
import { importRepo } from "./support/blog-render.mjs";

const fixture = await importRepo("src/fixtures/uptimerobot-status.fixture.ts");
const FIXTURE_NOW_ISO = fixture.FIXTURE_NOW_ISO as string;
const inventedHealth = fixture.inventedHealth as Record<string, { status: string }>;
const uptimeRobotFixture = fixture.uptimeRobotFixture;

// #104 W4. Invented UptimeRobot fixture -> page model.
// Covers up, down, standby, stale, and missing days.

const { mapUptimeRobotToPage } = await importRepo("lib/status/map.ts");

type Day = { date: string; uptime: number | null };
type Monitor = {
  name: string;
  state: string;
  averageResponseMs: number | null;
  days: Day[];
};
type Page = {
  source: string;
  stale: boolean;
  checkedAt: string;
  historyDays: number;
  historyLabel: string;
  monitors: Monitor[];
};

function mapped(stale = false): Page {
  return mapUptimeRobotToPage(uptimeRobotFixture, {
    now: new Date(FIXTURE_NOW_ISO),
    health: inventedHealth,
    stale,
    source: "uptimerobot",
  }) as Page;
}

test("matches monitors by URL rather than by name", () => {
  const page = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          friendly_name: "Public site",
          url: "https://example.invalid/",
          status: 9,
          average_response_time: "1.000",
          custom_uptime_ranges: "100.000",
          response_times: [{ datetime: 1767024000, value: 1 }],
        },
        {
          friendly_name: "Renamed public site",
          url: "https://fieldsintelligence.com/",
          status: 2,
          average_response_time: "42.500",
          custom_uptime_ranges: "100.000",
          response_times: [{ datetime: 1767024000, value: 42.5 }],
        },
      ],
    },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  assert.equal(site?.state, "up");
  assert.equal(site?.averageResponseMs, 42.5);
});

test("a missing monitor shows 90 grey bars", () => {
  const page = mapUptimeRobotToPage(
    { stat: "ok", monitors: [] },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  assert.equal(site?.state, "unknown");
  assert.equal(site?.days.length, 90);
  assert.equal(site?.days.every((day) => day.uptime === null), true);
});

test("a monitor named fieldsintelligence.com matches Public site by URL", () => {
  const page = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          friendly_name: "fieldsintelligence.com",
          url: "https://fieldsintelligence.com",
          status: 2,
          average_response_time: "42.500",
          custom_uptime_ranges: "100.000",
          response_times: [{ datetime: 1767024000, value: 42.5 }],
        },
      ],
    },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  assert.equal(site?.state, "up");
  assert.equal(site?.averageResponseMs, 42.5);
  assert.equal(page.monitors.find((monitor) => monitor.name === "Fields Chat")?.state, "unknown");
});

test("maps the eight spec monitors in table order", () => {
  const page = mapped();
  assert.deepEqual(
    page.monitors.map((monitor) => monitor.name),
    [
      "Public site",
      "Fields Chat",
      "fi-auth installer (sh)",
      "fi-auth installer (ps1)",
      "Gateway",
      "fields-core",
      "fields-sec",
      "fields-aux",
    ],
  );
});

test("maps UptimeRobot up and down, and standby from the health body", () => {
  const page = mapped();
  const byName = Object.fromEntries(page.monitors.map((monitor) => [monitor.name, monitor]));
  assert.equal(byName["Public site"]?.state, "up");
  assert.equal(byName["fi-auth installer (sh)"]?.state, "down");
  assert.equal(byName["fields-core"]?.state, "up");
  assert.equal(byName["fields-sec"]?.state, "standby");
  assert.equal(byName["fields-aux"]?.state, "up");
});

test("maps the newest response time and leaves a missing sample null", () => {
  const page = mapped();
  const byName = Object.fromEntries(page.monitors.map((monitor) => [monitor.name, monitor]));
  assert.equal(byName["Public site"]?.averageResponseMs, 42);
  assert.equal(byName["fi-auth installer (sh)"]?.averageResponseMs, 410);
  const missing = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          id: 1,
          friendly_name: "Public site",
          url: "https://fieldsintelligence.com/",
          status: 2,
          custom_uptime_ranges: "100.000",
        },
      ],
    },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  assert.equal(missing.monitors[0]?.averageResponseMs, null);
});

test("shows the newest response_times sample by datetime, not array order", () => {
  const page = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          friendly_name: "Public site",
          url: "https://fieldsintelligence.com/",
          status: 2,
          average_response_time: "1027.000",
          custom_uptime_ranges: "100.000",
          response_times: [
            { datetime: 1767115200, value: 1027 },
            { datetime: 1767116400, value: 623 },
            { datetime: 1767115500, value: 79 },
            { datetime: 1767115800, value: 109 },
            { datetime: 1767116100, value: 119 },
          ],
        },
      ],
    },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  assert.equal(site?.averageResponseMs, 623);
});

test("empty or missing response_times shows no latency figure", () => {
  const missing = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          friendly_name: "Public site",
          url: "https://fieldsintelligence.com/",
          status: 2,
          average_response_time: "1027.000",
          custom_uptime_ranges: "100.000",
        },
      ],
    },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  assert.equal(missing.monitors.find((monitor) => monitor.name === "Public site")?.averageResponseMs, null);

  const empty = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          friendly_name: "Public site",
          url: "https://fieldsintelligence.com/",
          status: 2,
          average_response_time: "1027.000",
          custom_uptime_ranges: "100.000",
          response_times: [],
        },
      ],
    },
    { now: new Date(FIXTURE_NOW_ISO), health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  assert.equal(empty.monitors.find((monitor) => monitor.name === "Public site")?.averageResponseMs, null);
});

test("always shows 90 daily bars and greys days before the monitor existed", () => {
  const page = mapped();
  const ps1 = page.monitors.find((monitor) => monitor.name === "fi-auth installer (ps1)");
  assert.equal(ps1?.days.length, 90);
  assert.equal(ps1?.days[0]?.uptime, null);
  assert.equal(ps1?.days[77]?.uptime, null);
  assert.equal(ps1?.days[81]?.uptime, null);
  assert.equal(ps1?.days[78]?.uptime, 100);
  assert.equal(ps1?.days[89]?.uptime, 100);
});

test("maps daily bars, including a yellow day, a red day, and a missing day", () => {
  const page = mapped();
  const chat = page.monitors.find((monitor) => monitor.name === "Fields Chat");
  const installer = page.monitors.find((monitor) => monitor.name === "fi-auth installer (sh)");
  const ps1 = page.monitors.find((monitor) => monitor.name === "fi-auth installer (ps1)");
  assert.equal(chat?.days.length, 90);
  assert.equal(chat?.days[88]?.uptime, 99.1);
  assert.equal(chat?.days[89]?.uptime, 100);
  assert.equal(installer?.days[89]?.uptime, 94.2);
  assert.equal(ps1?.days.length, 90);
  assert.equal(ps1?.days[81]?.uptime, null);
  assert.equal(ps1?.days[78]?.uptime, 100);
  assert.match(page.historyLabel, /90/);
});

test("marks a stale mapping without dropping the last monitors", () => {
  const page = mapped(true);
  assert.equal(page.stale, true);
  assert.equal(page.monitors.length, 8);
  assert.equal(page.checkedAt, FIXTURE_NOW_ISO);
});

test("does not copy upstream error text or monitor URLs into the page model", () => {
  const page = mapped();
  const dumped = JSON.stringify(page);
  assert.equal(dumped.includes("fieldsintelligence.com"), false);
  assert.equal(dumped.includes("api_key"), false);
  assert.equal("url" in (page.monitors[0] ?? {}), false);
});
