import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
// @ts-ignore -- untyped .mjs test helper
import { ROOT, decodeEntities, importRepo, renderPost, textOf } from "./support/blog-render.mjs";
// @ts-ignore -- untyped .mjs test helper
import { wordingGuardHits } from "./support/blog-wording-guard.mjs";

const BLOG_DIR = join(ROOT, "content", "blog");

function posts(): string[] {
  return readdirSync(BLOG_DIR)
    .filter((name) => name.endsWith(".md"))
    .sort();
}

function frontmatterDate(markdown: string): { date: string; dateDisplay: string } {
  const date = /^date:\s*(\d{4}-\d{2}-\d{2})\s*$/m.exec(markdown)?.[1];
  assert.ok(date, "post is missing a YYYY-MM-DD date");
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)!;
  return { date, dateDisplay: `${months[Number(month) - 1]} ${Number(day)}, ${year}` };
}

test("wording guard catches issue references, status words, and extra dates", () => {
  const allowed = { date: "2026-10-21", dateDisplay: "October 21, 2026" };
  assert.deepEqual(wordingGuardHits(`date: ${allowed.date} shown as ${allowed.dateDisplay}`, allowed), []);
  for (const bad of [
    "fixed in #38",
    "see https://github.com/fieldsintelligence/fields-intelligence-web/issues/38",
    "This is live now.",
    "Rolling out next week.",
    "planned for Q4",
    "a pilot customer",
    "It shipped last week.",
    "Coming soon to every bank.",
    "now in beta",
    "work in progress",
    "on our roadmap",
    "This is currently disabled.",
    "targeted for Q1",
    "q2 delivery",
    "by Q3",
    "Q4 target",
    "shipped 2026-10-20",
    "on 10/20/2026",
    "since September",
    "due Nov 3",
    "in 2027",
    "the feature lives behind a flag",
    "rolled out last week",
    "planning a launch",
    "two pilots underway",
    "shipping next week",
    "coming-soon page",
    "in-progress work",
    "rolling\u00a0out tomorrow",
    "li\u200bve now",
    "currently\u200c disabled",
    "fixed in #\uff13\uff18",
    "fixed in #\u0663\u0668",
    "l\u0456ve now",
  ]) {
    assert.ok(wordingGuardHits(bad, allowed).length > 0, `guard missed: ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(
    wordingGuardHits("This attack lived in an add-on. Qwen2.5-7B, 50 of 50, $8, status/2108071329790370027", allowed),
    [],
  );
  assert.deepEqual(wordingGuardHits("Nobody can today. The alphabet, betas aside, Q5 and Q10.", allowed), []);
});

test("wording guard covers every content/blog/*.md source and rendered post", async () => {
  const found = posts();
  assert.ok(found.length >= 2, `found ${found.length} posts`);
  const blog = await importRepo("lib/blog.ts");
  for (const name of found) {
    const markdown = readFileSync(join(BLOG_DIR, name), "utf8");
    const allowed = frontmatterDate(markdown);
    assert.deepEqual(wordingGuardHits(markdown, allowed), [], `${name} source`);
    const slug = name.replace(/\.md$/, "");
    const post = blog.getPost(slug);
    assert.ok(post, `${slug} is missing`);
    const { html } = await renderPost(slug);
    assert.deepEqual(wordingGuardHits(decodeEntities(html), allowed), [], `${name} rendered HTML`);
    assert.deepEqual(wordingGuardHits(textOf(html), allowed), [], `${name} rendered text`);
  }
});
