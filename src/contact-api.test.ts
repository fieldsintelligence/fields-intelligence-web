import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore -- untyped .mjs test helper
import { importRepo } from "./support/blog-render.mjs";

// #23. POST /api/contact must return 400 for empty, missing, non-string, and
// non-object payloads. validateContact must not throw on those inputs.

const { POST } = await importRepo("app/api/contact/route.ts");
const { validateContact } = await importRepo("lib/contact.ts");

const VALID = {
  name: "Ada Lovelace",
  email: "ada@examplebank.com",
  organization: "Example Bank",
  role: "executive",
  message: "We need a pilot that keeps credit files inside our trust boundary.",
};

async function post(body: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const request = new Request("http://localhost/api/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  const response = await POST(request);
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, json };
}

test("validateContact does not throw on an empty object", () => {
  assert.doesNotThrow(() => validateContact({}));
  const errors = validateContact({});
  assert.equal(typeof errors, "object");
  assert.ok(Object.keys(errors).length > 0, "empty object must produce field errors");
});

test("validateContact does not throw on missing or non-string fields", () => {
  assert.doesNotThrow(() => validateContact({ name: "Ada" }));
  assert.doesNotThrow(() =>
    validateContact({
      name: 1,
      email: true,
      organization: null,
      role: ["executive"],
      message: { text: "hello" },
    }),
  );
});

test("POST /api/contact with {} returns 400, not 500", async () => {
  const { status, json } = await post("{}");
  assert.equal(status, 400);
  assert.equal(json.ok, false);
  assert.equal(typeof json.error, "string");
});

test("POST /api/contact with missing fields returns 400", async () => {
  const { status, json } = await post(JSON.stringify({ name: "Ada Lovelace" }));
  assert.equal(status, 400);
  assert.equal(json.ok, false);
});

test("POST /api/contact with non-string fields returns 400", async () => {
  const { status, json } = await post(
    JSON.stringify({
      name: 12,
      email: "ada@examplebank.com",
      organization: "Example Bank",
      message: "We need a pilot that keeps credit files inside our trust boundary.",
    }),
  );
  assert.equal(status, 400);
  assert.equal(json.ok, false);
});

test("POST /api/contact with null, array, or string JSON returns 400", async () => {
  for (const body of ["null", "[]", '"contact"', "42", "true"]) {
    const { status, json } = await post(body);
    assert.equal(status, 400, `${body} status`);
    assert.equal(json.ok, false, `${body} ok`);
  }
});

test("POST /api/contact with invalid JSON still returns 400", async () => {
  const { status, json } = await post("{");
  assert.equal(status, 400);
  assert.equal(json.ok, false);
});

test("POST /api/contact with a valid payload returns 200", async () => {
  const { status, json } = await post(JSON.stringify(VALID));
  assert.equal(status, 200);
  assert.equal(json.ok, true);
});
