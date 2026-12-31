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

const MODEL_LINE = "For models, latency is unrelated to inference speed.";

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
  assert.match(
    board,
    /as of the \\"last checked\\" time/,
    "history paragraph 2 quotes are not escaped in the StatusBoard source",
  );
  assert.ok(board.includes("/api/status"), "board does not fetch /api/status");
  assert.ok(board.includes("60000") || board.includes("60_000"), "board does not refresh every 60 s");
  assert.ok(board.includes("Checked:"), "board does not show the per-monitor Checked: label");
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
    [86, "text-[#22c55e]", "fast"],
    [410, "text-[#f97316]", "moderate"],
    [1027, "text-[#ef4444]", "slow"],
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
    assert.equal(latency.inner.includes("·"), false, "latency paragraph still includes a bucket separator");
    const latencyVisible = visibleText(`<p>${ms} ms${latency.inner}</p>`);
    assert.equal(latencyVisible.includes("·"), false, "visible latency still includes a bucket separator");
    assert.ok(latency.className.includes("font-bold"), `${ms} ms is not bold`);
    assert.ok(latency.className.includes("text-2xl"), `${ms} ms is not 24px`);
    assert.ok(latency.className.includes(className), `${ms} ms did not use ${className}`);
    assert.match(latency.inner, new RegExp(`class="sr-only"[^>]*>\\s*${bucket}`));
  }
  const moderate = {
    ...model,
    monitors: model.monitors.map((monitor: { averageResponseMs: number | null }, index: number) =>
      index === 0 ? { ...monitor, averageResponseMs: 410 } : monitor,
    ),
  };
  const moderateHtml = renderToStaticMarkup(React.createElement(StatusBoard, { initial: moderate }));
  assert.equal(moderateHtml.includes("text-[#713f12]"), false, "300–500 ms still uses the yellow class");
  assert.equal(moderateHtml.includes("text-[#14532d]"), false, "300–500 ms still uses the old green class");
  assert.equal(moderateHtml.includes("text-[#c2410c]"), false, "300–500 ms still uses the old orange class");
  assert.equal(moderateHtml.includes("text-[#7f1d1d]"), false, "300–500 ms still uses the old red class");
});

test("latency colors change at 300 ms and 500 ms", () => {
  const model = fixturePageModel();
  const samples = [
    [0, "text-[#22c55e]", "fast"],
    [299, "text-[#22c55e]", "fast"],
    [300, "text-[#f97316]", "moderate"],
    [500, "text-[#f97316]", "moderate"],
    [501, "text-[#ef4444]", "slow"],
  ] as const;
  for (const [ms, className, bucket] of samples) {
    const next = {
      ...model,
      monitors: model.monitors.map((monitor: { averageResponseMs: number | null }, index: number) =>
        index === 0 ? { ...monitor, averageResponseMs: ms } : monitor,
      ),
    };
    const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: next }));
    const latency = latencyParagraph(html, ms);
    assert.ok(html.includes(`${ms} ms`), `missing ${ms} ms`);
    assert.ok(latency.className.includes(className), `${ms} ms did not use ${className}`);
    assert.match(latency.inner, new RegExp(`class="sr-only"[^>]*>\\s*${bucket}`));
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

test("no-data bars keep row length with a transparent fill, thin outline, and No data text", () => {
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const noData = html.match(/<span[^>]*title="[^"]*No data"[^>]*>/g) ?? [];
  assert.ok(noData.length > 0, "fixture page is missing no-data bars");
  for (const tag of noData) {
    assert.match(tag, /bg-transparent/, `no-data bar is not transparent: ${tag}`);
    assert.match(tag, /border/, `no-data bar is missing a thin outline: ${tag}`);
    assert.equal(tag.includes("bg-[#4b5563]"), false, `no-data bar still uses the old grey fill: ${tag}`);
  }
  assert.match(html, /No data/);
  const board = read("components/StatusBoard.tsx");
  assert.match(board, /No data/);
});

test("daily bar rows never scroll sideways", () => {
  // A 1px rounding overflow showed a horizontal scrollbar under the 90 bars.
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const rows = html.match(/<ol[^>]*aria-label="Daily uptime"[^>]*>/g) ?? [];
  assert.ok(rows.length > 0, "fixture page is missing daily bar rows");
  for (const tag of rows) {
    assert.match(tag, /overflow-hidden/, `bar row can scroll: ${tag}`);
    assert.equal(/overflow-(x-|y-)?(auto|scroll)/.test(tag), false, `bar row can scroll: ${tag}`);
  }
});

test("status dots are 14 to 16 px and standby uses a light grey with a darker ring", () => {
  const board = read("components/StatusBoard.tsx");
  assert.match(board, /h-4 w-4|h-\[1[4-6]px\] w-\[1[4-6]px\]/, "status dot is not 14-16px");
  assert.equal(board.includes("h-3 w-3"), false, "status dot is still 12px");
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  assert.ok(html.includes("Standby"), "Standby text label is missing");
  assert.ok(html.includes("bg-[#d1d5db]"), "standby dot is missing the light grey fill");
  assert.ok(html.includes("#9ca3af"), "standby dot is missing the darker ring");
  assert.equal(html.includes("bg-[#4b5563]"), false, "standby still uses the old dark grey");
  assert.match(html, /h-4 w-4|h-\[1[4-6]px\]/);
});

test("standby history bars render as up green", () => {
  const model = fixturePageModel();
  const html = String(renderToStaticMarkup(React.createElement(StatusBoard, { initial: model })));
  const rows = html.split("data-monitor-row");
  const standbyRow = rows.find((row: string) => row.includes("fields-sec") && row.includes("Standby"));
  assert.ok(standbyRow, "standby row is missing");
  const bars = standbyRow.match(/<span[^>]*title="[^"]*100%"[^>]*>/g) ?? [];
  assert.equal(bars.length, 90, "standby row is missing 90 history bars");
  for (const tag of bars) {
    assert.match(tag, /bg-\[#166534\]/, `standby history bar is not up green: ${tag}`);
    assert.equal(tag.includes("bg-[#d1d5db]"), false, `standby history bar used the standby grey: ${tag}`);
  }
});

const HISTORY_LINE_1 =
  "Daily uptime for the last 90 days, where status is captured every 5 minutes and refreshed here every minute.";
const HISTORY_LINE_2 =
  'Statuses shown below are reported as of the "last checked" time, and may be delayed up to an additional 60 seconds. For models, latency is unrelated to inference speed.';

test("status page shows the two history paragraphs, with the second in italics", () => {
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const decoded = html.replace(/&quot;/g, '"');
  assert.ok(decoded.includes(HISTORY_LINE_1), "missing history paragraph 1");
  assert.ok(decoded.includes(HISTORY_LINE_2), "missing history paragraph 2");
  assert.ok(decoded.includes('"last checked"'), "history paragraph 2 is missing the straight quotes around last checked");
  assert.equal(
    decoded.includes("Daily uptime for the last 90 days."),
    false,
    "old history line 1 is still present",
  );
  assert.equal(
    decoded.includes('Status should be no more than 6 minutes behind the "last checked" time.'),
    false,
    "old history line 2 is still present",
  );
  assert.equal(
    decoded.includes("For models, latency is not inference speed."),
    false,
    "old history line 3 is still present",
  );
  const italic = html.match(
    /<(em|i)\b[^>]*>\s*Statuses shown below are reported as of the (?:"|&quot;)last checked(?:"|&quot;) time, and may be delayed up to an additional 60 seconds\. For models, latency is unrelated to inference speed\.\s*<\/\1>/,
  );
  const italicClass =
    /<(?:p|span|div)\b[^>]*class="[^"]*\bitalic\b[^"]*"[^>]*>\s*Statuses shown below are reported as of the (?:"|&quot;)last checked(?:"|&quot;) time, and may be delayed up to an additional 60 seconds\. For models, latency is unrelated to inference speed\./.test(
      html,
    );
  assert.ok(italic || italicClass, "history paragraph 2 is not rendered in italics");
  assert.equal(html.includes("For models, the number is the gw1 health route"), false, "old model latency note is still present");
  const line1At = decoded.indexOf(HISTORY_LINE_1);
  const line2At = decoded.indexOf(HISTORY_LINE_2);
  assert.ok(line1At < line2At, "history paragraphs are not in order");
});

function utcCheckedText(iso: string): string {
  return new Date(iso).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function lastCheckedText(root: ParentNode): string {
  const time = root.querySelector("time");
  assert.ok(time, "missing Checked time element");
  return time.textContent ?? "";
}

function fixtureCheckedIso(model: ReturnType<typeof fixturePageModel>): string {
  const iso = model.monitors[0]?.lastCheckedAt;
  assert.ok(iso, "fixture monitor is missing lastCheckedAt");
  return iso;
}

function installClientGlobals(window: Window & typeof globalThis): void {
  const define = (key: string, value: unknown) => {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  define("window", window);
  define("document", window.document);
  define("navigator", window.navigator);
  define("HTMLElement", window.HTMLElement);
  define("Node", window.Node);
  define("MutationObserver", window.MutationObserver);
  define("getComputedStyle", window.getComputedStyle.bind(window));
}

function stubBrowserTimeZone(timeZone: string | undefined): () => void {
  const Original = Intl.DateTimeFormat;
  const originalResolvedOptions = Original.prototype.resolvedOptions;
  function MockDateTimeFormat(
    locales?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ): Intl.DateTimeFormat {
    return new Original(locales, options);
  }
  MockDateTimeFormat.prototype = Original.prototype;
  MockDateTimeFormat.supportedLocalesOf = Original.supportedLocalesOf.bind(Original);
  Object.defineProperty(MockDateTimeFormat.prototype, "resolvedOptions", {
    configurable: true,
    value: function resolvedOptions(this: Intl.DateTimeFormat) {
      const resolved = originalResolvedOptions.call(this);
      return { ...resolved, timeZone };
    },
  });
  Object.defineProperty(Intl, "DateTimeFormat", {
    configurable: true,
    writable: true,
    value: MockDateTimeFormat,
  });
  return () => {
    Object.defineProperty(Original.prototype, "resolvedOptions", {
      configurable: true,
      writable: true,
      value: originalResolvedOptions,
    });
    Object.defineProperty(Intl, "DateTimeFormat", {
      configurable: true,
      writable: true,
      value: Original,
    });
  };
}

async function mountStatusBoard(model: ReturnType<typeof fixturePageModel>): Promise<{
  document: Document;
  refresh: () => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "https://fieldsintelligence.com/status",
    pretendToBeVisual: true,
  });
  installClientGlobals(dom.window as unknown as Window & typeof globalThis);
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    configurable: true,
    writable: true,
    value: true,
  });

  let refresh: (() => Promise<void>) | undefined;
  const originalSetInterval = dom.window.setInterval.bind(dom.window);
  dom.window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (timeout === 60_000 || timeout === 60000) {
      refresh = async () => {
        if (typeof handler === "function") await handler(...args);
      };
      return 1;
    }
    return originalSetInterval(handler, timeout, ...args);
  }) as typeof dom.window.setInterval;
  Object.defineProperty(globalThis, "setInterval", {
    configurable: true,
    writable: true,
    value: dom.window.setInterval,
  });

  const { createRoot } = require("react-dom/client");
  const { act } = React;
  const rootEl = dom.window.document.getElementById("root");
  assert.ok(rootEl, "missing test root");
  const root = createRoot(rootEl);
  await act(async () => {
    root.render(React.createElement(StatusBoard, { initial: model }));
  });
  return {
    document: dom.window.document,
    refresh: async () => {
      assert.ok(refresh, "status board did not schedule the 60 s refresh");
      await act(async () => {
        await refresh?.();
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

test("Last checked uses the browser time zone after mount, including America/Chicago CST", async () => {
  const model = fixturePageModel();
  const checkedIso = fixtureCheckedIso(model);
  const utc = utcCheckedText(checkedIso);
  const serverHtml = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  assert.ok(serverHtml.includes(utc), "server-rendered Checked time is not the UTC fallback");

  const restoreZone = stubBrowserTimeZone("America/Chicago");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(model), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const mounted = await mountStatusBoard(model);
  try {
    const local = lastCheckedText(mounted.document);
    assert.match(local, /\bCST\b/, `America/Chicago Checked time did not show CST: ${local}`);
    assert.equal(local.includes("UTC"), false, `America/Chicago Checked time still shows UTC: ${local}`);
    assert.match(local, /12:00:00/, `America/Chicago Checked time is not 12:00:00: ${local}`);

    const refreshed = {
      ...model,
      monitors: model.monitors.map((monitor: { lastCheckedAt: string | null }) => ({
        ...monitor,
        lastCheckedAt: "2026-12-29T19:00:00.000Z",
      })),
    };
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(refreshed), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    await mounted.refresh();
    const afterRefresh = lastCheckedText(mounted.document);
    assert.match(afterRefresh, /\bCST\b/, `60 s refresh left the browser zone: ${afterRefresh}`);
    assert.match(afterRefresh, /13:00:00/, `60 s refresh did not keep America/Chicago time: ${afterRefresh}`);
    assert.equal(afterRefresh.includes("UTC"), false, `60 s refresh fell back to UTC: ${afterRefresh}`);
  } finally {
    await mounted.unmount();
    restoreZone();
    globalThis.fetch = originalFetch;
  }
});

test("Last checked falls back to UTC when the browser zone is invalid or missing", async () => {
  const board = read("components/StatusBoard.tsx");
  assert.match(board, /Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone/);
  assert.match(board, /timeZoneName:\s*["']short["']/);

  const model = fixturePageModel();
  const utc = utcCheckedText(fixtureCheckedIso(model));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(model), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  for (const zone of ["Not/AZone", "", undefined] as const) {
    const restoreZone = stubBrowserTimeZone(zone);
    const mounted = await mountStatusBoard(model);
    try {
      const text = lastCheckedText(mounted.document);
      assert.equal(text, utc, `invalid or missing zone ${String(zone)} did not keep UTC: ${text}`);
    } finally {
      await mounted.unmount();
      restoreZone();
    }
  }
  globalThis.fetch = originalFetch;
});

test("rendered /status HTML does not contain UptimeRobot", () => {
  const model = fixturePageModel();
  const live = { ...model, source: "live", stale: false };
  const fixtureHtml = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const liveHtml = renderToStaticMarkup(React.createElement(StatusBoard, { initial: live }));
  assert.equal(/uptimerobot/i.test(fixtureHtml), false, "fixture /status HTML contains UptimeRobot");
  assert.equal(/uptimerobot/i.test(liveHtml), false, "live /status HTML contains UptimeRobot");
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
  assert.ok(text.includes("Checked:"), "missing per-monitor Checked: time");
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

test("monitor cards do not show a daily-bars caption", () => {
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const visible = visibleText(html);
  assert.equal(/daily bars?/i.test(visible), false, "rendered page still shows a daily-bars caption");
  assert.equal(/daily bars?/i.test(read("components/StatusBoard.tsx")), false, "StatusBoard still has daily-bars caption text");
});

function withAllTime(
  model: ReturnType<typeof fixturePageModel>,
  name: string,
  patch: { state?: string; allTimeUptime: number | null },
) {
  return {
    ...model,
    monitors: model.monitors.map((monitor: { name: string }) =>
      monitor.name === name ? { ...monitor, ...patch } : monitor,
    ),
  };
}

test("state labels include truncated all-time uptime except when the monitor is unknown", () => {
  const model = fixturePageModel();
  const up = withAllTime(model, "Public site", { state: "up", allTimeUptime: 94.6 });
  const down = withAllTime(up, "fi-auth installer (sh)", { state: "down", allTimeUptime: 94.4 });
  const standby = withAllTime(down, "fields-sec", { state: "standby", allTimeUptime: 100 });
  const unknown = withAllTime(standby, "fields-aux", { state: "unknown", allTimeUptime: null });
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: unknown }));
  const visible = visibleText(html);
  assert.ok(visible.includes("Up · Uptime: 94.6%"), `missing Up uptime label: ${visible}`);
  assert.ok(visible.includes("Down · Uptime: 94.4%"), `missing Down uptime label: ${visible}`);
  assert.ok(visible.includes("Standby · Uptime: 100.0%"), `missing Standby uptime label: ${visible}`);
  assert.ok(visible.includes("Unknown"), "unknown state is missing its text label");
  assert.equal(visible.includes("Unknown · Uptime:"), false, "unknown monitor still shows an uptime label");
  const upLabel = html.match(/<p class="text-sm text-navy">([^<]*Up[^<]*)<\/p>/);
  assert.ok(upLabel, "Up label paragraph is missing");
  assert.equal(upLabel[1].includes("text-[#"), false, "uptime label should not carry a state color class");
});

test("each card renders the per-monitor Checked time under the uptime label", () => {
  const model = fixturePageModel();
  const checkedAt = "2026-12-31T16:10:00.000Z";
  const next = {
    ...model,
    monitors: model.monitors.map((monitor: { name: string }, index: number) =>
      index === 0 ? { ...monitor, lastCheckedAt: checkedAt } : { ...monitor, lastCheckedAt: null },
    ),
  };
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: next }));
  const visible = visibleText(html);
  const utc = utcCheckedText(checkedAt);
  assert.ok(visible.includes(`Checked: ${utc}`), `card is missing the per-monitor Checked: time: ${visible}`);
  assert.ok(visible.includes("Checked: —"), "a null lastCheckedAt must render Checked: —");
  assert.equal(visible.includes(`Checked ${utc}`), false, "card still uses the old Checked label without a colon");
  assert.equal(visible.includes("Checked —"), false, "null lastCheckedAt still uses the old Checked — label");
  const publicRow = html.split("data-monitor-row").find((row: string) => row.includes("Public site"));
  assert.ok(publicRow, "Public site row is missing");
  const uptimeAt = publicRow.indexOf("Uptime:");
  const checkedAtIndex = publicRow.indexOf("Checked");
  assert.ok(uptimeAt >= 0 && checkedAtIndex > uptimeAt, "Checked time is not under the uptime label");
});

test("the page-wide Last checked line is gone", () => {
  const model = fixturePageModel();
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: model }));
  const visible = visibleText(html);
  const decoded = html.replace(/&quot;/g, '"');
  const board = read("components/StatusBoard.tsx");
  assert.equal(visible.includes("Last checked"), false, "page-wide Last checked line is still rendered");
  assert.equal(board.includes("Last checked"), false, "StatusBoard still has the page-wide Last checked line");
  assert.ok(decoded.includes(HISTORY_LINE_1), "history paragraph 1 was changed");
  assert.ok(decoded.includes(HISTORY_LINE_2), "history paragraph 2 was changed");
});

test("a fresh build with old samples shows the stale banner", async () => {
  const { mapUptimeRobotToPage } = await importRepo("lib/status/map.ts");
  const now = new Date("2026-12-31T17:39:00.000Z");
  const oldSample = now.getTime() / 1000 - 16 * 60;
  const page = mapUptimeRobotToPage(
    {
      stat: "ok",
      monitors: [
        {
          friendly_name: "Public site",
          url: "https://fieldsintelligence.com/",
          status: 2,
          custom_uptime_ranges: "100.000",
          response_times: [{ datetime: oldSample, value: 42 }],
        },
      ],
    },
    { now, health: {}, stale: false, source: "uptimerobot" },
  );
  assert.equal(page.checkedAt, now.toISOString());
  assert.equal(page.stale, true);
  const html = renderToStaticMarkup(React.createElement(StatusBoard, { initial: page }));
  assert.ok(
    html.includes("The latest check did not complete. Some readings may be out of date."),
    "fresh build with old samples did not show the stale banner",
  );
});
