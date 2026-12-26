import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AUDIT = join(ROOT, ".github", "workflows", "pr-audit.yml");
const NPMRC = join(ROOT, ".npmrc");
const CODEOWNERS = join(ROOT, ".github", "CODEOWNERS");

const REQUIRED_AUDIT_PATHS = [
  "package.json",
  "package-lock.json",
  ".npmrc",
  ".github/workflows/**",
  "scripts/check-github-advisories.mjs",
  ".github/advisory-exceptions.yml",
  "src/github-advisories.test.ts",
  "src/next-lockfile.test.ts",
  "src/react-lockfile.test.ts",
  "src/node24-ci.test.ts",
];

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

test("pr-audit.yml skips docs-only PRs and still runs on dependency and workflow changes", () => {
  const workflow = parse(readFileSync(AUDIT, "utf8")) as Rec;
  const on = workflow.on;
  assert.ok(isRec(on), "pr-audit.yml on: must be a mapping");
  const pull = on.pull_request;
  assert.ok(isRec(pull), "pr-audit.yml must keep the pull_request trigger");
  const paths = pull.paths;
  assert.ok(Array.isArray(paths), "pr-audit.yml must set pull_request.paths");
  for (const path of REQUIRED_AUDIT_PATHS) {
    assert.ok(paths.includes(path), `pr-audit.yml paths filter is missing ${path}`);
  }
  assert.equal(
    paths.some((path) => path === "**" || path === "**/*" || path === "*.md" || path === "docs/**" || path === "README.md"),
    false,
    "docs-only paths must not trigger pr-audit",
  );
});

test("pr-audit.yml has a weekly schedule so new advisories fail with no open PR", () => {
  const workflow = parse(readFileSync(AUDIT, "utf8")) as Rec;
  const on = workflow.on;
  assert.ok(isRec(on));
  const schedule = on.schedule;
  assert.ok(Array.isArray(schedule) && schedule.length > 0, "pr-audit.yml must run on a weekly schedule");
  const cron = isRec(schedule[0]) ? String(schedule[0].cron ?? "") : "";
  assert.match(cron, /^\S+\s+\S+\s+\*\s+\*\s+[0-6]$/);
});

test("package.json pins packageManager to npm@11.19.1 and keeps the Node 24 engines floor", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    packageManager?: string;
    engines?: { node?: string };
  };
  assert.equal(pkg.packageManager, "npm@11.19.1");
  assert.equal(pkg.engines?.node, ">=24.22.1 <25");
  const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")) as {
    packages?: Record<string, { engines?: { node?: string } }>;
  };
  assert.equal(lock.packages?.[""]?.engines?.node, ">=24.22.1 <25");
});

test("npm 11 install-scripts policy denies unrs-resolver@1.12.2 postinstall", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    allowScripts?: Record<string, boolean>;
  };
  assert.equal(pkg.allowScripts?.["unrs-resolver@1.12.2"] ?? pkg.allowScripts?.["unrs-resolver"], false);
  assert.ok(existsSync(NPMRC), ".npmrc is missing");
  const npmrc = readFileSync(NPMRC, "utf8");
  assert.match(npmrc, /^strict-allow-scripts\s*=\s*true\s*$/m);
  const docs = [
    readFileSync(join(ROOT, "README.md"), "utf8"),
    existsSync(join(ROOT, "docs", "npm-install-scripts.md"))
      ? readFileSync(join(ROOT, "docs", "npm-install-scripts.md"), "utf8")
      : "",
    readFileSync(join(ROOT, "AGENTS.md"), "utf8"),
  ].join("\n");
  assert.match(docs, /unrs-resolver@1\.12\.2/);
  assert.match(docs, /deny|denied|false/i);
});

test("CODEOWNERS covers .github/ with the repository owners", () => {
  assert.ok(existsSync(CODEOWNERS), ".github/CODEOWNERS is missing");
  const text = readFileSync(CODEOWNERS, "utf8");
  assert.match(text, /^\.github\/\s+@zfields\s+@zakoverflow\s*$/m);
});

test("rollback path documents a manual older-tag production redeploy", () => {
  const text = [
    readFileSync(join(ROOT, "README.md"), "utf8"),
    readFileSync(join(ROOT, "AGENTS.md"), "utf8"),
    existsSync(join(ROOT, "docs", "deploy.md")) ? readFileSync(join(ROOT, "docs", "deploy.md"), "utf8") : "",
  ].join("\n");
  assert.match(text, /rollback/i);
  assert.match(text, /older(?:\s+\w+)?\s+tag/i);
});
