import type { Metadata } from "next";
import { StatusBoard } from "@/components/StatusBoard";
import { loadStatusFromSharedCache } from "@/lib/status/load";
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
    return await loadStatusFromSharedCache();
  } catch {
    return null;
  }
}

export default async function StatusPage() {
  const initial = await readStatus();
  if (!initial) {
    return <StatusBoard initial={null} />;
  }
  return <StatusBoard initial={initial} />;
}
