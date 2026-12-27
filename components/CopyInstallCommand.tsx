"use client";

import { useEffect, useState } from "react";

function CopyIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
    >
      <rect x="8.25" y="8.25" width="10.5" height="10.5" rx="2" />
      <rect x="5.25" y="5.25" width="10.5" height="10.5" rx="2" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M5 12.5 9.5 17 19 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CopyInstallCommand({
  command,
  platform,
}: {
  command: string;
  platform: string;
}) {
  const [copied, setCopied] = useState(false);
  const copyLabel = `Copy ${platform} install command`;

  useEffect(() => {
    setCopied(false);
  }, [command, platform]);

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
      title={copied ? "Copied" : copyLabel}
      aria-label={copied ? "Copied" : copyLabel}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-navy transition-colors hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}
