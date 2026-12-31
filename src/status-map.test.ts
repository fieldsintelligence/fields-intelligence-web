import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  lastCheckedAt: string | null;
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

const AUX_NOW = new Date("2026-12-30T22:10:00.000Z");
// Live fields-aux reading: raw create_datetime 1798551283, timezone -600.
// True creation is 2026-12-29 23:34:43 UTC after the existing tz correction.
const AUX_CREATE_RAW = 1798551283;
// Log datetimes are real UTC, matching response_times. 1798668187 is
// 2026-12-30 22:03:07 UTC with no timezone shift.
const AUX_DOWN_AT = 1798668187;
const ZERO_RANGES_90 = Array.from({ length: 90 }, () => "0.000").join("-");
const FULL_DAY_SECONDS = 86400;

function unixUtc(iso: string): number {
  return Date.parse(iso) / 1000;
}

function auxMonitorPayload(input: {
  logs?: unknown;
  ranges?: string;
  status?: number;
  create_datetime?: number;
  timezone?: number;
}) {
  const monitor: Record<string, unknown> = {
    friendly_name: "fields-aux",
    url: "https://ai.fieldsintelligence.com/status/fields-aux",
    status: input.status ?? 9,
    create_datetime: input.create_datetime ?? AUX_CREATE_RAW,
    custom_uptime_ranges: input.ranges ?? ZERO_RANGES_90,
    response_times: [{ datetime: AUX_DOWN_AT, value: 70 }],
  };
  if (input.logs !== undefined) monitor.logs = input.logs;
  return {
    stat: "ok" as const,
    timezone: input.timezone ?? -600,
    monitors: [monitor],
  };
}

function auxDays(payload: unknown, now = AUX_NOW): Day[] {
  const page = mapUptimeRobotToPage(payload, {
    now,
    health: {},
    stale: false,
    source: "uptimerobot",
  }) as Page;
  const aux = page.monitors.find((monitor) => monitor.name === "fields-aux");
  assert.ok(aux, "fields-aux missing from mapped page");
  return aux.days;
}

function dayUptime(days: Day[], date: string): number | null {
  const day = days.find((entry) => entry.date === date);
  assert.ok(day, `missing day ${date}`);
  return day.uptime;
}

function assertClose(actual: number | null, expected: number, label: string): void {
  assert.equal(typeof actual, "number", `${label} is not a number`);
  assert.ok(Math.abs((actual as number) - expected) < 0.01, `${label} ${actual} != ${expected}`);
}

test("fields-aux log history is not painted red for days the monitor was up", () => {
  const nowSeconds = AUX_NOW.getTime() / 1000;
  const dayStart = unixUtc("2026-12-30T00:00:00.000Z");
  const expectedToday = 100 * (1 - (nowSeconds - AUX_DOWN_AT) / (nowSeconds - dayStart));
  const page = mapUptimeRobotToPage(
    auxMonitorPayload({
      logs: [
        {
          type: 1,
          datetime: AUX_DOWN_AT,
          duration: 0,
          reason: { code: "503", detail: "503 Service Unavailable" },
        },
      ],
    }),
    { now: AUX_NOW, health: {}, stale: false, source: "uptimerobot" },
  ) as Page;
  const aux = page.monitors.find((monitor) => monitor.name === "fields-aux");
  assert.equal(aux?.state, "down");
  const days = aux?.days ?? [];
  assert.equal(dayUptime(days, "2026-12-28"), null, "12-28 is before the monitor existed");
  assert.equal(dayUptime(days, "2026-12-29"), 100, "12-29 was up after creation");
  const today = dayUptime(days, "2026-12-30");
  assertClose(today, expectedToday, "12-30 ongoing outage");
  assert.notEqual(today, 0);
  assert.equal((today ?? 0) >= 95, true, "12-30 must not be a red bar");
  assert.equal(days.filter((day) => day.date < "2026-12-29").every((day) => day.uptime === null), true);
});

test("a resolved one-hour outage lowers only that UTC day to about 95.83", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const downAt = unixUtc("2026-12-20T10:00:00.000Z");
  const days = auxDays(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [
        { type: 1, datetime: downAt, duration: 3600 },
        { type: 2, datetime: downAt + 3600, duration: 0 },
      ],
    }),
  );
  assertClose(dayUptime(days, "2026-12-20"), 100 * (1 - 3600 / FULL_DAY_SECONDS), "outage day");
  assert.equal(dayUptime(days, "2026-12-19"), 100);
  assert.equal(dayUptime(days, "2026-12-21"), 100);
  assert.equal(dayUptime(days, "2026-12-30"), 100);
});

test("an outage spanning midnight splits downtime across both UTC days", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const downAt = unixUtc("2026-12-20T23:00:00.000Z");
  const days = auxDays(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [
        { type: 1, datetime: downAt, duration: 7200 },
        { type: 2, datetime: downAt + 7200, duration: 0 },
      ],
    }),
  );
  const expected = 100 * (1 - 3600 / FULL_DAY_SECONDS);
  assertClose(dayUptime(days, "2026-12-20"), expected, "first side of midnight");
  assertClose(dayUptime(days, "2026-12-21"), expected, "second side of midnight");
  assert.equal(dayUptime(days, "2026-12-19"), 100);
  assert.equal(dayUptime(days, "2026-12-22"), 100);
});

test("a payload with no logs field still uses custom_uptime_ranges", () => {
  const ranges = Array.from({ length: 90 }, (_, index) => (index === 89 ? "94.200" : "100.000")).join("-");
  const days = auxDays(
    auxMonitorPayload({
      status: 2,
      create_datetime: unixUtc("2026-12-01T00:00:00.000Z"),
      timezone: 0,
      ranges,
    }),
  );
  assert.equal(dayUptime(days, "2026-12-30"), 94.2);
  assert.equal(dayUptime(days, "2026-12-29"), 100);
});

test("paused log time is excluded from the observed window", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const pauseAt = unixUtc("2026-12-20T00:00:00.000Z");
  const downAt = unixUtc("2026-12-20T12:00:00.000Z");
  const days = auxDays(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [
        { type: 99, datetime: pauseAt, duration: 12 * 3600 },
        { type: 98, datetime: pauseAt + 12 * 3600, duration: 0 },
        { type: 1, datetime: downAt, duration: 3600 },
        { type: 2, datetime: downAt + 3600, duration: 0 },
      ],
    }),
  );
  // 12 h paused, 1 h down, 11 h up => 11/12 observed = 91.666...
  assertClose(dayUptime(days, "2026-12-20"), 100 * (11 / 12), "paused day");
  assert.equal(dayUptime(days, "2026-12-19"), 100);
});

test("a down log with duration 0 ends at the next log when a later event exists", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const downAt = unixUtc("2026-12-20T10:00:00.000Z");
  const days = auxDays(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [
        { type: 1, datetime: downAt, duration: 0 },
        { type: 2, datetime: downAt + 3600, duration: 0 },
      ],
    }),
  );
  assertClose(dayUptime(days, "2026-12-20"), 100 * (1 - 3600 / FULL_DAY_SECONDS), "duration 0 closed by next log");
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

type AllTimeMonitor = Monitor & {
  allTimeUptime: number | null;
  allTimeUptimeSource: "logs" | "vendor" | null;
};

type AllTimePage = Omit<Page, "monitors"> & { monitors: AllTimeMonitor[] };

const { truncateUptimePercent, allTimeUptimeFromLogs } = await importRepo("lib/status/map.ts");
const { STATUS_LOGS_LIMIT } = await importRepo("lib/status/monitors.ts");

// Recovered fields-aux all-time window. Creation is 2026-12-29 23:34:43 UTC
// after the existing tz correction. The 4877 s outage ended at 23:24:24 UTC
// on 2026-12-30. Fixed now is 2026-12-31 00:00:00 UTC.
const AUX_RECOVERED_NOW = new Date("2026-12-31T00:00:00.000Z");
const AUX_DOWN_SECONDS = 4877;
const AUX_CREATED_UTC = AUX_CREATE_RAW - -600 * 60;

function allTimePage(
  payload: unknown,
  now: Date,
  health: Record<string, { status: string }> = {},
  logsLimit?: number,
): AllTimePage {
  return mapUptimeRobotToPage(payload, {
    now,
    health,
    stale: false,
    source: "uptimerobot",
    ...(logsLimit === undefined ? {} : { logsLimit }),
  }) as AllTimePage;
}

function namedAllTime(page: AllTimePage, name: string): AllTimeMonitor {
  const monitor = page.monitors.find((entry) => entry.name === name);
  assert.ok(monitor, `${name} missing from mapped page`);
  return monitor;
}

function expectedAuxAllTime(now: Date): number {
  const lifetime = now.getTime() / 1000 - AUX_CREATED_UTC;
  return truncateUptimePercent(100 * (1 - AUX_DOWN_SECONDS / lifetime));
}

test("truncateUptimePercent keeps one decimal toward zero and never rounds up", () => {
  assert.equal(truncateUptimePercent(99.96), 99.9);
  assert.equal(truncateUptimePercent(100), 100);
  assert.equal(truncateUptimePercent(94.4526), 94.4);
  assert.equal(truncateUptimePercent(94.39), 94.3);
  assert.equal(truncateUptimePercent(0), 0);
});

test("fields-aux all-time uptime after the 81-minute outage truncates to 94.4 at a fixed now", () => {
  const recoveredAt = AUX_DOWN_AT + AUX_DOWN_SECONDS;
  const page = allTimePage(
    {
      ...auxMonitorPayload({
        status: 2,
        logs: [
          { type: 1, datetime: AUX_DOWN_AT, duration: AUX_DOWN_SECONDS },
          { type: 2, datetime: recoveredAt, duration: 0 },
        ],
      }),
      monitors: [
        {
          friendly_name: "fields-aux",
          url: "https://ai.fieldsintelligence.com/status/fields-aux",
          status: 2,
          create_datetime: AUX_CREATE_RAW,
          custom_uptime_ranges: ZERO_RANGES_90,
          all_time_uptime_ratio: "100.000",
          logs: [
            { type: 1, datetime: AUX_DOWN_AT, duration: AUX_DOWN_SECONDS },
            { type: 2, datetime: recoveredAt, duration: 0 },
          ],
        },
      ],
    },
    AUX_RECOVERED_NOW,
  );
  const aux = namedAllTime(page, "fields-aux");
  const expected = expectedAuxAllTime(AUX_RECOVERED_NOW);
  assert.equal(aux.allTimeUptimeSource, "logs");
  assert.equal(aux.allTimeUptime, 94.4);
  assert.equal(aux.allTimeUptime, expected);
  assert.notEqual(aux.allTimeUptime, 100);
  assert.equal(
    allTimeUptimeFromLogs(
      [
        { type: 1, datetime: AUX_DOWN_AT, duration: AUX_DOWN_SECONDS },
        { type: 2, datetime: recoveredAt, duration: 0 },
      ],
      AUX_RECOVERED_NOW,
      AUX_CREATED_UTC,
    ),
    94.4,
  );
});

test("a monitor with no downtime reports all-time uptime 100.0", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const page = allTimePage(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [{ type: 98, datetime: created, duration: 0 }],
    }),
    AUX_NOW,
  );
  const aux = namedAllTime(page, "fields-aux");
  assert.equal(aux.allTimeUptime, 100);
  assert.equal(aux.allTimeUptimeSource, "logs");
});

test("an ongoing outage counts downtime through now", () => {
  const created = unixUtc("2026-12-30T00:00:00.000Z");
  const downAt = unixUtc("2026-12-30T12:00:00.000Z");
  const now = new Date("2026-12-30T18:00:00.000Z");
  const page = allTimePage(
    auxMonitorPayload({
      status: 9,
      create_datetime: created,
      timezone: 0,
      ranges: ZERO_RANGES_90,
      logs: [{ type: 1, datetime: downAt, duration: 0 }],
    }),
    now,
  );
  const aux = namedAllTime(page, "fields-aux");
  // 18 h lifetime, 6 h down => 66.6... truncated to 66.6
  assert.equal(aux.state, "down");
  assert.equal(aux.allTimeUptime, 66.6);
  assert.equal(aux.allTimeUptimeSource, "logs");
});

test("standby counts as available in all-time uptime", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const page = allTimePage(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [{ type: 2, datetime: created, duration: 0 }],
    }),
    AUX_NOW,
    { "https://ai.fieldsintelligence.com/status/fields-aux": { status: "standby" } },
  );
  const aux = namedAllTime(page, "fields-aux");
  assert.equal(aux.state, "standby");
  assert.equal(aux.allTimeUptime, 100);
  assert.equal(aux.allTimeUptimeSource, "logs");
});

test("paused intervals are excluded from the all-time numerator and denominator", () => {
  const created = unixUtc("2026-12-20T00:00:00.000Z");
  const pauseAt = unixUtc("2026-12-20T00:00:00.000Z");
  const downAt = unixUtc("2026-12-20T12:00:00.000Z");
  const now = new Date("2026-12-21T00:00:00.000Z");
  const page = allTimePage(
    auxMonitorPayload({
      status: 2,
      create_datetime: created,
      timezone: 0,
      ranges: FULL_UP_90,
      logs: [
        { type: 99, datetime: pauseAt, duration: 12 * 3600 },
        { type: 98, datetime: pauseAt + 12 * 3600, duration: 0 },
        { type: 1, datetime: downAt, duration: 6 * 3600 },
        { type: 2, datetime: downAt + 6 * 3600, duration: 0 },
      ],
    }),
    now,
  );
  const aux = namedAllTime(page, "fields-aux");
  // 24 h window, 12 h paused, 6 h down outside pause => 6/12 = 50.0
  // Counting pause in the denominator would yield 75.0.
  assert.equal(aux.allTimeUptime, 50);
  assert.equal(aux.allTimeUptimeSource, "logs");
});

test("hitting the logs limit with the oldest log after creation falls back to the vendor ratio", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const logsLimit = 3;
  const page = allTimePage(
    {
      ...auxMonitorPayload({
        status: 2,
        create_datetime: created,
        timezone: 0,
        ranges: FULL_UP_90,
        logs: [
          { type: 2, datetime: created + 3600, duration: 0 },
          { type: 1, datetime: created + 7200, duration: 60 },
          { type: 2, datetime: created + 7260, duration: 0 },
        ],
      }),
      monitors: [
        {
          friendly_name: "fields-aux",
          url: "https://ai.fieldsintelligence.com/status/fields-aux",
          status: 2,
          create_datetime: created,
          custom_uptime_ranges: FULL_UP_90,
          all_time_uptime_ratio: "88.880",
          logs: [
            { type: 2, datetime: created + 3600, duration: 0 },
            { type: 1, datetime: created + 7200, duration: 60 },
            { type: 2, datetime: created + 7260, duration: 0 },
          ],
        },
      ],
    },
    AUX_NOW,
    {},
    logsLimit,
  );
  const aux = namedAllTime(page, "fields-aux");
  assert.equal(aux.allTimeUptimeSource, "vendor");
  assert.equal(aux.allTimeUptime, 88.8);
});

test("an empty logs array is a complete history and reports all-time uptime from logs", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const emptyLogs = allTimePage(
    {
      stat: "ok",
      timezone: 0,
      monitors: [
        {
          friendly_name: "fields-aux",
          url: "https://ai.fieldsintelligence.com/status/fields-aux",
          status: 2,
          create_datetime: created,
          custom_uptime_ranges: FULL_UP_90,
          all_time_uptime_ratio: "99.960",
          logs: [],
        },
      ],
    },
    AUX_NOW,
  );
  const empty = namedAllTime(emptyLogs, "fields-aux");
  assert.equal(empty.allTimeUptimeSource, "logs");
  assert.equal(empty.allTimeUptime, 100);

  const missingLogs = allTimePage(
    {
      stat: "ok",
      timezone: 0,
      monitors: [
        {
          friendly_name: "fields-aux",
          url: "https://ai.fieldsintelligence.com/status/fields-aux",
          status: 2,
          create_datetime: created,
          custom_uptime_ranges: FULL_UP_90,
          all_time_uptime_ratio: "99.960",
        },
      ],
    },
    AUX_NOW,
  );
  const missing = namedAllTime(missingLogs, "fields-aux");
  assert.equal(missing.allTimeUptimeSource, "vendor");
  assert.equal(missing.allTimeUptime, 99.9);
});

test("absent logs fall back to the truncated vendor all-time ratio", () => {
  const created = unixUtc("2026-12-01T00:00:00.000Z");
  const page = allTimePage(
    {
      stat: "ok",
      timezone: 0,
      monitors: [
        {
          friendly_name: "fields-aux",
          url: "https://ai.fieldsintelligence.com/status/fields-aux",
          status: 2,
          create_datetime: created,
          custom_uptime_ranges: FULL_UP_90,
          all_time_uptime_ratio: "99.960",
        },
      ],
    },
    AUX_NOW,
  );
  const aux = namedAllTime(page, "fields-aux");
  assert.equal(aux.allTimeUptimeSource, "vendor");
  assert.equal(aux.allTimeUptime, 99.9);
});

test("an unknown monitor omits all-time uptime", () => {
  const page = allTimePage({ stat: "ok", monitors: [] }, AUX_NOW);
  const site = namedAllTime(page, "Public site");
  assert.equal(site.state, "unknown");
  assert.equal(site.allTimeUptime, null);
  assert.equal(site.allTimeUptimeSource, null);
});

test("daily bar values and the all-time label share truncateUptimePercent", () => {
  const mapSrc = readFileSync(new URL("../lib/status/map.ts", import.meta.url), "utf8");
  const boardSrc = readFileSync(new URL("../components/StatusBoard.tsx", import.meta.url), "utf8");
  assert.match(mapSrc, /truncateUptimePercent/);
  assert.match(boardSrc, /truncateUptimePercent/);
  assert.match(mapSrc, /WORKAROUND\(uptimerobot-alltime-bug\):/);
  assert.match(mapSrc, /allTimeUptimeFromLogs/);
  assert.equal(typeof STATUS_LOGS_LIMIT, "number");
  assert.equal(STATUS_LOGS_LIMIT >= 100, true);
});

// #116. Per-monitor lastCheckedAt is the max response_times datetime, and the
// stale flag also follows data age.

const LAST_CHECKED_NOW = new Date("2026-12-31T17:39:00.000Z");
const UNSORTED_FIRST = 1767115200;
const UNSORTED_MAX = 1767116400;
const UNSORTED_MID = 1767115500;

function lastCheckedPage(
  monitors: Record<string, unknown>[],
  now = LAST_CHECKED_NOW,
  stale = false,
): Page {
  return mapUptimeRobotToPage(
    { stat: "ok", monitors },
    { now, health: {}, stale, source: "uptimerobot" },
  ) as Page;
}

function publicSiteMonitor(response_times?: { datetime: number; value: number }[]): Record<string, unknown> {
  return {
    friendly_name: "Public site",
    url: "https://fieldsintelligence.com/",
    status: 2,
    custom_uptime_ranges: "100.000",
    ...(response_times === undefined ? {} : { response_times }),
  };
}

test("lastCheckedAt equals the max datetime from an unsorted samples fixture", () => {
  const page = lastCheckedPage([
    publicSiteMonitor([
      { datetime: UNSORTED_FIRST, value: 1027 },
      { datetime: UNSORTED_MAX, value: 623 },
      { datetime: UNSORTED_MID, value: 79 },
    ]),
  ]);
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  const expected = new Date(UNSORTED_MAX * 1000).toISOString();
  const firstIso = new Date(UNSORTED_FIRST * 1000).toISOString();
  assert.equal(site?.lastCheckedAt, expected);
  assert.notEqual(site?.lastCheckedAt, firstIso, "lastCheckedAt used the first sample, not the max datetime");
  assert.notEqual(site?.lastCheckedAt, LAST_CHECKED_NOW.toISOString(), "lastCheckedAt used the build time");
  assert.equal(page.checkedAt, LAST_CHECKED_NOW.toISOString());
});

test("response_times count equal to the limit nulls lastCheckedAt and logs a warning", async () => {
  const { RESPONSE_TIMES_LIMIT } = await importRepo("lib/status/monitors.ts");
  const samples = Array.from({ length: RESPONSE_TIMES_LIMIT }, (_, index) => ({
    datetime: UNSORTED_FIRST + index,
    value: 40 + (index % 7),
  }));
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const page = lastCheckedPage([publicSiteMonitor(samples)]);
    const site = page.monitors.find((monitor) => monitor.name === "Public site");
    assert.equal(site?.lastCheckedAt, null, "a full response_times page must not show a possibly truncated check time");
    assert.equal(site?.averageResponseMs, null, "a full response_times page must not show a possibly truncated latency");
    assert.equal(
      warnings.some((line) => line.includes("Public site")),
      true,
      "truncated response_times must log a warning with the monitor name",
    );
    assert.equal(
      warnings.some((line) => /api[_-]?key|secret/i.test(line)),
      false,
      "truncation warning must not include secrets",
    );
  } finally {
    console.warn = originalWarn;
  }
});

test("response_times count below the limit still uses the max datetime", async () => {
  const { RESPONSE_TIMES_LIMIT } = await importRepo("lib/status/monitors.ts");
  const samples = [
    { datetime: UNSORTED_FIRST, value: 1027 },
    { datetime: UNSORTED_MAX, value: 623 },
    { datetime: UNSORTED_MID, value: 79 },
  ];
  assert.equal(samples.length < RESPONSE_TIMES_LIMIT, true);
  const page = lastCheckedPage([publicSiteMonitor(samples)]);
  const site = page.monitors.find((monitor) => monitor.name === "Public site");
  assert.equal(site?.lastCheckedAt, new Date(UNSORTED_MAX * 1000).toISOString());
});

test("lastCheckedAt is null when a monitor has no response_times samples", () => {
  const missing = lastCheckedPage([publicSiteMonitor()]);
  assert.equal(missing.monitors.find((monitor) => monitor.name === "Public site")?.lastCheckedAt, null);

  const empty = lastCheckedPage([publicSiteMonitor([])]);
  assert.equal(empty.monitors.find((monitor) => monitor.name === "Public site")?.lastCheckedAt, null);

  const absent = lastCheckedPage([]);
  assert.equal(absent.monitors.every((monitor) => monitor.lastCheckedAt === null), true);
});

test("a fresh build with old samples shows the stale banner flag", () => {
  const nowSeconds = LAST_CHECKED_NOW.getTime() / 1000;
  const oldSample = nowSeconds - 16 * 60;
  const page = lastCheckedPage(
    [publicSiteMonitor([{ datetime: oldSample, value: 42 }])],
    LAST_CHECKED_NOW,
    false,
  );
  assert.equal(page.checkedAt, LAST_CHECKED_NOW.toISOString());
  assert.equal(page.monitors.find((monitor) => monitor.name === "Public site")?.lastCheckedAt, new Date(oldSample * 1000).toISOString());
  assert.equal(page.stale, true, "samples older than 15 minutes on a fresh build must mark the page stale");
});

test("samples within the 15-minute data-age window stay fresh", () => {
  const nowSeconds = LAST_CHECKED_NOW.getTime() / 1000;
  const recent = lastCheckedPage(
    [publicSiteMonitor([{ datetime: nowSeconds - 6 * 60, value: 42 }])],
    LAST_CHECKED_NOW,
    false,
  );
  assert.equal(recent.stale, false, "a 6-minute-old sample must stay inside the 15-minute threshold");
  const boundary = lastCheckedPage(
    [publicSiteMonitor([{ datetime: nowSeconds - 15 * 60, value: 42 }])],
    LAST_CHECKED_NOW,
    false,
  );
  assert.equal(boundary.stale, false, "a sample exactly 15 minutes old must not trip the banner");
});

test("all-null monitors fall back to checkedAt for data-age stale", () => {
  const page = lastCheckedPage([], LAST_CHECKED_NOW, false);
  assert.equal(page.monitors.every((monitor) => monitor.lastCheckedAt === null), true);
  assert.equal(page.checkedAt, LAST_CHECKED_NOW.toISOString());
  assert.equal(page.stale, false, "all-null lastCheckedAt must fall back to the fresh checkedAt");
});

test("fetch-failure stale stays true when samples are fresh", () => {
  const nowSeconds = LAST_CHECKED_NOW.getTime() / 1000;
  const page = lastCheckedPage(
    [publicSiteMonitor([{ datetime: nowSeconds - 60, value: 42 }])],
    LAST_CHECKED_NOW,
    true,
  );
  assert.equal(page.stale, true);
});
