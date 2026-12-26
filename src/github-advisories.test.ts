import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "check-github-advisories.mjs");
const EXCEPTIONS = join(ROOT, ".github", "advisory-exceptions.yml");
const FIXTURES = join(ROOT, "src", "fixtures", "advisories");

type Advisory = {
  ghsa_id: string;
  severity: string;
  summary?: string;
};

type GateResult = {
  ok: boolean;
  failures: string[];
  warnings: string[];
};

type GateModule = {
  checkAdvisories: (options: {
    packageJsonPath: string;
    lockfilePath: string;
    exceptionsPath: string;
    fetchAdvisories: (name: string, version: string) => Promise<Advisory[]>;
    now?: Date;
  }) => Promise<GateResult>;
};

async function loadGate(): Promise<GateModule> {
  assert.ok(existsSync(SCRIPT), "scripts/check-github-advisories.mjs is missing");
  return (await import(SCRIPT)) as GateModule;
}

function fixture(name: string): { packageJsonPath: string; lockfilePath: string } {
  return {
    packageJsonPath: join(FIXTURES, name, "package.json"),
    lockfilePath: join(FIXTURES, name, "package-lock.json"),
  };
}

const GHSA_2464: Advisory = {
  ghsa_id: "GHSA-2464-fhr4-w9xw",
  severity: "critical",
  summary: "Next.js Image Optimization API RCE",
};

test("fixture lockfile with next 16.4.0 fails the gate on GHSA-2464-fhr4-w9xw", async () => {
  const gate = await loadGate();
  const paths = fixture("next-16.4.0");
  const result = await gate.checkAdvisories({
    ...paths,
    exceptionsPath: join(FIXTURES, "empty-exceptions.yml"),
    fetchAdvisories: async (name, version) => {
      assert.equal(name, "next");
      assert.equal(version, "16.4.0");
      return [GHSA_2464];
    },
    now: new Date("2026-12-26T00:00:00Z"),
  });
  assert.equal(result.ok, false);
  assert.ok(
    result.failures.some((failure) => failure.includes("GHSA-2464-fhr4-w9xw")),
    result.failures.join("\n"),
  );
});

test("fixture with next 16.4.2 passes the gate", async () => {
  const gate = await loadGate();
  const paths = fixture("next-16.4.2");
  const result = await gate.checkAdvisories({
    ...paths,
    exceptionsPath: join(FIXTURES, "empty-exceptions.yml"),
    fetchAdvisories: async (name, version) => {
      assert.equal(name, "next");
      assert.equal(version, "16.4.2");
      return [
        {
          ghsa_id: "GHSA-f3mh-rxg3-f5g2",
          severity: "medium",
          summary: "moderate advisory is a warning",
        },
      ];
    },
    now: new Date("2026-12-26T00:00:00Z"),
  });
  assert.equal(result.ok, true, result.failures.join("\n"));
  assert.ok(result.warnings.some((warning) => warning.includes("GHSA-f3mh-rxg3-f5g2")));
});

test("an expired exception fails the gate", async () => {
  const gate = await loadGate();
  const paths = fixture("next-16.4.0");
  const result = await gate.checkAdvisories({
    ...paths,
    exceptionsPath: join(FIXTURES, "expired-exceptions.yml"),
    fetchAdvisories: async () => [GHSA_2464],
    now: new Date("2026-12-26T00:00:00Z"),
  });
  assert.equal(result.ok, false);
  assert.ok(
    result.failures.some((failure) => /expir/i.test(failure) && failure.includes("GHSA-2464-fhr4-w9xw")),
    result.failures.join("\n"),
  );
});

test("an unexpired exception allows a high advisory through", async () => {
  const gate = await loadGate();
  const dir = mkdtempSync(join(tmpdir(), "ghsa-"));
  mkdirSync(dir, { recursive: true });
  const exceptionsPath = join(dir, "exceptions.yml");
  writeFileSync(
    exceptionsPath,
    "exceptions:\n  - id: GHSA-2464-fhr4-w9xw\n    reason: fixture hold\n    expires: 2027-01-01\n",
  );
  const result = await gate.checkAdvisories({
    ...fixture("next-16.4.0"),
    exceptionsPath,
    fetchAdvisories: async () => [GHSA_2464],
    now: new Date("2026-12-26T00:00:00Z"),
  });
  assert.equal(result.ok, true, result.failures.join("\n"));
});

test("the repo exceptions file lists one advisory ID per entry with reason and expiry", () => {
  assert.ok(existsSync(EXCEPTIONS), ".github/advisory-exceptions.yml is missing");
  const parsed = parse(readFileSync(EXCEPTIONS, "utf8")) as { exceptions?: unknown };
  assert.ok(Array.isArray(parsed.exceptions), "exceptions must be a list");
  for (const entry of parsed.exceptions) {
    assert.equal(typeof entry, "object");
    const row = entry as { id?: unknown; reason?: unknown; expires?: unknown };
    assert.match(String(row.id), /^GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/);
    assert.ok(String(row.reason ?? "").trim().length > 0, `${row.id} is missing a reason`);
    assert.match(String(row.expires), /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("pr-audit.yml runs the advisory gate with the default GITHUB_TOKEN", () => {
  const workflow = readFileSync(join(ROOT, ".github", "workflows", "pr-audit.yml"), "utf8");
  assert.match(workflow, /scripts\/check-github-advisories\.mjs/);
  assert.match(workflow, /GITHUB_TOKEN:\s*\$\{\{\s*(?:secrets\.)?GITHUB_TOKEN\s*\}\}/);
  const runScripts = [...workflow.matchAll(/^\s+run:\s*(.*)$/gm)].map((match) => match[1] ?? "");
  assert.equal(
    runScripts.some((script) => /\$\{\{\s*secrets\.GITHUB_TOKEN/.test(script)),
    false,
  );
});
