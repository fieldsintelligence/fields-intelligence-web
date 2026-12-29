import { pathToFileURL } from "node:url";
import {
  parseCreateMonitorRequest,
  parseCreateMonitorResponse,
  parseMonitorListResponse,
  parseUpdateMonitorRequest,
  parseUpdateMonitorResponse,
} from "./uptimerobot-schema.mjs";

const API = "https://api.uptimerobot.com/v3";
const INTERVAL = 300;
const TIMEOUT = 30;

export function desiredMonitors() {
  return [
    monitor("Public site", "https://fieldsintelligence.com/", true),
    monitor("Fields Chat", "https://chat.fieldsintelligence.com/", false),
    monitor("fi-auth installer (sh)", "https://fieldsintelligence.com/install/fi-auth.sh", true),
    monitor("fi-auth installer (ps1)", "https://fieldsintelligence.com/install/fi-auth.ps1", true),
    monitor("Gateway", "https://ai.fieldsintelligence.com/status/gateway", true),
    monitor("fields-core", "https://ai.fieldsintelligence.com/status/fields-core", true),
    monitor("fields-sec", "https://ai.fieldsintelligence.com/status/fields-sec", true),
    monitor("fields-aux", "https://ai.fieldsintelligence.com/status/fields-aux", true),
  ];
}

function monitor(friendlyName, url, followRedirections) {
  return {
    friendlyName,
    url,
    type: "HTTP",
    interval: INTERVAL,
    timeout: TIMEOUT,
    httpMethodType: "GET",
    followRedirections,
    successHttpResponseCodes: ["2xx", "3xx"],
  };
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

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function listMonitors(fetchImpl, key) {
  const monitors = [];
  let url = `${API}/monitors?limit=200`;
  while (url) {
    const response = await fetchImpl(url, { method: "GET", headers: headers(key, "list-monitors") });
    if (!response.ok) {
      const error = new Error(`list monitors failed with HTTP ${response.status}`);
      throw error;
    }
    const payload = parseMonitorListResponse(await readJson(response));
    if (!payload) throw new Error("list monitors returned an unexpected shape");
    monitors.push(...payload.data);
    url = payload.nextLink ?? "";
  }
  return monitors;
}

function findExisting(existing, wanted) {
  return (
    existing.find((monitor) => monitor.friendlyName === wanted.friendlyName) ??
    existing.find((monitor) => monitor.url === wanted.url) ??
    null
  );
}

function drifted(current, wanted) {
  return (
    current.friendlyName !== wanted.friendlyName ||
    current.url !== wanted.url ||
    Number(current.interval) !== wanted.interval ||
    String(current.type ?? "").toUpperCase() !== wanted.type ||
    current.followRedirections !== wanted.followRedirections ||
    String(current.httpMethodType ?? "GET").toUpperCase() !== wanted.httpMethodType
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
          const response = await fetchImpl(`${API}/monitors`, {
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
      if (drifted(current, monitor)) {
        write(`update ${monitor.friendlyName} ${monitor.url}`);
        if (!parseUpdateMonitorRequest(monitor)) {
          throw new Error(`update ${monitor.friendlyName} request shape is invalid`);
        }
        if (!dryRun) {
          const response = await fetchImpl(`${API}/monitors/${current.id}`, {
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
