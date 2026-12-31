// Invented values in the official UptimeRobot v2 getMonitors JSON shape.
// Example response and field list:
// https://uptimerobot.com/api/legacy/#getMonitors
// Parameter and return-value tables on that page:
// response_times=1, custom_uptime_ranges, monitor>status
// (0 paused, 1 not checked yet, 2 up, 8 seems down, 9 down),
// monitor>average_response_time, monitor>custom_uptime_ranges,
// response_time>datetime, response_time>value.
// The published JSON example is for logs=1. It does not include
// average_response_time, custom_uptime_ranges, or response_times.
// Those fields are added here because this site requests them.
// Only the values are invented. This is not live account data.

export const FIXTURE_NOW_ISO = "2026-12-29T18:00:00.000Z";
const FIXTURE_NOW_UNIX = Date.parse(FIXTURE_NOW_ISO) / 1000;

export const INVENTED_UPTIMEROBOT_KEY = "u900001-inventedfixturekey0001";

const FULL_UP = Array.from({ length: 90 }, () => "100.000").join("-");

function rangesWith(overrides: Record<number, string>, length = 90): string {
  return Array.from({ length }, (_, index) => overrides[index] ?? "100.000").join("-");
}

function monitor(input: {
  id: number;
  friendly_name: string;
  url: string;
  status: 2 | 9;
  average_response_time: string;
  custom_uptime_ranges: string;
  all_time_uptime_ratio: string;
  responseMs: number;
}) {
  return {
    id: input.id,
    friendly_name: input.friendly_name,
    url: input.url,
    type: 1,
    sub_type: "",
    keyword_type: "",
    keyword_case_type: "",
    keyword_value: "",
    http_username: "",
    http_password: "",
    port: "",
    interval: 300,
    status: input.status,
    create_datetime: 1767000000,
    monitor_group: 0,
    is_group_main: 0,
    average_response_time: input.average_response_time,
    custom_uptime_ranges: input.custom_uptime_ranges,
    all_time_uptime_ratio: input.all_time_uptime_ratio,
    response_times: [
      { datetime: FIXTURE_NOW_UNIX - 600, value: input.responseMs + 17 },
      { datetime: FIXTURE_NOW_UNIX, value: input.responseMs },
      { datetime: FIXTURE_NOW_UNIX - 300, value: input.responseMs + 8 },
    ],
  };
}

export const uptimeRobotFixture = {
  stat: "ok",
  timezone: 0,
  pagination: {
    offset: 0,
    limit: 50,
    total: 8,
  },
  monitors: [
    monitor({
      id: 900001,
      friendly_name: "Public site",
      url: "https://fieldsintelligence.com/",
      status: 2,
      average_response_time: "42.500",
      custom_uptime_ranges: FULL_UP,
      all_time_uptime_ratio: "100.000",
      responseMs: 42,
    }),
    monitor({
      id: 900002,
      friendly_name: "Fields Chat",
      url: "https://chat.fieldsintelligence.com/",
      status: 2,
      average_response_time: "180.000",
      custom_uptime_ranges: rangesWith({ 88: "99.100" }),
      all_time_uptime_ratio: "99.960",
      responseMs: 180,
    }),
    monitor({
      id: 900003,
      friendly_name: "fi-auth installer (sh)",
      url: "https://fieldsintelligence.com/install/fi-auth.sh",
      status: 9,
      average_response_time: "410.000",
      custom_uptime_ranges: rangesWith({ 89: "94.200" }),
      all_time_uptime_ratio: "94.400",
      responseMs: 410,
    }),
    monitor({
      id: 900004,
      friendly_name: "fi-auth installer (ps1)",
      url: "https://fieldsintelligence.com/install/fi-auth.ps1",
      status: 2,
      average_response_time: "88.000",
      // Younger than the window. An empty ratio is this fixture's no-data marker.
      custom_uptime_ranges: rangesWith({ 3: "" }, 12),
      all_time_uptime_ratio: "100.000",
      responseMs: 88,
    }),
    monitor({
      id: 900005,
      friendly_name: "Gateway",
      url: "https://ai.fieldsintelligence.com/status/gateway",
      status: 2,
      average_response_time: "55.000",
      custom_uptime_ranges: FULL_UP,
      all_time_uptime_ratio: "100.000",
      responseMs: 55,
    }),
    monitor({
      id: 900006,
      friendly_name: "fields-core",
      url: "https://ai.fieldsintelligence.com/status/fields-core",
      status: 2,
      average_response_time: "61.000",
      custom_uptime_ranges: FULL_UP,
      all_time_uptime_ratio: "100.000",
      responseMs: 61,
    }),
    monitor({
      id: 900007,
      friendly_name: "fields-sec",
      url: "https://ai.fieldsintelligence.com/status/fields-sec",
      status: 2,
      average_response_time: "64.000",
      custom_uptime_ranges: FULL_UP,
      all_time_uptime_ratio: "100.000",
      responseMs: 64,
    }),
    monitor({
      id: 900008,
      friendly_name: "fields-aux",
      url: "https://ai.fieldsintelligence.com/status/fields-aux",
      status: 2,
      average_response_time: "70.000",
      custom_uptime_ranges: FULL_UP,
      all_time_uptime_ratio: "100.000",
      responseMs: 70,
    }),
  ],
} as const;

export const inventedHealth = {
  "https://ai.fieldsintelligence.com/status/fields-core": { status: "up" },
  "https://ai.fieldsintelligence.com/status/fields-sec": { status: "standby" },
  "https://ai.fieldsintelligence.com/status/fields-aux": { status: "up" },
} as const;
