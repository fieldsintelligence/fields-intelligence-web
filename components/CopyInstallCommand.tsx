"use client";

import { useState } from "react";

export function CopyInstallCommand({
  command,
  toolTitle,
}: {
  command: string;
  toolTitle: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      className="shrink-0 rounded-lg border border-line bg-chalk px-3 py-2 text-sm font-medium text-navy transition-colors hover:border-navy/25 hover:bg-paper"
      aria-label={
        copied
          ? `Copied install command for ${toolTitle}`
          : `Copy install command for ${toolTitle}`
      }
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
