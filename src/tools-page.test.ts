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
const FI_TOKEN_WINDOWS_PLATFORM = "Windows (PowerShell)";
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

test("catalog renders fi-token title, brief, description, and both install commands", async () => {
  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const { TOOLS } = await importRepo("lib/tools.ts");
  const html = renderToStaticMarkup(React.createElement(ToolCatalog, { tools: TOOLS }));
  const text = visibleText(html);
  assert.ok(text.includes(FI_TOKEN_TITLE), "catalog is missing fi-token title");
  assert.ok(text.includes(FI_TOKEN_BRIEF), "catalog is missing fi-token brief");
  assert.ok(text.includes(FI_TOKEN_DESCRIPTION), "catalog is missing fi-token description");
  for (const install of FI_TOKEN_INSTALLS) {
    assert.ok(text.includes(install.platform), `catalog is missing the ${install.platform} label`);
    assert.ok(html.includes(install.command), `catalog is missing the ${install.platform} install command`);
  }
  assert.ok(text.includes(FI_TOKEN_NOTE), "catalog is missing the install note");
  assert.ok(
    anchors(html).some((link) => link.href === FI_TOKEN_REPO),
    "catalog is missing the fi-token repository link",
  );
  assert.match(html, /<pre\b/, "install command is not in a code block");
  assert.match(html, /<code\b/, "install command is not marked up as code");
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
          platform: "Windows (PowerShell)",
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
    for (const install of tool.installCommands) {
      assert.ok(text.includes(install.platform), `missing ${install.platform} label for ${tool.title}`);
      assert.ok(html.includes(install.command), `missing install command for ${tool.title}`);
      assert.match(
        html,
        new RegExp(`aria-label="${encodedCopyLabel(install.platform).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
        `missing copy label for ${tool.title} ${install.platform}`,
      );
    }
    assert.ok(
      anchors(html).some((link) => link.href === tool.repoUrl),
      `missing repo link for ${tool.title}`,
    );
  }
  const articles = [...html.matchAll(/<article\b/g)];
  assert.equal(articles.length, 2, "each catalog tool should render as its own article");
  const commandBoxes = [...html.matchAll(/rounded-lg border border-line bg-chalk/g)];
  assert.equal(commandBoxes.length, 3, "each install command should render in its own command box");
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
  for (const install of FI_TOKEN_INSTALLS) {
    assert.ok(html.includes(install.command), `page is missing the ${install.platform} install command`);
  }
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
  const buttons = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map((match) => match[0]);
  assert.equal(buttons.length, FI_TOKEN_INSTALLS.length, "each install command needs its own copy button");
  for (const [index, install] of FI_TOKEN_INSTALLS.entries()) {
    const button = buttons[index] ?? "";
    assert.match(button, /type="button"/);
    assert.match(button, new RegExp(`aria-label="${encodedCopyLabel(install.platform).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(button, new RegExp(`title="${encodedCopyLabel(install.platform).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(button, /<svg\b/);
    assert.equal(visibleText(button), "", "copy button still exposes visible text");
  }
});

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

test("each copy button sits inside the same rounded container as its install command", async () => {
  const catalogSrc = read("components/ToolCatalog.tsx");
  const copySrc = read("components/CopyInstallCommand.tsx");
  assert.match(
    catalogSrc,
    /flex items-center justify-between gap-3 rounded-lg border/,
    "install command and copy button are not in one rounded flex container",
  );
  assert.match(catalogSrc, /overflow-x-auto/, "install command cannot scroll horizontally");
  assert.equal(
    /border border-line/.test(copySrc),
    false,
    "copy button still has its own outer border",
  );

  const { ToolCatalog } = await importRepo("components/ToolCatalog.tsx");
  const { TOOLS } = await importRepo("lib/tools.ts");
  const html = renderToStaticMarkup(React.createElement(ToolCatalog, { tools: TOOLS }));
  for (const install of FI_TOKEN_INSTALLS) {
    const box = commandContainer(html, install.command, install.platform);
    assert.match(box, /rounded-lg/);
    assert.match(box, /border/);
    assert.ok(box.includes(install.command), `command container is missing the ${install.platform} install command`);
    assert.match(box, new RegExp(`aria-label="${encodedCopyLabel(install.platform).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(box, /<button\b/);
    const button = /<button\b[^>]*>/.exec(box)?.[0] ?? "";
    assert.equal(/\bborder\b/.test(button), false, "embedded copy button still has a border class");
  }
  assert.equal(
    /flex flex-col gap-3 sm:flex-row/.test(html),
    false,
    "copy button is still rendered in a separate box beside the command",
  );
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
  "built /tools renders fi-token copy, both install commands, metadata, and Tools nav",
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
    for (const install of FI_TOKEN_INSTALLS) {
      assert.ok(text.includes(install.platform), `built /tools is missing the ${install.platform} label`);
      assert.ok(html.includes(install.command), `built /tools is missing the ${install.platform} install command`);
      assert.match(
        html,
        new RegExp(`aria-label="${encodedCopyLabel(install.platform).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
      );
    }
    assert.ok(text.includes(FI_TOKEN_NOTE), "built /tools is missing the install note");
    assert.match(html, /<title>Tools · Fields Intelligence<\/title>/);
    assert.match(html, /rel="canonical" href="https:\/\/fieldsintelligence.com\/tools"/);
    assert.equal(/command-line tools/i.test(html), false, "built /tools still restricts tooling to the command line");
    const headerTools = anchors(block(html, "header")).filter((link) => link.text === "Tools");
    assert.ok(headerTools.length >= 1, "built /tools header is missing Tools");
    assert.equal(headerTools[0]?.href, TOOLS_HREF);
  },
);
