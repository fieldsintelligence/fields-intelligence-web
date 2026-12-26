import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// #58. The 404 page must emit only noindex. Layout index,follow must not
// appear beside Next's injected noindex tag.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOT_FOUND = join(ROOT, ".next", "server", "app", "_not-found.html");
const HOME = join(ROOT, ".next", "server", "app", "index.html");
const IN_CI = process.env.CI === "true";
const HAS_BUILD = existsSync(NOT_FOUND) && existsSync(HOME);
const skipWithoutBuild = !HAS_BUILD && !IN_CI && "no .next build output (run `npm run build` first)";

function robotsTags(html: string): string[] {
  return [...html.matchAll(/<meta\b[^>]*\bname="robots"[^>]*>/g)].map((match) => {
    const content = /\bcontent="([^"]*)"/.exec(match[0]);
    return content?.[1] ?? "";
  });
}

test("source: root layout does not force index,follow onto the 404 page", () => {
  const layout = readFileSync(join(ROOT, "app", "layout.tsx"), "utf8");
  assert.equal(
    /robots\s*:\s*\{[\s\S]*index:\s*true/.test(layout),
    false,
    "app/layout.tsx still sets robots index:true, which 404 inherits beside noindex",
  );
});

test("built 404 emits only noindex robots tags", { skip: skipWithoutBuild }, () => {
  assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
  const tags = robotsTags(readFileSync(NOT_FOUND, "utf8"));
  assert.deepEqual(tags, ["noindex"], `404 robots tags are ${JSON.stringify(tags)}`);
});

test("built homepage still allows indexing", { skip: skipWithoutBuild }, () => {
  assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
  const tags = robotsTags(readFileSync(HOME, "utf8"));
  assert.ok(
    tags.some((value) => /\bindex\b/.test(value) && !/\bnoindex\b/.test(value)),
    `homepage robots tags are ${JSON.stringify(tags)}`,
  );
});
