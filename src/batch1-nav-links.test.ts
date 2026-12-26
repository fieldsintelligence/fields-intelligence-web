import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-ignore -- untyped .mjs test helper
import { importRepo } from "./support/blog-render.mjs";

// Batch 1 nav and homepage anchors:
// #41 footer Blog uses site.blogUrl
// #89 footer logo uses site.url (folded from te/34-blog-host-links-red)
// #65 shared header/footer link list, absolute site.url page links, Hero
//     /#sovereign, and #products/#demo reachable without tab interaction.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const { site } = await importRepo("lib/site.ts");
const APEX = site.url as string;
const BLOG = site.blogUrl as string;
const BLOG_ORIGIN = "https://blog.fieldsintelligence.com";

const BUILT = join(ROOT, ".next", "server", "app");
const BUILT_HOME = join(BUILT, "index.html");
const BUILT_BLOG_INDEX = join(BUILT, "blog.html");
const BUILT_POST = join(BUILT, "blog", "a-backdoor-for-the-price-of-lunch.html");
const IN_CI = process.env.CI === "true";
const HAS_BUILD = [BUILT_HOME, BUILT_BLOG_INDEX, BUILT_POST].every((abs) => existsSync(abs));
const skipWithoutBuild = !HAS_BUILD && !IN_CI && "no .next build output (run `npm run build` first)";

function decode(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function anchors(html: string): { href: string; text: string; aria: string }[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
    href: decode(/href="([^"]*)"/.exec(match[1])?.[1] ?? ""),
    text: decode(match[2].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim(),
    aria: decode(/aria-label="([^"]*)"/.exec(match[1])?.[1] ?? ""),
  }));
}

function block(html: string, tag: "header" | "footer"): string {
  const start = html.indexOf(`<${tag}`);
  const end = html.indexOf(`</${tag}>`);
  assert.ok(start >= 0 && end > start, `missing <${tag}>`);
  return html.slice(start, end);
}

function builtHtmlFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else if (name.endsWith(".html") && name !== "_global-error.html") out.push(abs);
    }
  };
  walk(BUILT);
  return out.sort();
}

function footerLogo(html: string): { href: string; aria: string } {
  const logos = anchors(block(html, "footer")).filter((link) =>
    /home$/i.test(link.aria) || link.aria.includes("Intelligence home"),
  );
  assert.equal(logos.length, 1, `expected one footer home logo, found ${logos.length}`);
  return logos[0];
}

test("source: footer Blog link uses the absolute blog host URL", () => {
  const footer = read("components/Footer.tsx");
  const siteSrc = read("lib/site.ts");
  assert.ok(
    footer.includes("site.blogUrl") || siteSrc.includes("site.blogUrl") || /blogUrl/.test(footer + siteSrc),
    "footer Blog href is not built from site.blogUrl",
  );
  assert.equal(
    /href=["']\/blog["']/.test(footer),
    false,
    'Footer.tsx still has href="/blog"',
  );
});

test("source: footer logo uses site.url, not relative /", () => {
  const footer = read("components/Footer.tsx");
  const header = read("components/Header.tsx");
  assert.match(header, /href=\{site\.url\}/, "header logo is not site.url");
  assert.match(footer, /href=\{site\.url\}/, "footer logo is not site.url");
  assert.equal(/href=["']\/["']/.test(footer), false, 'Footer.tsx still has href="/"');
});

test("source: header and footer homepage links come from one shared list in lib/site.ts", () => {
  const siteSrc = read("lib/site.ts");
  const header = read("components/Header.tsx");
  const footer = read("components/Footer.tsx");
  assert.match(siteSrc, /export const nav\b/, "lib/site.ts is missing nav");
  assert.match(
    siteSrc,
    /export const footerNav\b/,
    "lib/site.ts is missing a shared footerNav list",
  );
  assert.match(header, /from "@\/lib\/site"/, "Header does not import from lib/site");
  assert.match(header, /\bnav\b/, "Header does not use the shared nav list");
  assert.match(footer, /from "@\/lib\/site"/, "Footer does not import from lib/site");
  assert.match(footer, /\bfooterNav\b/, "Footer does not use the shared footerNav list");
});

test("source: footer page links and Hero #sovereign are absolute on site.url", () => {
  const siteSrc = read("lib/site.ts");
  const hero = read("components/Hero.tsx");
  const footer = read("components/Footer.tsx");
  assert.match(siteSrc, /\$\{site\.url\}\/how-it-works/, "how-it-works is not absolute on site.url");
  assert.match(siteSrc, /\$\{site\.url\}\/contact/, "contact is not absolute on site.url");
  assert.equal(footer.includes('href="/how-it-works"'), false, "footer still has relative /how-it-works");
  assert.equal(footer.includes('href="/contact"'), false, "footer still has relative /contact");
  assert.ok(
    hero.includes("site.url") && hero.includes("#sovereign"),
    "Hero #sovereign is not absolute on site.url",
  );
  assert.equal(hero.includes('href="/#sovereign"'), false, 'Hero still has href="/#sovereign"');
});

test("source: #products and #demo render without UseCases tab interaction", () => {
  const src = read("components/UseCases.tsx");
  assert.match(src, /<Products\s*\/>/, "UseCases does not render Products");
  assert.match(src, /<ProductDemo\s*\/>/, "UseCases does not render ProductDemo");
  assert.equal(
    /active\.id === ["']banking["']/.test(src),
    false,
    "Products and ProductDemo still render only on the default banking tab",
  );
});

test(
  "built pages: footer Blog is the blog host and footer logo is the apex",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
    const problems: string[] = [];
    for (const abs of builtHtmlFiles()) {
      const html = readFileSync(abs, "utf8");
      if (!html.includes("<footer")) continue;
      const rel = relative(BUILT, abs);
      const logo = footerLogo(html);
      if (logo.href !== APEX && logo.href !== `${APEX}/`) {
        problems.push(`${rel} footer logo href ${JSON.stringify(logo.href)}`);
      }
      const blog = anchors(block(html, "footer")).filter((link) => link.text === "Blog");
      if (blog.length !== 1) {
        problems.push(`${rel} footer has ${blog.length} Blog links`);
        continue;
      }
      if (blog[0].href !== BLOG && blog[0].href !== `${BLOG}/`) {
        problems.push(`${rel} footer Blog href ${JSON.stringify(blog[0].href)}`);
      }
    }
    assert.deepEqual(problems, []);
  },
);

test(
  "blog host: footer logo resolves to the apex, matching the header logo",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
    const pages: ReadonlyArray<readonly [string, string]> = [
      [BUILT_BLOG_INDEX, `${BLOG_ORIGIN}/`],
      [BUILT_POST, `${BLOG_ORIGIN}/a-backdoor-for-the-price-of-lunch`],
    ];
    const problems: string[] = [];
    for (const [abs, base] of pages) {
      const html = readFileSync(abs, "utf8");
      const headerLogo = anchors(block(html, "header")).find((link) =>
        link.aria.includes("Intelligence home"),
      );
      const logo = footerLogo(html);
      const headerResolved = new URL(headerLogo?.href ?? "", base);
      const footerResolved = new URL(logo.href, base);
      if (headerResolved.href !== `${APEX}/` && headerResolved.href !== APEX) {
        problems.push(`${base} header logo resolves to ${headerResolved.href}`);
      }
      if (footerResolved.hostname !== "fieldsintelligence.com" || footerResolved.pathname !== "/") {
        problems.push(
          `${base} footer apex home href ${JSON.stringify(logo.href)} resolves to ${footerResolved.href}, expected ${APEX}/`,
        );
      }
    }
    assert.deepEqual(problems, []);
  },
);

test(
  "built homepage: shared footer links are absolute, and #products/#demo exist",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
    const html = readFileSync(BUILT_HOME, "utf8");
    const footer = anchors(block(html, "footer"));
    const how = footer.filter((link) => link.text === "How it works");
    const contact = footer.filter((link) => link.text === "Contact");
    assert.equal(how.length, 1);
    assert.equal(how[0]?.href, `${APEX}/how-it-works`);
    assert.equal(contact.length, 1);
    assert.equal(contact[0]?.href, `${APEX}/contact`);
    const hero = anchors(html).filter((link) => link.text === "See how it works");
    assert.ok(hero.length >= 1, "hero See how it works link missing");
    assert.equal(hero[0]?.href, `${APEX}/#sovereign`);
    assert.match(html, /\bid="products"/);
    assert.match(html, /\bid="demo"/);
  },
);
