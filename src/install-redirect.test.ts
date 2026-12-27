import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-ignore -- untyped .mjs test helper
import { importRepo } from "./support/blog-render.mjs";

// #97 / Windows installer. /install/fi-token.sh and /install/fi-token.ps1 are
// 307s to the fi-token installers on GitHub so fieldsintelligence/fi-token
// stays the single source of truth.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INSTALLERS = [
  {
    source: "/install/fi-token.sh",
    destination: "https://raw.githubusercontent.com/fieldsintelligence/fi-token/main/install.sh",
  },
  {
    source: "/install/fi-token.ps1",
    destination: "https://raw.githubusercontent.com/fieldsintelligence/fi-token/main/install.ps1",
  },
] as const;
const MANIFEST = join(ROOT, ".next", "routes-manifest.json");
const IN_CI = process.env.CI === "true";
const HAS_MANIFEST = existsSync(MANIFEST);
const skipWithoutBuild = !HAS_MANIFEST && !IN_CI && "no .next build output (run `npm run build` first)";

type RedirectRule = {
  source?: string;
  destination?: string;
  permanent?: boolean;
  statusCode?: number;
};

type NextConfigModule = {
  default: {
    redirects?: () => Promise<RedirectRule[]> | RedirectRule[];
  };
};

const nextConfig = ((await importRepo("next.config.ts")) as NextConfigModule).default;
const { NextRequest } = await import("next/server");
const { proxy } = await importRepo("proxy.ts");
const { site } = await importRepo("lib/site.ts");

test("next.config.ts redirects fi-token installers with permanent: false", async () => {
  assert.equal(typeof nextConfig.redirects, "function", "next.config.ts must define redirects()");
  const rules = await nextConfig.redirects!();
  for (const installer of INSTALLERS) {
    const rule = rules.find((entry) => entry.source === installer.source);
    assert.ok(rule, `redirects() is missing ${installer.source}`);
    assert.equal(rule.destination, installer.destination);
    assert.equal(rule.permanent, false);
  }
});

test("proxy.ts does not intercept fi-token installer paths", () => {
  for (const installer of INSTALLERS) {
    for (const host of [site.domain as string, `www.${site.domain as string}`, site.blogHost as string, "localhost"]) {
      const request = new NextRequest(`https://${host}${installer.source}`, { headers: { host } });
      const response = proxy(request);
      assert.equal(response.headers.get("location"), null, `${host} ${installer.source}`);
      assert.equal(response.headers.get("x-middleware-rewrite"), null, `${host} ${installer.source}`);
      assert.equal(response.status, 200, `${host} ${installer.source}`);
    }
  }
});

test("vercel.json does not rewrite or redirect fi-token installer paths", () => {
  const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as {
    redirects?: unknown;
    rewrites?: unknown;
    routes?: Array<{ src?: string; dest?: string; status?: number }>;
  };
  assert.equal(vercel.redirects, undefined, "vercel.json must not add redirects");
  assert.equal(vercel.rewrites, undefined, "vercel.json must not add rewrites");
  for (const installer of INSTALLERS) {
    for (const route of vercel.routes ?? []) {
      if (route.src == null) continue;
      const matches = new RegExp(route.src).test(installer.source);
      assert.equal(route.dest, undefined, `vercel.json route ${route.src} must not set dest`);
      assert.equal(route.status, undefined, `vercel.json route ${route.src} must not set status`);
      if (matches) {
        assert.equal(
          (route as { continue?: boolean }).continue,
          true,
          `vercel.json route ${route.src} matches ${installer.source} and must continue`,
        );
      }
    }
  }
});

test(
  "built routes-manifest.json records the fi-token installer 307s",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_MANIFEST, "CI=true but .next/routes-manifest.json is missing: run `npm run build` before `npm test`");
    const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { redirects?: RedirectRule[] };
    for (const installer of INSTALLERS) {
      const rule = (manifest.redirects ?? []).find((entry) => entry.source === installer.source);
      assert.ok(rule, `routes-manifest.json is missing ${installer.source}`);
      assert.equal(rule.destination, installer.destination);
      assert.equal(rule.statusCode, 307);
    }
  },
);
