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

test("standby days stay up in the 90-day history because standby counts as available", () => {
  const page = mapped();
  const sec = page.monitors.find((monitor) => monitor.name === "fields-sec");
  assert.equal(sec?.state, "standby");
  assert.equal(sec?.days.length, 90);
  assert.equal(sec?.days.every((day) => day.uptime === 100), true);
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

const FULL_UP_90 = Array.from({ length: 90 }, () => "100.000").join("-");
const BOUNDARY_NOW = new Date("2026-12-30T00:55:00.000Z");
// 2026-12-29 00:00:00 UTC. The previous UTC day ends one second earlier.
const CREATION_UTC = 1798502400;

function utcFromRaw(raw: number, timezoneMinutes: number): number {
  return raw - timezoneMinutes * 60;
}

function rawFromUtc(utc: number, timezoneMinutes: number): number {
  return utc + timezoneMinutes * 60;
}

function monitorPayload(input: {
  create_datetime: number;
  timezone?: number;
  ranges?: string;
  response_times?: { datetime: number; value: number }[];
}) {
  return {
    stat: "ok" as const,
    ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
    monitors: [
      {
        friendly_name: "Public site",
        url: "https://fieldsintelligence.com/",
        status: 2,
        create_datetime: input.create_datetime,
        custom_uptime_ranges: input.ranges ?? FULL_UP_90,
        response_times: input.response_times ?? [{ datetime: CREATION_UTC + 60, value: 42 }],
      },
    ],
  };
}

function publicSiteDays(payload: unknown, now = BOUNDARY_NOW): Day[] {
  const page = mapUptimeRobotToPage(payload, {
    now,
    health: {},
    stale: false,
    source: "uptimerobot",
  }) as Page;
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  assert.ok(site, "Public site missing from mapped page");
  return site.days;
}

test("a day ending one second before creation is no data, and the creation day counts", () => {
  const days = publicSiteDays(
    monitorPayload({ create_datetime: CREATION_UTC, timezone: 0 }),
  );
  const before = days.find((day) => day.date === "2026-12-28");
  const created = days.find((day) => day.date === "2026-12-29");
  const today = days.find((day) => day.date === "2026-12-30");
  assert.equal(before?.uptime, null, "day ending one second before creation should be no data");
  assert.equal(created?.uptime, 100, "the creation day itself should count as data");
  assert.equal(today?.uptime, 100);
  assert.equal(days.filter((day) => day.date < "2026-12-29").every((day) => day.uptime === null), true);
});

test("days before creation stay no data when custom_uptime_ranges reports 100.000", () => {
  const days = publicSiteDays(
    monitorPayload({
      create_datetime: rawFromUtc(Date.parse("2026-12-29T23:34:42.000Z") / 1000, -600),
      timezone: -600,
    }),
  );
  assert.equal(days.find((day) => day.date === "2026-12-28")?.uptime, null);
  assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100);
  assert.equal(days.every((day) => day.date >= "2026-12-29" || day.uptime === null), true);
});

test("offset normalization handles negative, positive, and zero offsets", () => {
  const cases = [
    { timezone: -600, label: "negative UTC-10" },
    { timezone: 540, label: "positive UTC+9" },
    { timezone: 0, label: "zero UTC" },
  ] as const;
  for (const { timezone, label } of cases) {
    const raw = rawFromUtc(CREATION_UTC, timezone);
    assert.equal(utcFromRaw(raw, timezone), CREATION_UTC, `${label} helper`);
    const days = publicSiteDays(monitorPayload({ create_datetime: raw, timezone }));
    assert.equal(days.find((day) => day.date === "2026-12-28")?.uptime, null, `${label} pre-creation day`);
    assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100, `${label} creation day`);
  }

  const positiveRaw = rawFromUtc(Date.parse("2026-12-29T23:34:42.000Z") / 1000, 600);
  const positiveDays = publicSiteDays(
    monitorPayload({ create_datetime: positiveRaw, timezone: 600 }),
  );
  assert.equal(
    positiveDays.find((day) => day.date === "2026-12-29")?.uptime,
    100,
    "positive offset must not push the creation day into no data",
  );
});

test("a string timezone offset is normalized the same way as a numeric offset", () => {
  const raw = rawFromUtc(Date.parse("2026-12-29T23:34:42.000Z") / 1000, -600);
  const days = publicSiteDays({
    ...monitorPayload({ create_datetime: raw, timezone: -600 }),
    timezone: "-600",
  });
  assert.equal(days.find((day) => day.date === "2026-12-28")?.uptime, null);
  assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100);
});

test("when timezone is missing, a day is no data only if it ends before the earliest plausible creation", () => {
  const raw = CREATION_UTC;
  const days = publicSiteDays(monitorPayload({ create_datetime: raw }));
  // Earliest plausible UTC is raw minus the maximum ahead-of-UTC offset (14 h).
  const earliest = raw - 14 * 3600;
  for (const day of days) {
    const end = Date.parse(`${day.date}T23:59:59.000Z`) / 1000;
    if (end < earliest) assert.equal(day.uptime, null, `${day.date} ends before earliest plausible creation`);
  }
  assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100);
});

test("an empty custom_uptime_ranges gap stays no data after the monitor exists", () => {
  const ranges = Array.from({ length: 90 }, (_, index) => (index === 89 ? "" : "100.000")).join("-");
  const days = publicSiteDays(
    monitorPayload({
      create_datetime: rawFromUtc(Date.parse("2026-12-01T12:00:00.000Z") / 1000, 0),
      timezone: 0,
      ranges,
    }),
  );
  assert.equal(days.find((day) => day.date === "2026-12-30")?.uptime, null);
  assert.equal(days.find((day) => day.date === "2026-12-29")?.uptime, 100);
});

test("latency uses the newest sample even when older creation-window samples are present", () => {
  const page = mapUptimeRobotToPage(
    monitorPayload({
      create_datetime: CREATION_UTC,
      timezone: 0,
      response_times: [
        { datetime: CREATION_UTC + 60, value: 817 },
        { datetime: CREATION_UTC + 3600, value: 79 },
        { datetime: CREATION_UTC + 7200, value: 64 },
      ],
    }),
    { now: BOUNDARY_NOW, health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  assert.equal(page.monitors.find((monitor) => monitor.name === "Public site")?.averageResponseMs, 64);
});
