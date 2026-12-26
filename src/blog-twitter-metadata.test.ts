import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-ignore -- untyped .mjs test helper
import { importRepo } from "./support/blog-render.mjs";

// #51. Blog posts must set twitter title and description from the post, not
// inherit the site-wide twitter metadata from app/layout.tsx.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUILT = join(ROOT, ".next", "server", "app", "blog");
const IN_CI = process.env.CI === "true";
const POSTS = readdirSync(join(ROOT, "content", "blog"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => name.slice(0, -".md".length))
  .sort();
const HAS_BUILD = POSTS.every((slug) => existsSync(join(BUILT, `${slug}.html`)));
const skipWithoutBuild = !HAS_BUILD && !IN_CI && "no .next build output (run `npm run build` first)";

const { generateMetadata } = await importRepo("app/blog/[slug]/page.tsx");
const { getPost } = await importRepo("lib/blog.ts");
const { site } = await importRepo("lib/site.ts");

function meta(html: string, attr: "name" | "property", key: string): string[] {
  const pattern = new RegExp(`<meta\\b[^>]*\\b${attr}="${key}"[^>]*>`, "g");
  return [...html.matchAll(pattern)].map((match) => {
    const content = /\bcontent="([^"]*)"/.exec(match[0]);
    return content?.[1] ?? "";
  });
}

test("generateMetadata sets post twitter title and description", async () => {
  assert.ok(POSTS.length >= 2, `found ${POSTS.length} posts`);
  for (const slug of POSTS) {
    const post = getPost(slug);
    assert.ok(post, slug);
    const metadata = await generateMetadata({ params: Promise.resolve({ slug }) });
    assert.equal(metadata.description, post.description, slug);
    assert.equal(metadata.openGraph?.description, post.description, slug);
    assert.ok(metadata.twitter, `${slug} is missing twitter metadata`);
    assert.equal(metadata.twitter?.description, post.description, `${slug} twitter.description`);
    assert.notEqual(
      metadata.twitter?.description,
      site.description,
      `${slug} twitter.description still uses the site default`,
    );
    const twitterTitle =
      typeof metadata.twitter?.title === "string"
        ? metadata.twitter.title
        : metadata.twitter?.title && "absolute" in metadata.twitter.title
          ? metadata.twitter.title.absolute
          : metadata.twitter?.title && "default" in metadata.twitter.title
            ? metadata.twitter.title.default
            : undefined;
    assert.equal(twitterTitle, post.title, `${slug} twitter.title`);
  }
});

test(
  "built blog posts emit post twitter:description and twitter:title",
  { skip: skipWithoutBuild },
  () => {
    assert.ok(HAS_BUILD, "CI=true but .next build output is missing");
    for (const slug of POSTS) {
      const post = getPost(slug);
      assert.ok(post, slug);
      const html = readFileSync(join(BUILT, `${slug}.html`), "utf8");
      assert.deepEqual(meta(html, "name", "description"), [post.description], slug);
      assert.deepEqual(meta(html, "property", "og:description"), [post.description], slug);
      assert.deepEqual(meta(html, "name", "twitter:description"), [post.description], slug);
      const twitterTitle = meta(html, "name", "twitter:title");
      assert.equal(twitterTitle.length, 1, slug);
      assert.ok(
        twitterTitle[0] === post.title || twitterTitle[0]?.startsWith(post.title),
        `${slug} twitter:title is ${JSON.stringify(twitterTitle[0])}`,
      );
      assert.notEqual(twitterTitle[0], "Fields Intelligence · Sovereign AI for NPI", slug);
    }
  },
);
