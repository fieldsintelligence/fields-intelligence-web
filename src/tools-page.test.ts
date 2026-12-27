import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { importRepo } from "./support/blog-render.mjs";

// Tools tab and /tools catalog. The page is data-driven from lib/tools.ts so
// later Fields Intelligence tools can be added as catalog entries.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const APEX = "https://fieldsintelligence.com";
const TOOLS_HREF = `${APEX}/tools`;
const FI_TOKEN_TITLE = "fi-token";
const FI_TOKEN_BRIEF = "Standalone OIDC sign-in helper for CLI clients and harnesses.";
const FI_TOKEN_DESCRIPTION =
  "fi-token handles browser-based OIDC PKCE sign-in, stores your refresh token in your OS keychain (macOS Keychain, Linux Secret Service, or Windows Credential Manager), and prints short-lived bearer tokens for any harness or CLI that needs one—keeping credentials out of the model and chat.";
const FI_TOKEN_UNIX_PLATFORM = "macOS & Linux";
const FI_TOKEN_UNIX_INSTALL = "curl -fsSL https://fieldsintelligence.com/install/fi-token.sh | sh";
const FI_TOKEN_WINDOWS_PLATFORM = "Windows";
const FI_TOKEN_WINDOWS_INSTALL = "irm https://fieldsintelligence.com/install/fi-token.ps1 | iex";
const FI_TOKEN_INSTALLS = [
  { platform: FI_TOKEN_UNIX_PLATFORM, command: FI_TOKEN_UNIX_INSTALL },
  { platform: FI_TOKEN_WINDOWS_PLATFORM, command: FI_TOKEN_WINDOWS_INSTALL },
] as const;
const FI_TOKEN_NOTE = "macOS, Linux, and Windows · verifies SHA-256 checksums";
const FI_TOKEN_REPO = "https://github.com/fieldsintelligence/fi-token";

const PAGE_HEADING = "Fields Intelligence Tooling";
const REMOVED_SUBTEXT =
  "Install a Fields Intelligence tool, then use it from your own terminal. Each entry lists what the tool does and the command that installs it.";
const REMOVED_HEADING = "Command-line tools from Fields Intelligence.";

const BUILT = join(ROOT, ".next", "server", "app");
const BUILT_TOOLS = join(BUILT, "tools.html");
const BUILT_PAGES = [
  "index.html",
  "how-it-works.html",
  "blog.html",
  "contact.html",
  "tools.html",
  "blog/a-backdoor-for-the-price-of-lunch.html",
  "_not-found.html",
];
const IN_CI = process.env.CI === "true";
const HAS_BUILD = BUILT_PAGES.every((rel) => existsSync(join(BUILT, rel)));
const skipWithoutBuild = !HAS_BUILD && !IN_CI && "no .next build output (run `npm run build` first)";

function decode(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function anchors(html: string): { href: string; text: string }[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
    href: decode(/href="([^"]*)"/.exec(match[1])?.[1] ?? ""),
    text: decode(match[2].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim(),
  }));
}

function block(html: string, tag: "header" | "footer" | "nav"): string {
  const start = html.indexOf(`<${tag}`);
  const end = html.indexOf(`</${tag}>`);
  assert.ok(start >= 0 && end > start, `missing <${tag}>`);
  return html.slice(start, end);
}

function visibleText(html: string): string {
  return decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function copyLabel(platform: string): string {
  return `Copy ${platform} install command`;
}

function encodedCopyLabel(platform: string): string {
  return copyLabel(platform).replace(/&/g, "&amp;");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type CatalogInstall = { platform: string; command: string };
type CatalogTool = {
  id: string;
  title: string;
  brief: string;
  description: string;
  installCommands: readonly CatalogInstall[];
  installNote: string;
  repoUrl: string;
};

function commandBoxes(html: string): string[] {
  return [...html.matchAll(/rounded-lg border border-line bg-chalk/g)].map((match) => match[0]);
}

function tabButtons(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*role="tab"[^>]*>[\s\S]*?<\/button>/g)].map((match) => match[0]);
}

function copyButtons(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
    .map((match) => match[0])
    .filter((button) => /aria-label="Copy /.test(button) || /aria-label="Copied"/.test(button));
}

function commandContainer(html: string, command: string, platform: string): string {
  const commandAt = html.indexOf(command);
  const buttonAt = html.indexOf(`aria-label="${encodedCopyLabel(platform)}"`);
  assert.ok(commandAt >= 0, `missing install command ${command}`);
  assert.ok(buttonAt >= 0, `missing copy button for ${platform}`);
  const start = html.lastIndexOf("<div", Math.min(commandAt, buttonAt));
  assert.ok(start >= 0, "missing command container");
  let depth = 0;
  for (let i = start; i < html.length; i += 1) {
    if (html.startsWith("<div", i)) depth += 1;
    if (html.startsWith("</div>", i)) {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + "</div>".length);
    }
  }
  assert.fail("unterminated command container");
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

test("source: header nav includes a Tools tab pointing at ${site.url}/tools", () => {
  const site = read("lib/site.ts");
  const nav = site.match(/export const nav = \[([\s\S]*?)\] as const;/);
  assert.ok(nav, "lib/site.ts nav array not found");
  assert.match(
    nav[1],
    /\{\s*href:\s*`\$\{site\.url\}\/tools`,\s*label:\s*"Tools"\s*\}/,
    "nav is missing Tools -> ${site.url}/tools",
  );
  const header = read("components/Header.tsx");
  assert.match(header, /\bnav\.map\b/, "Header does not render the shared nav list");
  assert.match(header, /aria-label="Primary"/, "desktop nav is missing aria-label Primary");
  assert.match(header, /aria-label="Mobile"/, "mobile nav is missing aria-label Mobile");
});

test("source: catalog module exports Tool and TOOLS with only the live fi-token entry", async () => {
  const catalog = await importRepo("lib/tools.ts");
  assert.equal(typeof catalog.TOOLS, "object");
  assert.ok(Array.isArray(catalog.TOOLS), "TOOLS is not an array");
  assert.equal(catalog.TOOLS.length, 1, "TOOLS should list only the live fi-token entry");
  const tool = catalog.TOOLS[0] as CatalogTool;
  assert.equal(tool.title, FI_TOKEN_TITLE);
  assert.equal(tool.brief, FI_TOKEN_BRIEF);
  assert.equal(tool.description, FI_TOKEN_DESCRIPTION);
  assert.ok(Array.isArray(tool.installCommands), "fi-token must expose installCommands");
  assert.equal(tool.installCommands.length, 2, "fi-token should list macOS/Linux and Windows commands");
  assert.deepEqual(
    tool.installCommands.map((entry) => ({ platform: entry.platform, command: entry.command })),
    FI_TOKEN_INSTALLS.map((entry) => ({ platform: entry.platform, command: entry.command })),
  );
  assert.equal(tool.installNote, FI_TOKEN_NOTE);
  assert.equal(tool.repoUrl, FI_TOKEN_REPO);
  const src = read("lib/tools.ts");
  assert.match(src, /export (type|interface) Tool\b/, "lib/tools.ts does not export a Tool type");
  assert.match(src, /installCommands/, "lib/tools.ts must keep install commands as a list");
  assert.match(src, /export function detectInstallPlatform\b/, "lib/tools.ts must export detectInstallPlatform");
  assert.equal(/\bfi\b/.test(src.replace(/fi-token/g, "")), false, "catalog must not add a placeholder fi entry");
});

test("source: /tools page metadata, canonical, and catalog-driven markup", () => {
  const page = read("app/tools/page.tsx");
  assert.match(page, /title:\s*"Tools"/);
  assert.match(page, /alternates:\s*\{\s*canonical:\s*"\/tools"\s*\}/);
  assert.match(page, /from "@\/lib\/tools"/, "page does not import the tools catalog");
  assert.match(page, /\bTOOLS\b/, "page does not render from TOOLS");
  assert.equal(page.includes(FI_TOKEN_UNIX_INSTALL), false, "install command must live in the catalog, not page markup");
  assert.equal(page.includes(FI_TOKEN_WINDOWS_INSTALL), false, "Windows install command must live in the catalog, not page markup");
  assert.ok(!/["']use client["']/.test(page), "tools page must stay a server component");
  assert.ok(page.includes(PAGE_HEADING), `page heading is not exactly ${PAGE_HEADING}`);
  assert.equal(page.includes(REMOVED_HEADING), false, "page still uses the command-line heading");
  assert.equal(page.includes(REMOVED_SUBTEXT), false, "page still has the install sub-text");
  assert.equal(/command-line tools/i.test(page), false, "page copy still restricts tooling to the command line");
});

test("source: sitemap lists /tools", () => {
  const sitemap = read("app/sitemap.ts");
  assert.ok(sitemap.includes("/tools"), "sitemap does not list /tools");
});

test("source: blog host leaves /tools on this origin", () => {
  const proxy = read("proxy.ts");
  assert.match(proxy, /PASSTHROUGH_EXACT = new Set\(\[[^\]]*\/tools/, "proxy does not passthrough /tools");
});

test("source: install tabs detect OS in a client effect and keep macOS & Linux as the static default", () => {
  const catalog = read("components/ToolCatalog.tsx");
  const box = existsSync(join(ROOT, "components/InstallCommandBox.tsx"))
    ? read("components/InstallCommandBox.tsx")
    : catalog;
  assert.match(box, /["']use client["']/, "install command UI must be a client component");
  assert.match(box, /useEffect/, "OS detection must run in useEffect so static HTML stays macOS & Linux");
  assert.match(box, /detectInstallPlatform/, "client install UI must call detectInstallPlatform");
  assert.match(box, /role="tablist"/, "platform tabs are missing role=tablist");
  assert.match(box, /role="tab"/, "platform tabs are missing role=tab");
  assert.match(box, /aria-selected/, "platform tabs are missing aria-selected");
  assert.match(box, /aria-controls/, "platform tabs are missing aria-controls");
  assert.match(box, /role="tabpanel"/, "install command panel is missing role=tabpanel");
  assert.match(box, /type="button"/, "platform tabs must be type=button");
  assert.match(box, /focus-visible:/, "platform tabs are missing keyboard focus styling");
  assert.equal(
    /Windows \(PowerShell\)/.test(read("lib/tools.ts") + catalog + box),
    false,
    "Windows tab label should be Windows",
  );
});

test("catalog renders fi-token title, brief, description, platform tabs, and the default macOS & Linux command", async () => {
  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const { TOOLS } = await importRepo("lib/tools.ts");
  const html = renderToStaticMarkup(React.createElement(ToolCatalog, { tools: TOOLS }));
  const text = visibleText(html);
  assert.ok(text.includes(FI_TOKEN_TITLE), "catalog is missing fi-token title");
  assert.ok(text.includes(FI_TOKEN_BRIEF), "catalog is missing fi-token brief");
  assert.ok(text.includes(FI_TOKEN_DESCRIPTION), "catalog is missing fi-token description");
  assert.ok(text.includes(FI_TOKEN_UNIX_PLATFORM), "catalog is missing the macOS & Linux tab");
  assert.ok(text.includes(FI_TOKEN_WINDOWS_PLATFORM), "catalog is missing the Windows tab");
  assert.ok(html.includes(FI_TOKEN_UNIX_INSTALL), "static catalog HTML must show the macOS & Linux install command");
  assert.equal(
    html.includes(FI_TOKEN_WINDOWS_INSTALL),
    false,
    "static catalog HTML must not show the Windows command before a tab switch",
  );
  assert.ok(text.includes(FI_TOKEN_NOTE), "catalog is missing the install note");
  assert.ok(
    anchors(html).some((link) => link.href === FI_TOKEN_REPO),
    "catalog is missing the fi-token repository link",
  );
  assert.match(html, /<pre\b/, "install command is not in a code block");
  assert.match(html, /<code\b/, "install command is not marked up as code");
  assert.equal(commandBoxes(html).length, 1, "fi-token should render one unified install command box");
  assert.match(html, /role="tablist"/, "fi-token is missing a platform tablist");
  const tabs = tabButtons(html);
  assert.equal(tabs.length, 2, "fi-token should render two platform tabs");
  assert.match(tabs[0] ?? "", /aria-selected="true"/);
  assert.match(tabs[1] ?? "", /aria-selected="false"/);
  assert.match(html, /role="tabpanel"/);
});

test("catalog renders multiple tools in the same format", async () => {
  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const tools: CatalogTool[] = [
    {
      id: "alpha",
      title: "alpha-tool",
      brief: "First sample helper.",
      description: "Alpha handles the first sample workflow for CLI clients.",
      installCommands: [
        {
          platform: "macOS & Linux",
          command: "curl -fsSL https://example.test/install/alpha.sh | sh",
        },
      ],
      installNote: "macOS & Linux · sample",
      repoUrl: "https://github.com/example/alpha-tool",
    },
    {
      id: "beta",
      title: "beta-tool",
      brief: "Second sample helper.",
      description: "Beta handles the second sample workflow for CLI clients.",
      installCommands: [
        {
          platform: "macOS & Linux",
          command: "curl -fsSL https://example.test/install/beta.sh | sh",
        },
        {
          platform: "Windows",
          command: "irm https://example.test/install/beta.ps1 | iex",
        },
      ],
      installNote: "macOS, Linux, and Windows · sample",
      repoUrl: "https://github.com/example/beta-tool",
    },
  ];
  const html = renderToStaticMarkup(React.createElement(ToolCatalog, { tools }));
  const text = visibleText(html);
  for (const tool of tools) {
    assert.ok(text.includes(tool.title), `missing title ${tool.title}`);
    assert.ok(text.includes(tool.brief), `missing brief ${tool.brief}`);
    assert.ok(text.includes(tool.description), `missing description ${tool.description}`);
    assert.ok(text.includes(tool.installNote), `missing install note for ${tool.title}`);
    assert.ok(
      html.includes(tool.installCommands[0]?.command ?? ""),
      `missing default install command for ${tool.title}`,
    );
    assert.ok(
      anchors(html).some((link) => link.href === tool.repoUrl),
      `missing repo link for ${tool.title}`,
    );
  }
  const articles = [...html.matchAll(/<article\b[\s\S]*?<\/article>/g)].map((match) => match[0]);
  assert.equal(articles.length, 2, "each catalog tool should render as its own article");
  const alpha = articles[0] ?? "";
  const beta = articles[1] ?? "";
  assert.equal(tabButtons(alpha).length, 0, "a single-command tool should not render platform tabs");
  assert.equal(/role="tablist"/.test(alpha), false, "a single-command tool should not render a tablist");
  assert.equal(commandBoxes(alpha).length, 1, "a single-command tool should render one command box");
  assert.equal(tabButtons(beta).length, 2, "a multi-command tool should render platform tabs");
  assert.match(beta, /role="tablist"/);
  assert.equal(commandBoxes(beta).length, 1, "a multi-command tool should render one unified command box");
  assert.ok(html.includes("curl -fsSL https://example.test/install/beta.sh | sh"));
  assert.equal(
    html.includes("irm https://example.test/install/beta.ps1 | iex"),
    false,
    "static HTML should show the default macOS & Linux command for a multi-platform tool",
  );
  assert.equal(commandBoxes(html).length, 2, "each tool card should render one unified command box");
  assert.match(
    html,
    new RegExp(`aria-label="${escapeRegExp(encodedCopyLabel("macOS & Linux"))}"`),
    "missing copy label for the default install command",
  );
});

test("tools page renders the live catalog", async () => {
  const page = await importRepo("app/tools/page.tsx");
  const html = renderToStaticMarkup(React.createElement(page.default));
  const text = visibleText(html);
  assert.ok(text.includes(PAGE_HEADING), "page is missing the Fields Intelligence Tooling heading");
  assert.equal(text.includes(REMOVED_HEADING), false, "page still shows the command-line heading");
  assert.equal(text.includes(REMOVED_SUBTEXT), false, "page still shows the install sub-text");
  assert.ok(text.includes(FI_TOKEN_TITLE), "page is missing fi-token");
  assert.ok(text.includes(FI_TOKEN_BRIEF), "page is missing the fi-token brief");
  assert.ok(text.includes(FI_TOKEN_DESCRIPTION), "page is missing the fi-token description");
  assert.ok(text.includes(FI_TOKEN_UNIX_PLATFORM), "page is missing the macOS & Linux tab");
  assert.ok(text.includes(FI_TOKEN_WINDOWS_PLATFORM), "page is missing the Windows tab");
  assert.ok(html.includes(FI_TOKEN_UNIX_INSTALL), "page is missing the default macOS & Linux install command");
  assert.equal(commandBoxes(html).length, 1, "tools page should render one unified install command box");
});

test("copy control is an icon-only button with accessible labels", async () => {
  const src = read("components/CopyInstallCommand.tsx");
  assert.match(src, /type="button"/);
  assert.match(src, /Copy \$\{platform\} install command/);
  assert.match(src, /aria-label=\{copied \? "Copied" : copyLabel\}/);
  assert.match(src, /title=\{copied \? "Copied" : copyLabel\}/);
  assert.match(src, /<svg\b/, "copy control is missing an inline SVG");
  assert.equal(/>\s*Copy\s*</.test(src), false, "copy control still shows Copy text");
  assert.equal(/>\s*Copied\s*</.test(src), false, "copy control still shows Copied text");
  assert.match(src, /focus-visible:/, "copy control is missing keyboard focus styling");

  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const { TOOLS } = await importRepo("lib/tools.ts");
  const html = renderToStaticMarkup(React.createElement(ToolCatalog, { tools: TOOLS }));
  const buttons = copyButtons(html);
  assert.equal(buttons.length, 1, "the unified install command box needs one copy button");
  const button = buttons[0] ?? "";
  assert.match(button, /type="button"/);
  assert.match(button, new RegExp(`aria-label="${escapeRegExp(encodedCopyLabel(FI_TOKEN_UNIX_PLATFORM))}"`));
  assert.match(button, new RegExp(`title="${escapeRegExp(encodedCopyLabel(FI_TOKEN_UNIX_PLATFORM))}"`));
  assert.match(button, /<svg\b/);
  assert.equal(visibleText(button), "", "copy button still exposes visible text");
  assert.match(button, /<rect\b/, "copy button is missing the twin-boxes SVG");
});

test("the copy button sits inside the same rounded container as the active install command", async () => {
  const catalogSrc = read("components/ToolCatalog.tsx");
  const boxSrc = existsSync(join(ROOT, "components/InstallCommandBox.tsx"))
    ? read("components/InstallCommandBox.tsx")
    : catalogSrc;
  const copySrc = read("components/CopyInstallCommand.tsx");
  assert.match(
    boxSrc,
    /flex items-center justify-between gap-3 rounded-lg border/,
    "install command and copy button are not in one rounded flex container",
  );
  assert.match(boxSrc, /overflow-x-auto/, "install command cannot scroll horizontally");
  assert.equal(
    /border border-line/.test(copySrc),
    false,
    "copy button still has its own outer border",
  );

  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const { TOOLS } = await importRepo("lib/tools.ts");
  const html = renderToStaticMarkup(React.createElement(ToolCatalog, { tools: TOOLS }));
  const box = commandContainer(html, FI_TOKEN_UNIX_INSTALL, FI_TOKEN_UNIX_PLATFORM);
  assert.match(box, /rounded-lg/);
  assert.match(box, /border/);
  assert.ok(box.includes(FI_TOKEN_UNIX_INSTALL), "command container is missing the macOS & Linux install command");
  assert.match(box, new RegExp(`aria-label="${escapeRegExp(encodedCopyLabel(FI_TOKEN_UNIX_PLATFORM))}"`));
  assert.match(box, /<button\b/);
  const button = /<button\b[^>]*aria-label="Copy [^"]*"[^>]*>/.exec(box)?.[0] ?? "";
  assert.equal(/\bborder\b/.test(button), false, "embedded copy button still has a border class");
  assert.equal(commandBoxes(html).length, 1, "fi-token still renders stacked install command boxes");
  assert.equal(
    /flex flex-col gap-3 sm:flex-row/.test(html),
    false,
    "copy button is still rendered in a separate box beside the command",
  );
});

test("switching tabs switches the displayed command, copies the active command, and resets Copied", async () => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "https://fieldsintelligence.com/tools",
    pretendToBeVisual: true,
  });
  installClientGlobals(dom.window as unknown as Window & typeof globalThis);
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    configurable: true,
    writable: true,
    value: true,
  });

  const writes: string[] = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        writes.push(value);
      },
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: dom.window.navigator,
  });

  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const { TOOLS } = await importRepo("lib/tools.ts");
  const { createRoot } = require("react-dom/client");
  const { act } = React;
  const rootEl = dom.window.document.getElementById("root");
  assert.ok(rootEl, "missing test root");
  const root = createRoot(rootEl);

  await act(async () => {
    root.render(React.createElement(ToolCatalog, { tools: TOOLS }));
  });

  const doc = dom.window.document;
  const tablist = doc.querySelector('[role="tablist"]');
  assert.ok(tablist, "hydrated catalog is missing a tablist");
  const tabs = [...doc.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
  assert.equal(tabs.length, 2);
  assert.equal(tabs[0]?.textContent, FI_TOKEN_UNIX_PLATFORM);
  assert.equal(tabs[1]?.textContent, FI_TOKEN_WINDOWS_PLATFORM);
  assert.equal(doc.body.textContent?.includes(FI_TOKEN_UNIX_INSTALL), true);
  assert.equal(doc.body.textContent?.includes(FI_TOKEN_WINDOWS_INSTALL), false);

  await act(async () => {
    tabs[1]?.click();
  });
  assert.equal(doc.body.textContent?.includes(FI_TOKEN_WINDOWS_INSTALL), true, "Windows tab did not show the PowerShell command");
  assert.equal(doc.body.textContent?.includes(FI_TOKEN_UNIX_INSTALL), false, "Windows tab still shows the macOS & Linux command");
  assert.equal(tabs[1]?.getAttribute("aria-selected"), "true");
  assert.equal(tabs[0]?.getAttribute("aria-selected"), "false");

  const copy = doc.querySelector('button[aria-label="Copy Windows install command"]') as HTMLButtonElement | null;
  assert.ok(copy, "Windows tab is missing its copy button");
  await act(async () => {
    copy.click();
  });
  assert.deepEqual(writes, [FI_TOKEN_WINDOWS_INSTALL]);
  assert.equal(copy.getAttribute("aria-label"), "Copied");

  await act(async () => {
    tabs[0]?.click();
  });
  const copyAfterSwitch = doc.querySelector(
    `button[aria-label="${copyLabel(FI_TOKEN_UNIX_PLATFORM)}"]`,
  ) as HTMLButtonElement | null;
  assert.ok(copyAfterSwitch, "switching tabs did not reset the Copied checkmark");
  assert.equal(doc.body.textContent?.includes(FI_TOKEN_UNIX_INSTALL), true);
  assert.equal(copyAfterSwitch.getAttribute("aria-label"), copyLabel(FI_TOKEN_UNIX_PLATFORM));

  await act(async () => {
    root.unmount();
  });
});

test(
  "built pages: header includes Tools -> /tools",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
    const problems: string[] = [];
    for (const rel of BUILT_PAGES) {
      const html = readFileSync(join(BUILT, rel), "utf8");
      const headerLinks = anchors(block(html, "header"));
      const tools = headerLinks.filter((link) => link.text === "Tools");
      if (tools.length < 1) {
        problems.push(`${rel} header is missing a Tools tab`);
        continue;
      }
      for (const link of tools) {
        if (link.href !== TOOLS_HREF && link.href !== "/tools") {
          problems.push(`${rel} Tools href is ${JSON.stringify(link.href)}`);
        }
      }
    }
    assert.deepEqual(problems, []);
  },
);

test(
  "built /tools renders fi-token copy, platform tabs, the default install command, metadata, and Tools nav",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
    const html = readFileSync(BUILT_TOOLS, "utf8");
    const text = visibleText(html);
    assert.ok(text.includes(PAGE_HEADING), "built /tools is missing Fields Intelligence Tooling");
    assert.equal(text.includes(REMOVED_HEADING), false, "built /tools still has the command-line heading");
    assert.equal(text.includes(REMOVED_SUBTEXT), false, "built /tools still has the install sub-text");
    assert.ok(text.includes(FI_TOKEN_TITLE), "built /tools is missing fi-token");
    assert.ok(text.includes(FI_TOKEN_BRIEF), "built /tools is missing the brief");
    assert.ok(text.includes(FI_TOKEN_DESCRIPTION), "built /tools is missing the description");
    assert.ok(text.includes(FI_TOKEN_UNIX_PLATFORM), "built /tools is missing the macOS & Linux tab");
    assert.ok(text.includes(FI_TOKEN_WINDOWS_PLATFORM), "built /tools is missing the Windows tab");
    assert.ok(html.includes(FI_TOKEN_UNIX_INSTALL), "built /tools is missing the default macOS & Linux install command");
    const visibleCode = /<code>([^<]*)<\/code>/.exec(html)?.[1] ?? "";
    assert.equal(
      decode(visibleCode),
      FI_TOKEN_UNIX_INSTALL,
      "built /tools should show the macOS & Linux command in the visible command box",
    );
    assert.equal(
      html.includes(`<code>${FI_TOKEN_WINDOWS_INSTALL}</code>`),
      false,
      "built /tools static HTML should keep the Windows command behind the Windows tab",
    );
    assert.match(
      html,
      new RegExp(`aria-label="${escapeRegExp(encodedCopyLabel(FI_TOKEN_UNIX_PLATFORM))}"`),
    );
    assert.match(html, /role="tablist"/);
    assert.equal(commandBoxes(html).length, 1, "built /tools should render one unified install command box");
    assert.ok(text.includes(FI_TOKEN_NOTE), "built /tools is missing the install note");
    assert.match(html, /<title>Tools · Fields Intelligence<\/title>/);
    assert.match(html, /rel="canonical" href="https:\/\/fieldsintelligence.com\/tools"/);
    assert.equal(/command-line tools/i.test(html), false, "built /tools still restricts tooling to the command line");
    const headerTools = anchors(block(html, "header")).filter((link) => link.text === "Tools");
    assert.ok(headerTools.length >= 1, "built /tools header is missing Tools");
    assert.equal(headerTools[0]?.href, TOOLS_HREF);
  },
);
