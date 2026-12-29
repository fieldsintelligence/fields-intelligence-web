import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// #104 W4. The browser bundle must not contain the UptimeRobot key name or a
// key-shaped value. CI builds before npm test.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATIC_DIR = join(ROOT, ".next", "static");
const IN_CI = process.env.CI === "true";
const HAS_BUILD = existsSync(STATIC_DIR);
const skipWithoutBuild = !HAS_BUILD && !IN_CI && "no .next build output (run `npm run build` first)";

const KEY_NAME = /UPTIMEROBOT_(?:API|MAIN)_KEY|NEXT_PUBLIC_UPTIMEROBOT/;
// Invented and historical UptimeRobot key shapes: u123456-…, ur123456-…, m123456-…
const KEY_VALUE = /\b(?:ur|u|m)\d{4,}-[A-Za-z0-9_-]{8,}\b/;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(abs));
    else out.push(abs);
  }
  return out;
}

test("client source does not read UptimeRobot keys", () => {
  const clientFiles = [
    "components/StatusBoard.tsx",
    "app/status/page.tsx",
  ];
  for (const rel of clientFiles) {
    const abs = join(ROOT, rel);
    assert.ok(existsSync(abs), `${rel} is missing`);
    const src = readFileSync(abs, "utf8");
    assert.equal(KEY_NAME.test(src), false, `${rel} mentions an UptimeRobot key`);
    assert.equal(src.includes("NEXT_PUBLIC_"), false, `${rel} uses a NEXT_PUBLIC_ prefix`);
  }
});

test(
  "client bundle does not contain UPTIMEROBOT_API_KEY or a key-shaped value",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next/static is missing");
    const hits: string[] = [];
    for (const abs of walk(STATIC_DIR)) {
      if (!/\.(?:js|css|html|txt|json)$/.test(abs)) continue;
      const text = readFileSync(abs, "utf8");
      if (KEY_NAME.test(text) || KEY_VALUE.test(text)) hits.push(relative(ROOT, abs));
    }
    assert.deepEqual(hits, []);
  },
);
