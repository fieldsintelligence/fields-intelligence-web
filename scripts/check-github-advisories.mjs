import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_EXCEPTIONS = join(ROOT, ".github", "advisory-exceptions.yml");
const API = "https://api.github.com/advisories";

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function lockedVersion(lockfile, name) {
  const entry = lockfile.packages?.[`node_modules/${name}`];
  if (!entry || typeof entry.version !== "string") {
    throw new Error(`package-lock.json has no locked version for direct dependency ${name}`);
  }
  return entry.version;
}

function normalizeSeverity(severity) {
  const value = String(severity ?? "").toLowerCase();
  if (value === "medium") return "moderate";
  return value;
}

function parseExceptions(path) {
  const parsed = parse(readFileSync(path, "utf8")) ?? {};
  const rows = Array.isArray(parsed.exceptions) ? parsed.exceptions : [];
  return rows.map((row) => ({
    id: String(row?.id ?? ""),
    reason: String(row?.reason ?? ""),
    expires: String(row?.expires ?? ""),
  }));
}

function dateOnly(value) {
  return value.toISOString().slice(0, 10);
}

export async function fetchGitHubAdvisories(name, version, { token = process.env.GITHUB_TOKEN, fetchImpl = fetch } = {}) {
  const advisories = [];
  let url = `${API}?ecosystem=npm&affects=${encodeURIComponent(`${name}@${version}`)}&per_page=100`;
  while (url) {
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "fields-intelligence-web-advisory-gate",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetchImpl(url, { headers });
    if (!response.ok) {
      throw new Error(`GitHub Advisory Database request failed (${response.status}) for ${name}@${version}`);
    }
    const page = await response.json();
    if (!Array.isArray(page)) {
      throw new Error(`GitHub Advisory Database returned a non-list payload for ${name}@${version}`);
    }
    advisories.push(...page);
    const link = response.headers.get("link") ?? "";
    const next = /<([^>]+)>;\s*rel="next"/.exec(link);
    url = next?.[1] ?? "";
  }
  return advisories;
}

export async function checkAdvisories({
  packageJsonPath = join(ROOT, "package.json"),
  lockfilePath = join(ROOT, "package-lock.json"),
  exceptionsPath = DEFAULT_EXCEPTIONS,
  fetchAdvisories = fetchGitHubAdvisories,
  now = new Date(),
} = {}) {
  const manifest = readJson(packageJsonPath);
  const lockfile = readJson(lockfilePath);
  const direct = Object.keys(manifest.dependencies ?? {});
  const exceptions = parseExceptions(exceptionsPath);
  const today = dateOnly(now);
  const failures = [];
  const warnings = [];
  const activeExceptions = new Map();

  for (const exception of exceptions) {
    if (!/^GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/.test(exception.id)) {
      failures.push(`exception ${exception.id || "(missing id)"} is not a GHSA advisory ID`);
      continue;
    }
    if (!exception.reason.trim()) failures.push(`exception ${exception.id} is missing a reason`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exception.expires)) {
      failures.push(`exception ${exception.id} is missing an expiry date (YYYY-MM-DD)`);
      continue;
    }
    if (exception.expires < today) {
      failures.push(`exception ${exception.id} expired on ${exception.expires}`);
      continue;
    }
    activeExceptions.set(exception.id, exception);
  }

  for (const name of direct) {
    const version = lockedVersion(lockfile, name);
    const advisories = await fetchAdvisories(name, version);
    for (const advisory of advisories) {
      const id = String(advisory.ghsa_id ?? advisory.ghsaId ?? "");
      const severity = normalizeSeverity(advisory.severity);
      const label = `${id} (${severity}) on ${name}@${version}`;
      if (activeExceptions.has(id)) {
        warnings.push(`exception in effect for ${label}: ${activeExceptions.get(id).reason}`);
        continue;
      }
      if (severity === "high" || severity === "critical") {
        failures.push(`${label} fails the advisory gate`);
      } else if (severity === "moderate") {
        warnings.push(`${label} is a warning`);
      }
    }
  }

  return { ok: failures.length === 0, failures, warnings };
}

async function main() {
  const result = await checkAdvisories();
  for (const warning of result.warnings) console.warn(`warning: ${warning}`);
  for (const failure of result.failures) console.error(`error: ${failure}`);
  if (!result.ok) {
    console.error(`GitHub Advisory Database gate failed with ${result.failures.length} error(s).`);
    process.exit(1);
  }
  console.log("GitHub Advisory Database gate passed.");
}

const invokedDirectly =
  Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
