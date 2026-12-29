// Runtime checks for the UptimeRobot v2 getMonitors JSON response.
// Example and field tables: https://uptimerobot.com/api/legacy/#getMonitors
// Status codes: 0 paused, 1 not checked yet, 2 up, 8 seems down, 9 down.
// average_response_time and custom_uptime_ranges are documented as rational
// numbers with 3 decimals. The published JSON example does not include them,
// so both a number and a 3-decimal string are accepted.
// response_times items are documented as datetime (Unix time) and value (integer ms).

export const UPTIMEROBOT_MONITOR_STATUSES = [0, 1, 2, 8, 9] as const;

export type GetMonitorsResponse = {
  stat: "ok";
  pagination: { offset: number; limit: number; total: number };
  monitors: GetMonitorsMonitor[];
};

export type GetMonitorsMonitor = {
  id: number;
  friendly_name: string;
  url: string;
  type: number;
  sub_type: string;
  keyword_type: string | number;
  keyword_case_type: string | number;
  keyword_value: string;
  http_username: string;
  http_password: string;
  port: string | number;
  interval: number;
  status: (typeof UPTIMEROBOT_MONITOR_STATUSES)[number];
  create_datetime: number;
  monitor_group: number;
  is_group_main: number;
  average_response_time?: string | number;
  custom_uptime_ranges?: string | number;
  response_times?: { datetime: number; value: number }[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStatus(value: unknown): value is GetMonitorsMonitor["status"] {
  return typeof value === "number" && (UPTIMEROBOT_MONITOR_STATUSES as readonly number[]).includes(value);
}

function isTextOrNumber(value: unknown): value is string | number {
  return typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

function parseMonitor(value: unknown): GetMonitorsMonitor | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "number" || !Number.isFinite(value.id)) return null;
  if (typeof value.friendly_name !== "string" || value.friendly_name.length === 0) return null;
  if (typeof value.url !== "string" || value.url.length === 0) return null;
  if (typeof value.type !== "number") return null;
  if (typeof value.sub_type !== "string") return null;
  if (!isTextOrNumber(value.keyword_type)) return null;
  if (!isTextOrNumber(value.keyword_case_type)) return null;
  if (typeof value.keyword_value !== "string") return null;
  if (typeof value.http_username !== "string") return null;
  if (typeof value.http_password !== "string") return null;
  if (!isTextOrNumber(value.port)) return null;
  if (typeof value.interval !== "number") return null;
  if (!isStatus(value.status)) return null;
  if (typeof value.create_datetime !== "number") return null;
  if (typeof value.monitor_group !== "number") return null;
  if (typeof value.is_group_main !== "number") return null;
  if (value.average_response_time !== undefined && !isTextOrNumber(value.average_response_time)) {
    return null;
  }
  if (value.custom_uptime_ranges !== undefined && !isTextOrNumber(value.custom_uptime_ranges)) {
    return null;
  }
  if (value.response_times !== undefined) {
    if (!Array.isArray(value.response_times)) return null;
    for (const sample of value.response_times) {
      if (!isRecord(sample)) return null;
      if (typeof sample.datetime !== "number" || typeof sample.value !== "number") return null;
    }
  }
  return value as GetMonitorsMonitor;
}

export function parseGetMonitorsResponse(value: unknown): GetMonitorsResponse | null {
  if (!isRecord(value) || value.stat !== "ok") return null;
  if (!isRecord(value.pagination)) return null;
  if (
    typeof value.pagination.offset !== "number" ||
    typeof value.pagination.limit !== "number" ||
    typeof value.pagination.total !== "number"
  ) {
    return null;
  }
  if (!Array.isArray(value.monitors)) return null;
  const monitors: GetMonitorsMonitor[] = [];
  for (const item of value.monitors) {
    const monitor = parseMonitor(item);
    if (!monitor) return null;
    monitors.push(monitor);
  }
  return {
    stat: "ok",
    pagination: {
      offset: value.pagination.offset,
      limit: value.pagination.limit,
      total: value.pagination.total,
    },
    monitors,
  };
}
