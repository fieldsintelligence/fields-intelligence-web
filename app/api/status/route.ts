import { loadStatus } from "@/lib/status/load";
import type { StatusPageModel } from "@/lib/status/map";

function cacheHeaders(payload: StatusPageModel | null, status: number): HeadersInit {
  if (status === 503) return { "Cache-Control": "no-store" };
  if (process.env.VERCEL_ENV !== "production") return { "Cache-Control": "no-store" };
  const value = payload?.stale
    ? "public, s-maxage=15"
    : "public, s-maxage=60, stale-while-revalidate=300";
  return {
    "Cache-Control": value,
    "Vercel-CDN-Cache-Control": value,
  };
}

export async function GET() {
  try {
    const payload = await loadStatus();
    return Response.json(payload, {
      headers: cacheHeaders(payload, 200),
    });
  } catch {
    return Response.json(
      { error: "Status is temporarily unavailable." },
      { status: 503, headers: cacheHeaders(null, 503) },
    );
  }
}
