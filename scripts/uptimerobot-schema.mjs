// v3 list, create, and update shapes.
// https://uptimerobot.com/api/v3/
// https://cdn.uptimerobot.com/api/openapi.yaml
// GET /v3/monitors returns MonitorPaginationDto. Required: data. nextLink may be absent or null on the last page.
// List items follow MonitorDto. Required identity fields used here: id, friendlyName, status, url.
// url is nullable. status is untyped in the OpenAPI (`status: {}`).
// The list filter documents PAUSED, STARTED, UP, LOOKS_DOWN, DOWN.
// POST /v3/monitors HTTP body is CreateHttpMonitorDto.
// Required: friendlyName, interval, type, url, timeout.
// POST success is 201 CreateMonitorResponseDto.
// PATCH /v3/monitors/{id} body is UpdateMonitorDto. The OpenAPI lists no required fields.
// PATCH success is 200 MonitorDto.

const LIST_STATUSES = new Set(["PAUSED", "STARTED", "UP", "LOOKS_DOWN", "DOWN"]);
const HTTP_METHODS = new Set(["HEAD", "GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "QUERY"]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMonitorIdentity(value) {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "number" || !Number.isFinite(value.id)) return null;
  if (typeof value.friendlyName !== "string" || value.friendlyName.length === 0) return null;
  if (value.url !== null && typeof value.url !== "string") return null;
  if (typeof value.status !== "string" || !LIST_STATUSES.has(value.status)) return null;
  return value;
}

export function parseMonitorListResponse(value) {
  if (!isRecord(value) || !Array.isArray(value.data)) return null;
  const nextLink = value.nextLink ?? null;
  if (nextLink !== null && typeof nextLink !== "string") return null;
  const data = [];
  for (const item of value.data) {
    const monitor = parseMonitorIdentity(item);
    if (!monitor) return null;
    if (monitor.interval !== undefined && typeof monitor.interval !== "number") return null;
    if (monitor.followRedirections !== undefined && typeof monitor.followRedirections !== "boolean") {
      return null;
    }
    if (
      monitor.httpMethodType !== undefined &&
      monitor.httpMethodType !== null &&
      (typeof monitor.httpMethodType !== "string" || !HTTP_METHODS.has(monitor.httpMethodType))
    ) {
      return null;
    }
    data.push(monitor);
  }
  return { data, nextLink };
}

export function parseCreateMonitorRequest(value) {
  if (!isRecord(value)) return null;
  if (typeof value.friendlyName !== "string" || value.friendlyName.length === 0 || value.friendlyName.length > 250) {
    return null;
  }
  if (typeof value.url !== "string" || value.url.length === 0) return null;
  if (value.type !== "HTTP") return null;
  if (typeof value.interval !== "number" || value.interval < 30) return null;
  if (typeof value.timeout !== "number" || value.timeout < 0 || value.timeout > 60) return null;
  if (typeof value.followRedirections !== "boolean") return null;
  if (typeof value.httpMethodType !== "string" || !HTTP_METHODS.has(value.httpMethodType)) return null;
  if (!Array.isArray(value.successHttpResponseCodes)) return null;
  if (value.successHttpResponseCodes.some((code) => typeof code !== "string")) return null;
  return value;
}

export function parseUpdateMonitorRequest(value) {
  return parseCreateMonitorRequest(value);
}

export function parseCreateMonitorResponse(value) {
  return parseMonitorIdentity(value);
}

export function parseUpdateMonitorResponse(value) {
  return parseMonitorIdentity(value);
}
