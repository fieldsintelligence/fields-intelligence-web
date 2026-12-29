import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { importRepo } from "./support/blog-render.mjs";

// #104 W2/W3. Status page copy, footer link, and a mocked payload render.
// Test Engineer owns the browser e2e check.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const { fixturePageModel } = await importRepo("lib/status/fixture.ts");
const { StatusBoard } = await importRepo("components/StatusBoard.tsx");

const MODEL_LINE =
  "For models, the number is the gw1 health route's probe time, not inference speed.";

test("footer Status link is the absolute /status URL", () => {
  const site = read("lib/site.ts");
  assert.match(site, /\{\s*href:\s*`\$\{site\.url\}\/status`,\s*label:\s*"Status"\s*\}/);
  assert.match(read("components/Footer.tsx"), /\bfooterNav\b/);
});

test("blog host leaves /status on this origin", () => {
  assert.match(read("proxy.ts"), /PASSTHROUGH_EXACT = new Set\(\[[^\]]*\/status/);
});

test("status page states the model latency line and refreshes from /api/status", () => {
  const board = read("components/StatusBoard.tsx");
  const page = read("app/status/page.tsx");
  assert.ok(page.includes("Status") || board.includes("Status"));
  assert.ok(board.includes(MODEL_LINE), "missing the model latency explanation");
  assert.ok(board.includes("/api/status"), "board does not fetch /api/status");
  assert.ok(board.includes("60000") || board.includes("60_000"), "board does not refresh every 60 s");
  assert.ok(board.includes("Last checked"), "board does not show Last checked");
});

function visibleText(html: string): string {
  return html
    .replace(/<span class="sr-only">[\s\S]*?<\/span>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ");
}

function latencyParagraph(html: string, ms: number): { className: string; inner: string } {
  const match = html.match(new RegExp(`<p class="([^"]*)">\\s*${ms} ms([\\s\\S]*?)</p>`));
  assert.ok(match, `missing latency paragraph for ${ms} ms`);
  return { className: match[1], inner: match[2] };
}

test("latency figure is bold number and ms, with no visible bucket text", () => {
  const model = fixturePageModel();
  const samples = [
    [86, "text-[#14532d]", "fast"],
    [279, "text-[#c2410c]", "moderate"],
    [1027, "text-[#7f1d1d]", "slow"],
  ] as const;
  for (const [ms, className, bucket] of samples) {
    const next = {
      ...model,
      monitors: model.monitors.map((monitor: { averageResponseMs: number | null }, index: number) =>
        index === 0 ? { ...monitor, averageResponseMs: ms } : monitor,
      ),
    };
    const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: next }));
    const visible = visibleText(html);
    const latency = latencyParagraph(html, ms);
    assert.ok(visible.includes(`${ms} ms`), `visible text is missing ${ms} ms`);
    assert.equal(visible.includes("Under 100 ms"), false, "visible bucket text Under 100 ms");
    assert.equal(visible.includes("Under 300 ms"), false, "visible bucket text Under 300 ms");
    assert.equal(visible.includes("300 ms or slower"), false, "visible bucket text 300 ms or slower");
    assert.equal(visible.includes("·"), false, "visible latency still includes a bucket separator");
    assert.ok(latency.className.includes("font-bold"), `${ms} ms is not bold`);
    assert.ok(latency.className.includes("text-lg"), `${ms} ms is not one type-scale step above the service name`);
    assert.ok(latency.className.includes(className), `${ms} ms did not use ${className}`);
    assert.match(latency.inner, new RegExp(`class="sr-only"[^>]*>\\s*${bucket}`));
  }
  const moderate = {
    ...model,
    monitors: model.monitors.map((monitor: { averageResponseMs: number | null }, index: number) =>
      index === 0 ? { ...monitor, averageResponseMs: 279 } : monitor,
    ),
  };
  const moderateHtml = renderToStaticMarkup(React.createElement(StatusBoard, { initial: moderate }));
  assert.equal(moderateHtml.includes("text-[#713f12]"), false, "100–299 ms still uses the yellow class");
});

test("latency colors change at 100 ms and 300 ms", () => {
  const model = fixturePageModel();
  const samples = [
    [99, "text-[#14532d]"],
    [100, "text-[#c2410c]"],
    [299, "text-[#c2410c]"],
    [300, "text-[#7f1d1d]"],
  ] as const;
  for (const [ms, className] of samples) {
    const next = {
      ...model,
      monitors: model.monitors.map((monitor: { averageResponseMs: number | null }, index: number) =>
        index === 0 ? { ...monitor, averageResponseMs: ms } : monitor,
      ),
    };
    const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: next }));
    assert.ok(html.includes(`${ms} ms`), `missing ${ms} ms`);
    assert.ok(html.includes(className), `${ms} ms did not use ${className}`);
  }
});

test("an unknown model state has its own label and neutral style", () => {
  const model = fixturePageModel();
  const next = {
    ...model,
    stale: true,
    monitors: model.monitors.map((monitor: { name: string; state: string }) =>
      monitor.name === "fields-sec" ? { ...monitor, state: "unknown" } : monitor,
    ),
  };
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: next }));
  assert.ok(html.includes("Unknown"), "unknown state is missing its text label");
  assert.ok(html.includes("border-[#57534e]"), "unknown state is missing its neutral style");
  assert.equal(html.includes("Standby"), false);
});

test("mocked /api/status payload renders eight labeled rows", () => {
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ");
  for (const name of [
    "Public site",
    "Fields Chat",
    "fi-auth installer (sh)",
    "fi-auth installer (ps1)",
    "Gateway",
    "fields-core",
    "fields-sec",
    "fields-aux",
  ]) {
    assert.ok(text.includes(name), `missing row ${name}`);
  }
  assert.ok(text.includes("Up"), "missing Up label");
  assert.ok(text.includes("Down"), "missing Down label");
  assert.ok(text.includes("Standby"), "missing Standby label");
  assert.ok(text.includes("Last checked"), "missing Last checked");
  assert.ok(text.includes(MODEL_LINE), "missing model latency line");
  assert.ok(text.includes("fixture") || text.includes("Preview data"), "fixture source is not labeled");
  const rows = html.match(/data-monitor-row/g) ?? [];
  assert.equal(rows.length, 8);
  assert.equal(html.includes("tabindex"), false, "daily bars should not add a tab stop per day");
  assert.match(html, /title="\d{4}-\d{2}-\d{2}: /);
});

const BUILT_HOME = join(ROOT, ".next", "server", "app", "index.html");
const BUILT_STATUS = join(ROOT, ".next", "server", "app", "status");
const skipWithoutBuild =
  (!existsSync(BUILT_HOME) || !existsSync(BUILT_STATUS)) &&
  process.env.CI !== "true" &&
  "no .next build output (run `npm run build` first)";

test("built homepage footer links to Status, and the /status route is built", { skip: skipWithoutBuild }, () => {
  assert.ok(existsSync(BUILT_HOME) && existsSync(BUILT_STATUS), "CI=true but the status build output is missing");
  const html = readFileSync(BUILT_HOME, "utf8");
  const footer = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
  assert.match(footer, /href="https:\/\/fieldsintelligence\.com\/status"/);
  assert.match(footer, />Status</);
});
