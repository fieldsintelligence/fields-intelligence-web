import { NextResponse } from "next/server";
import { parseContactPayload, validateContact } from "@/lib/contact";
import { site } from "@/lib/site";

function badRequest(error: string, errors?: Record<string, string>) {
  return NextResponse.json(
    errors ? { ok: false, error, errors } : { ok: false, error },
    { status: 400 },
  );
}

export async function POST(request: Request) {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return badRequest("Invalid JSON.");
  }

  const body = parseContactPayload(parsed);
  if (!body) {
    return badRequest("Invalid contact payload.");
  }

  if (body.website && body.website.trim().length > 0) {
    return NextResponse.json({ ok: true });
  }

  const errors = validateContact(body);
  if (Object.keys(errors).length > 0) {
    return NextResponse.json(
      { ok: false, error: Object.values(errors)[0], errors },
      { status: 400 },
    );
  }

  const summary = [
    `New Fields pilot inquiry`,
    `Name: ${body.name.trim()}`,
    `Email: ${body.email.trim()}`,
    `Organization: ${body.organization.trim()}`,
    `Role: ${body.role || "(not specified)"}`,
    "",
    body.message.trim(),
  ].join("\n");

  if (process.env.NODE_ENV !== "production") {
    console.info(`[contact] to ${site.email}\n${summary}`);
  }

  return NextResponse.json({ ok: true });
}
