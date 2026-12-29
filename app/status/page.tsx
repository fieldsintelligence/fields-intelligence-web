import type { Metadata } from "next";
import { StatusBoard } from "@/components/StatusBoard";
import { loadStatus } from "@/lib/status/load";

export const dynamic = "force-dynamic";

const DESCRIPTION =
  "Live status for the Fields Intelligence site, Fields Chat, installers, gateway, and model health routes.";

export const metadata: Metadata = {
  title: "Status",
  description: DESCRIPTION,
  alternates: { canonical: "/status" },
  robots: { index: true, follow: true },
};

export default async function StatusPage() {
  const initial = await loadStatus();
  return <StatusBoard initial={initial} />;
}
