import type { Metadata } from "next";
import { ToolCatalog } from "@/components/ToolCatalog";
import { TOOLS } from "@/lib/tools";

const DESCRIPTION =
  "Command-line tools from Fields Intelligence. fi-token is a standalone OIDC sign-in helper for CLI clients and harnesses.";

export const metadata: Metadata = {
  title: "Tools",
  description: DESCRIPTION,
  alternates: { canonical: "/tools" },
  openGraph: {
    title: "Tools · Fields Intelligence",
    description: DESCRIPTION,
    url: "/tools",
    type: "website",
  },
  twitter: {
    title: "Tools · Fields Intelligence",
    description: DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function ToolsPage() {
  return (
    <div className="border-b border-line bg-chalk">
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
        <div className="max-w-3xl">
          <p className="text-sm font-medium text-brass">Tools</p>
          <h1 className="mt-3 font-serif text-4xl font-normal tracking-tight text-navy sm:text-5xl">
            Command-line tools from Fields Intelligence.
          </h1>
          <div aria-hidden="true" className="mt-5 h-px w-16 bg-brass" />
          <p className="mt-6 text-lg leading-relaxed text-slate">
            Install a Fields Intelligence tool, then use it from your own
            terminal. Each entry lists what the tool does and the command that
            installs it.
          </p>
        </div>
        <ToolCatalog tools={TOOLS} />
      </div>
    </div>
  );
}
