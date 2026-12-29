import { loadStatus } from "@/lib/status/load";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const payload = await loadStatus();
    return Response.json(payload, {
      headers: {
        "Cache-Control": "private, max-age=0, must-revalidate",
      },
    });
  } catch {
    return Response.json(
      { error: "Status is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
