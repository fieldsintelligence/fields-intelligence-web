import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The homepage "How it works" section (#sovereign) is a short teaser for
// /how-it-works (PR #37). Teaser copy is the r5 body. The two-column layout
// and the "Take a deeper look" link text (PR #42) are pinned by the tests below.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

const HOME = "app/page.tsx";
const TEASER = "components/HowItWorksTeaser.tsx";
const HOW_IT_WORKS = "app/how-it-works/page.tsx";
const TRUST_BOUNDARY = "components/TrustBoundary.tsx";

const HEADING = "How it works";
const BODY =
  "The engine temporarily holds your conversation in RAM and never logs your prompts or answers.";
const LINK_TEXT = "Take a deeper look →";
const OLD_LINK_TEXT = "See how it works →";
const HERO_BUTTON_TEXT = "See how it works";
const DIAGRAM_SRC = "/assets/architecture-ribbons-reviewed.png";
const DIAGRAM_ALT =
  "Fields Intelligence architecture: the FI Harness, context store, AgentGateway and harness tools run on your computer inside your organization's access controls, and connect over TLS with SSO and 2FA to the Fields Intelligence AI engine at ai.fieldsintelligence.com.";
const DIAGRAM_SHA256 = "e40dce7277ea8cae176f06b0964586a0afa4405e3326aaa39c4c433cdfbf0c6c";

/** Components rendered by the homepage, from its `@/components/*` imports. */
function homeComponents(): string[] {
  const src = read(HOME);
  return [...src.matchAll(/import\s*\{\s*(\w+)\s*\}\s*from\s*"@\/components\/(\w+)"/g)]
    .filter(([, name]) => new RegExp(`<${name}\\s*/>`).test(src))
    .map(([, , file]) => `components/${file}.tsx`);
}

function stripComments(src: string): string {
  return src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("homepage renders the teaser and not the trust diagram", () => {
  const files = homeComponents();
  assert.ok(files.includes(TEASER), `${HOME} does not render ${TEASER}`);
  assert.ok(!files.includes(TRUST_BOUNDARY), `${HOME} still renders ${TRUST_BOUNDARY}`);
  assert.ok(!read(HOME).includes("TrustBoundary"), `${HOME} still references TrustBoundary`);
  const sovereign = files.filter((file) => /id="sovereign"/.test(read(file)));
  assert.deepEqual(sovereign, [TEASER], 'exactly one homepage section must carry id="sovereign": the teaser');
});

test("hero still links to /#sovereign", () => {
  assert.ok(
    read("components/Hero.tsx").includes("`${site.url}/#sovereign`"),
    "hero link changed",
  );
});

test("teaser is heading, verbatim body, the link, then the linked thumbnail, in that order", () => {
  assert.ok(existsSync(join(ROOT, TEASER)), `${TEASER} is missing`);
  const src = stripComments(read(TEASER));
  assert.equal(src.match(/<h2\b/g)?.length ?? 0, 1, "teaser needs exactly one h2");
  const heading = src.match(/<h2\b[^>]*>\s*([^<]*?)\s*<\/h2>/)?.[1];
  assert.equal(heading, HEADING, "teaser heading is not verbatim");

  const at = (needle: string): number => {
    const index = src.indexOf(needle);
    assert.ok(index >= 0, `teaser is missing: ${needle}`);
    return index;
  };
  const headingAt = src.search(/<h2\b/);
  const bodyAt = at(BODY);
  const linkAt = at(LINK_TEXT);
  const imgAt = at("<img");
  const srcAt = at("src={ARCHITECTURE_DIAGRAM_SRC}");
  const altAt = at("alt={ARCHITECTURE_DIAGRAM_ALT}");
  assert.ok(headingAt < bodyAt, "body must follow the heading");
  assert.ok(bodyAt < linkAt, "link must follow the body");
  assert.ok(linkAt < imgAt && imgAt < srcAt && imgAt < altAt, "thumbnail must follow the link");

  // The text link is exactly LINK_TEXT and goes to /how-it-works.
  const linkOpen = src.lastIndexOf("<Link", linkAt);
  assert.ok(linkOpen > bodyAt, "the text link must be its own Link after the body");
  const linkTag = src.slice(linkOpen, src.indexOf(">", linkOpen) + 1);
  assert.match(linkTag, /href="\/how-it-works"/, "text link must go to /how-it-works");
  const linkClose = src.indexOf("</Link>", linkAt);
  assert.ok(linkClose > linkAt, "text link is not closed");
  assert.equal(src.slice(linkOpen + linkTag.length, linkClose).trim(), LINK_TEXT, "text link text must be exactly the new wording");

  // The thumbnail itself links to /how-it-works.
  const openBefore = src.lastIndexOf("<Link", imgAt);
  assert.ok(openBefore > linkClose, "thumbnail must have its own Link after the text link");
  assert.ok(src.indexOf("</Link>", openBefore) > imgAt, "thumbnail is not wrapped in a Link");
  assert.match(src.slice(openBefore, src.indexOf(">", openBefore)), /href="\/how-it-works"/, "thumbnail link must go to /how-it-works");
  assert.ok(src.lastIndexOf("</Link>", imgAt) < openBefore, "thumbnail Link is not the nearest open Link");

  // Plain <img>: approved dimensions, lazy, constrained width, no layout shift.
  assert.ok(
    src.includes("width={ARCHITECTURE_DIAGRAM_WIDTH}") && src.includes("height={ARCHITECTURE_DIAGRAM_HEIGHT}"),
    "thumbnail must carry the shared width and height",
  );
  const img = src.slice(imgAt, src.indexOf("/>", imgAt));
  assert.match(img, /loading="lazy"/, "thumbnail must lazy-load");
  const imgClass = img.match(/className="([^"]*)"/)?.[1] ?? "";
  assert.match(imgClass, /(^|\s)max-w-full(\s|$)/, "thumbnail must have max-width: 100% (max-w-full)");
  assert.match(imgClass, /(^|\s)h-auto(\s|$)/, "thumbnail must have height: auto (h-auto)");
  assert.match(src, /<figure className="[^"]*\bmax-w-(xs|sm|md|lg|xl|2xl|3xl)\b/, "thumbnail must have a constrained max width");
  assert.ok(!src.includes("next/image"), "thumbnail must be a plain <img>, not next/image");
});

/** Exact class tokens allowed on the teaser. Grid, order, and display utilities must be on this list. */
const TEASER_CLASS_ALLOWLIST = new Set([
  "section-anchor",
  "border-b",
  "border-line",
  "bg-chalk",
  "mx-auto",
  "grid",
  "max-w-6xl",
  "items-center",
  "gap-10",
  "px-5",
  "py-16",
  "sm:px-8",
  "sm:py-20",
  "lg:grid-cols-2",
  "lg:gap-14",
  "max-w-3xl",
  "text-3xl",
  "font-medium",
  "tracking-tight",
  "text-navy",
  "sm:text-4xl",
  "mt-5",
  "max-w-2xl",
  "text-lg",
  "leading-relaxed",
  "text-slate",
  "mt-6",
  "text-base",
  "underline",
  "decoration-brass",
  "underline-offset-4",
  "hover:text-ink",
  "w-full",
  "max-w-xl",
  "lg:max-w-none",
  "block",
  "h-auto",
  "max-w-full",
  "rounded-xl",
  "border",
]);

const TEASER_GRID_CLASS =
  "mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-2 lg:gap-14";

const HERO_CLASSNAMES = [
  "relative overflow-hidden border-b border-line bg-chalk",
  "mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-14 lg:py-24",
  "max-w-3xl",
  "text-sm font-medium text-navy",
  "mt-4 max-w-xl font-serif text-4xl font-normal tracking-tight text-navy sm:text-5xl lg:text-[3.35rem] lg:leading-[1.12]",
  "mt-5 h-px w-16 bg-brass",
  "mt-6 max-w-xl text-lg leading-relaxed text-slate",
  "mt-8 flex flex-col gap-3 sm:flex-row sm:items-center",
  "inline-flex items-center justify-center rounded-lg border border-brass/40 bg-navy px-5 py-3 text-base font-medium text-chalk transition-colors hover:bg-ink",
  "inline-flex items-center justify-center rounded-lg border border-line bg-cream px-5 py-3 text-base font-medium text-navy transition-colors hover:border-navy/25 hover:bg-paper",
  "mt-5 text-sm text-slate",
  "w-full",
  "h-auto w-full",
];

test("two-column teaser: CSS grid, two columns at lg and up, one column below, text first", () => {
  const src = stripComments(read(TEASER));
  assert.ok(!/\bstyle=\{/.test(src), "teaser must not use inline styles");
  assert.ok(!/\bdir\s*=/.test(src), "teaser must not set text direction");
  const gridAt = src.search(/className="[^"]*(^|\s|")grid(\s|")/);
  assert.ok(gridAt >= 0, "teaser needs a CSS grid container");
  const gridClass = src.slice(gridAt).match(/className="([^"]*)"/)?.[1] ?? "";
  assert.equal(gridClass, TEASER_GRID_CLASS, "teaser grid className must stay the pinned two-column layout");
  const tokens = [...src.matchAll(/className="([^"]*)"/g)].flatMap((match) => match[1].split(/\s+/).filter(Boolean));
  assert.ok(tokens.length > 0, "teaser has no className tokens");
  for (const token of tokens) {
    assert.ok(TEASER_CLASS_ALLOWLIST.has(token), `teaser class "${token}" is not on the allow-list`);
  }
  // Text column (heading, body, link) precedes the image column, both inside the grid.
  const textCol = src.indexOf("<div", gridAt + 1);
  const h2At = src.search(/<h2\b/);
  const figureAt = src.indexOf("<figure");
  assert.ok(gridAt < textCol && textCol < h2At, "heading must sit in the first grid column");
  assert.ok(src.indexOf("</div>", textCol) > src.indexOf(LINK_TEXT), "link must sit in the text column");
  assert.ok(src.indexOf("</div>", textCol) < figureAt, "image must sit in the second grid column, after the text column");
  // No new CSS dependency: no new breakpoint tokens or stylesheet imports.
  assert.ok(!/--breakpoint-/.test(read("app/globals.css")), "no new breakpoint token in globals.css");
  assert.ok(!/import\s+["'][^"']+\.css["']/.test(read(TEASER)), "teaser must not import CSS");
});

test("hero className values are pinned exactly", () => {
  const src = stripComments(read("components/Hero.tsx"));
  const got = [...src.matchAll(/className="([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(got, HERO_CLASSNAMES);
});

/** All .ts/.tsx files under app/ and components/. */
function siteFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
    }
  };
  walk("app");
  walk("components");
  return out;
}

test("old teaser link text is gone from app/ and components/", () => {
  const hits = siteFiles().filter((file) => read(file).includes(OLD_LINK_TEXT));
  assert.deepEqual(hits, [], `"${OLD_LINK_TEXT}" must not appear`);
});

test("hero button \"See how it works\" is unchanged", () => {
  const hero = read("components/Hero.tsx");
  const buttons = [...hero.matchAll(/<a\s+href=\{`\$\{site\.url\}\/#sovereign`\}[^>]*>\s*([^<]*?)\s*<\/a>/g)].map((m) => m[1]);
  assert.deepEqual(buttons, [HERO_BUTTON_TEXT], "hero must keep exactly one #sovereign button reading \"See how it works\"");
});

test('exactly one id="sovereign" site-wide, on the teaser', () => {
  const hits = siteFiles().flatMap((file) => (read(file).match(/id="sovereign"/g) ?? []).map(() => file));
  assert.deepEqual(hits, [TEASER]);
});

test("teaser and /how-it-works share one alt constant (no duplicated alt string)", () => {
  const shared = read("lib/architecture-diagram.ts");
  assert.ok(shared.includes(`export const ARCHITECTURE_DIAGRAM_ALT =\n  ${JSON.stringify(DIAGRAM_ALT)};`), "shared alt is not the approved wording");
  assert.ok(shared.includes(`export const ARCHITECTURE_DIAGRAM_SRC = ${JSON.stringify(DIAGRAM_SRC)};`), "shared src changed");
  assert.match(shared, /ARCHITECTURE_DIAGRAM_WIDTH = 2400;/);
  assert.match(shared, /ARCHITECTURE_DIAGRAM_HEIGHT = 1349;/);
  for (const file of [TEASER, HOW_IT_WORKS]) {
    const src = read(file);
    assert.match(src, /from "@\/lib\/architecture-diagram"/, `${file} does not import the shared constants`);
    assert.ok(!src.includes(DIAGRAM_ALT), `${file} duplicates the alt string`);
  }
});

test("architecture PNG is unchanged", () => {
  const hash = createHash("sha256").update(readFileSync(join(ROOT, "public", DIAGRAM_SRC))).digest("hex");
  assert.equal(hash, DIAGRAM_SHA256);
});

test('header nav "How it works" is ${site.url}/#sovereign', () => {
  const nav = read("lib/site.ts").match(/export const nav = \[([\s\S]*?)\] as const;/);
  assert.ok(nav, "lib/site.ts nav array not found");
  const items = [...nav[1].matchAll(/\{\s*href:\s*([^,\n]+),\s*label:\s*"How it works"\s*\}/g)];
  assert.equal(items.length, 1);
  assert.equal(items[0]?.[1].trim(), "`${site.url}/#sovereign`");
});

const BUILT_HOME = join(ROOT, ".next", "server", "app", "index.html");
const IN_CI = process.env.CI === "true";
const HAS_BUILD = existsSync(BUILT_HOME);

function chromeBinary(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate.includes("/") ? existsSync(candidate) : true) {
      try {
        if (!candidate.includes("/")) {
          const found = spawnSyncWhich(candidate);
          if (found) return found;
        } else {
          return candidate;
        }
      } catch {
        // Try the next candidate.
      }
    }
  }
  throw new Error("headless Chrome is required for the teaser layout test");
}

function spawnSyncWhich(name: string): string | null {
  const paths = (process.env.PATH ?? "").split(":");
  for (const dir of paths) {
    const abs = join(dir, name);
    if (existsSync(abs)) return abs;
  }
  return null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("could not allocate a port"));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`timed out waiting for ${url}`);
}

async function waitForJson(url: string, timeoutMs: number): Promise<unknown> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${url}`);
}

type CdpClient = {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): void;
};

async function connectCdp(wsUrl: string): Promise<CdpClient> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("Chrome DevTools websocket failed")));
  });
  let nextId = 0;
  const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      result?: Record<string, unknown>;
      error?: { message?: string };
    };
    if (message.id == null) return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message ?? "CDP error"));
    else waiter.resolve(message.result ?? {});
  });
  return {
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      ws.close();
    },
  };
}

function processExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (processExited(child)) return true;
  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolve(processExited(child));
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once("exit", onExit);
  });
}

async function stopProcess(child: ChildProcess | undefined): Promise<void> {
  if (!child || processExited(child)) return;
  child.kill("SIGTERM");
  if (await waitForExit(child, 5000)) return;
  child.kill("SIGKILL");
  await waitForExit(child, 5000);
}

function removeTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

type LayoutBox = { left: number; right: number; top: number; bottom: number };

type LayoutSnapshot = {
  text: LayoutBox;
  image: LayoutBox;
  scrollWidth: number;
  clientWidth: number;
};

async function measureTeaser(pageUrl: string, width: number, height: number): Promise<LayoutSnapshot> {
  const chrome = chromeBinary();
  const debugPort = await freePort();
  const userData = mkdtempSync(join(tmpdir(), "teaser-chrome-"));
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userData}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  try {
    const version = (await waitForJson(`http://127.0.0.1:${debugPort}/json/version`, 15000)) as {
      webSocketDebuggerUrl?: string;
    };
    assert.ok(version.webSocketDebuggerUrl, "Chrome did not publish a DevTools URL");
    const browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send("Target.createTarget", { url: "about:blank" });
    const targetId = String(created.targetId ?? "");
    assert.ok(targetId, "Chrome did not create a page target");
    const attached = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = String(attached.sessionId ?? "");
    const pages = (await waitForJson(`http://127.0.0.1:${debugPort}/json/list`, 5000)) as Array<{
      id?: string;
      webSocketDebuggerUrl?: string;
    }>;
    const page = pages.find((entry) => entry.id === targetId) ?? pages.find((entry) => entry.webSocketDebuggerUrl);
    assert.ok(page?.webSocketDebuggerUrl, "Chrome page DevTools URL missing");
    const cdp = await connectCdp(page.webSocketDebuggerUrl);
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width < 1024,
      });
      await cdp.send("Page.enable");
      await cdp.send("Page.navigate", { url: pageUrl });
      const loaded = Date.now();
      while (Date.now() - loaded < 15000) {
        const ready = await cdp.send("Runtime.evaluate", {
          expression: "document.readyState",
          returnByValue: true,
        });
        if ((ready.result as { value?: string } | undefined)?.value === "complete") break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const evaluated = await cdp.send("Runtime.evaluate", {
        expression: `(() => {
          const section = document.querySelector("#sovereign");
          if (!section) return { error: "missing #sovereign" };
          const text = section.querySelector("h2")?.closest("div");
          const image = section.querySelector("img");
          if (!text || !image) return { error: "missing teaser text or image" };
          const box = (el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          };
          return {
            text: box(text),
            image: box(image),
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          };
        })()`,
        returnByValue: true,
      });
      const value = (evaluated.result as { value?: LayoutSnapshot & { error?: string } } | undefined)?.value;
      assert.ok(value && !value.error, value?.error ?? "layout snapshot missing");
      return value;
    } finally {
      cdp.close();
      browser.close();
      void sessionId;
    }
  } finally {
    await stopProcess(child);
    removeTempDir(userData);
  }
}

test(
  "rendered teaser layout: text left of image at 1280px, stacked at 390px, no horizontal overflow",
  { skip: !HAS_BUILD && !IN_CI && "no .next build output (run `npm run build` first)" },
  async () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing: run `npm run build` before `npm test`");
    const port = await freePort();
    const nextBin = join(ROOT, "node_modules", ".bin", "next");
    const server = spawn(nextBin, ["start", "--port", String(port), "--hostname", "127.0.0.1"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port) },
      stdio: "ignore",
    });
    try {
      const pageUrl = `http://127.0.0.1:${port}/`;
      await waitForHttp(pageUrl, 30000);
      const desktop = await measureTeaser(pageUrl, 1280, 800);
      assert.ok(
        desktop.text.right <= desktop.image.left + 1,
        `at 1280px the text must sit left of the image (text.right=${desktop.text.right}, image.left=${desktop.image.left})`,
      );
      assert.ok(
        desktop.scrollWidth <= 1280,
        `at 1280px the page must not overflow horizontally (scrollWidth=${desktop.scrollWidth})`,
      );
      const mobile = await measureTeaser(pageUrl, 390, 844);
      assert.ok(
        mobile.image.top >= mobile.text.bottom - 1,
        `at 390px the image must stack below the text (image.top=${mobile.image.top}, text.bottom=${mobile.text.bottom})`,
      );
      assert.ok(
        mobile.scrollWidth <= 390,
        `at 390px the page must not overflow horizontally (scrollWidth=${mobile.scrollWidth})`,
      );
    } finally {
      await stopProcess(server);
    }
  },
);
