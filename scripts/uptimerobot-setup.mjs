import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseCreateMonitorRequest,
  parseCreateMonitorResponse,
  parseMonitorListResponse,
  parseUpdateMonitorRequest,
  parseUpdateMonitorResponse,
} from "./uptimerobot-schema.mjs";
import { normalizeMonitorUrl } from "../lib/status/monitor-url.mjs";

const API_ORIGIN = "https://api.uptimerobot.com";
const API = `${API_ORIGIN}/v3`;
const INTERVAL = 300;
const TIMEOUT = 30;
const FETCH_TIMEOUT_MS = 8000;
const MAX_PAGES = 10;

const specs = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "lib", "status", "monitor-specs.json"), "utf8"),
);

export function desiredMonitors() {
  return specs.map((spec) => ({
    friendlyName: spec.name,
    url: spec.url,
    type: "HTTP",
    interval: INTERVAL,
    timeout: TIMEOUT,
    httpMethodType: "GET",
    followRedirections: spec.followRedirections,
    successHttpResponseCodes: spec.successHttpResponseCodes,
  }));
}

function redact(text, key) {
  if (!key) return String(text);
  return String(text).split(key).join("[redacted]");
}

function headers(key, command) {
  return {
    authorization: `Bearer ${key}`,
    accept: "application/json",
    "content-type": "application/json",
    "x-uptimerobot-client": "fields-intelligence-web",
    "x-uptimerobot-command": command,
  };
}

function request(fetchImpl, url, init) {
  return fetchImpl(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function nextPageUrl(nextLink) {
  if (!nextLink) return "";
  const url = new URL(nextLink, API_ORIGIN);
  if (url.origin !== API_ORIGIN) {
    throw new Error("list monitors nextLink is outside the UptimeRobot origin");
  }
  return url.href;
}

async function listMonitors(fetchImpl, key) {
  const monitors = [];
  let url = `${API}/monitors?limit=200`;
  let pages = 0;
  while (url) {
    pages += 1;
    if (pages > MAX_PAGES) throw new Error("list monitors exceeded the page limit");
    const response = await request(fetchImpl, url, { method: "GET", headers: headers(key, "list-monitors") });
    if (!response.ok) {
      throw new Error(`list monitors failed with HTTP ${response.status}`);
    }
    const payload = parseMonitorListResponse(await readJson(response));
    if (!payload) throw new Error("list monitors returned an unexpected shape");
    monitors.push(...payload.data);
    url = nextPageUrl(payload.nextLink);
  }
  return monitors;
}

function findExisting(existing, wanted) {
  const wantedUrl = normalizeMonitorUrl(wanted.url);
  const byUrl = existing.filter((monitor) => normalizeMonitorUrl(monitor.url) === wantedUrl);
  const byName = existing.filter((monitor) => monitor.friendlyName === wanted.friendlyName);
  if (byUrl.length > 1 || byName.length > 1) {
    throw new Error(`conflict for ${wanted.friendlyName}: more than one existing monitor matched`);
  }
  const urlMatch = byUrl[0] ?? null;
  const nameMatch = byName[0] ?? null;
  if (nameMatch && (!urlMatch || nameMatch.id !== urlMatch.id)) {
    throw new Error(`conflict for ${wanted.friendlyName}: name and URL match different monitors`);
  }
  return urlMatch;
}

function sameCodes(current, wanted) {
  if (!Array.isArray(current)) return true;
  return current.length === wanted.length && current.every((code, index) => code === wanted[index]);
}

function drifted(current, wanted) {
  return (
    current.friendlyName !== wanted.friendlyName ||
    normalizeMonitorUrl(current.url) !== normalizeMonitorUrl(wanted.url) ||
    Number(current.interval) !== wanted.interval ||
    String(current.type ?? "").toUpperCase() !== wanted.type ||
    current.followRedirections !== wanted.followRedirections ||
    String(current.httpMethodType ?? "GET").toUpperCase() !== wanted.httpMethodType ||
    (current.timeout !== undefined && Number(current.timeout) !== wanted.timeout) ||
    !sameCodes(current.successHttpResponseCodes, wanted.successHttpResponseCodes)
  );
}

export async function runSetup({ env, argv, fetch: fetchImpl, log, error }) {
  const key = typeof env.UPTIMEROBOT_MAIN_KEY === "string" ? env.UPTIMEROBOT_MAIN_KEY.trim() : "";
  const dryRun = argv.includes("--dry-run");
  const write = (line) => log(redact(line, key));
  const fail = (line) => error(redact(line, key));

  if (!key) {
    fail("UPTIMEROBOT_MAIN_KEY is not set. Export the Main API key and retry.");
    return { ok: false };
  }

  try {
    const existing = await listMonitors(fetchImpl, key);
    const wanted = desiredMonitors();
    for (const monitor of wanted) {
      const current = findExisting(existing, monitor);
      if (!current) {
        write(`create ${monitor.friendlyName} ${monitor.url}`);
        if (!parseCreateMonitorRequest(monitor)) {
          throw new Error(`create ${monitor.friendlyName} request shape is invalid`);
        }
        if (!dryRun) {
          const response = await request(fetchImpl, `${API}/monitors`, {
            method: "POST",
            headers: headers(key, "create-monitor"),
            body: JSON.stringify(monitor),
          });
          if (!response.ok) throw new Error(`create ${monitor.friendlyName} failed with HTTP ${response.status}`);
          if (!parseCreateMonitorResponse(await readJson(response))) {
            throw new Error(`create ${monitor.friendlyName} returned an unexpected shape`);
          }
        }
        continue;
      }
      if (current.status === "PAUSED") write(`paused ${monitor.friendlyName}`);
      if (drifted(current, monitor)) {
        write(`update ${monitor.friendlyName} ${monitor.url}`);
        if (!parseUpdateMonitorRequest(monitor)) {
          throw new Error(`update ${monitor.friendlyName} request shape is invalid`);
        }
        if (!dryRun) {
          const response = await request(fetchImpl, `${API}/monitors/${current.id}`, {
            method: "PATCH",
            headers: headers(key, "update-monitor"),
            body: JSON.stringify(monitor),
          });
          if (!response.ok) throw new Error(`update ${monitor.friendlyName} failed with HTTP ${response.status}`);
          if (!parseUpdateMonitorResponse(await readJson(response))) {
            throw new Error(`update ${monitor.friendlyName} returned an unexpected shape`);
          }
        }
        continue;
      }
      write(`keep ${monitor.friendlyName}`);
    }
    return { ok: true };
  } catch (caught) {
    fail(caught instanceof Error ? caught.message : "setup failed");
    return { ok: false };
  }
}

const isDirect =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  const result = await runSetup({
    env: process.env,
    argv: process.argv.slice(2),
    fetch,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  });
  if (!result.ok) process.exitCode = 1;
}
