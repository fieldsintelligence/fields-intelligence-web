import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore -- untyped .mjs test helper
import { importRepo } from "./support/blog-render.mjs";

const VALID = [
  "a",
  "a-backdoor-for-the-price-of-lunch",
  "zero-retention-isnt-zero-if-someone-still-reads-your-prompts-for-safety",
  "post2",
  "a1-b2",
];

const INVALID = [
  "",
  "Hello",
  "foo_bar",
  "-foo",
  "foo-",
  "foo--bar",
  "foo bar",
  "foo.md",
  "foo/bar",
  "foo.bar",
  "Ä",
];

test("blog slugs: valid names match the slug pattern", async () => {
  const blog = await importRepo("lib/blog.ts");
  assert.equal(typeof blog.isValidBlogSlug, "function", "lib/blog.ts must export isValidBlogSlug");
  for (const slug of VALID) {
    assert.equal(blog.isValidBlogSlug(slug), true, slug);
  }
  for (const post of blog.getPosts()) {
    assert.equal(blog.isValidBlogSlug(post.slug), true, post.slug);
  }
});

test("blog slugs: invalid names are rejected so a bad file name fails the build", async () => {
  const blog = await importRepo("lib/blog.ts");
  assert.equal(typeof blog.isValidBlogSlug, "function", "lib/blog.ts must export isValidBlogSlug");
  assert.equal(typeof blog.assertValidBlogSlug, "function", "lib/blog.ts must export assertValidBlogSlug");
  for (const slug of INVALID) {
    assert.equal(blog.isValidBlogSlug(slug), false, JSON.stringify(slug));
    assert.throws(() => blog.assertValidBlogSlug(slug), /slug/i, JSON.stringify(slug));
  }
});
