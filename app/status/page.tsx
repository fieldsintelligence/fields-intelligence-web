import type { Metadata } from "next";
import { StatusBoard } from "@/components/StatusBoard";
import { loadStatus } from "@/lib/status/load";
import type { StatusPageModel } from "@/lib/status/map";

export const dynamic = "force-dynamic";

const DESCRIPTION =
  "Live status for the Fields Intelligence site, Fields Chat, installers, gateway, and model health routes.";

export const metadata: Metadata = {
  title: "Status",
  description: DESCRIPTION,
  alternates: { canonical: "/status" },
  robots: { index: true, follow: true },
};

async function readStatus(): Promise<StatusPageModel | null> {
  try {
    return await loadStatus();
  } catch {
    return null;
  }
}

export default async function StatusPage() {
  const initial = await readStatus();
  if (!initial) {
    return (
      <div className="border-b border-line bg-chalk">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
          <p className="text-sm font-medium text-navy">Status</p>
          <h1 className="mt-2 font-serif text-4xl font-normal tracking-tight text-navy">
            Service status
          </h1>
          <p className="mt-5 max-w-3xl text-base leading-relaxed text-navy" role="status">
            Status is temporarily unavailable.
          </p>
        </div>
      </div>
    );
  }
  return <StatusBoard initial={initial} />;
}
