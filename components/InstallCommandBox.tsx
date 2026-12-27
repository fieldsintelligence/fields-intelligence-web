"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CopyInstallCommand } from "@/components/CopyInstallCommand";
import {
  detectInstallPlatform,
  type ToolInstallCommand,
} from "@/lib/tools";

const UNIX_PLATFORM = "macOS & Linux";
const WINDOWS_PLATFORM = "Windows";

function defaultInstall(commands: readonly ToolInstallCommand[]): ToolInstallCommand | undefined {
  return commands.find((entry) => entry.platform === UNIX_PLATFORM) ?? commands[0];
}

function commandForDetectedPlatform(
  commands: readonly ToolInstallCommand[],
  detected: ReturnType<typeof detectInstallPlatform>,
): ToolInstallCommand | undefined {
  if (detected === WINDOWS_PLATFORM) {
    return commands.find((entry) => entry.platform === WINDOWS_PLATFORM);
  }
  return defaultInstall(commands);
}

function tabClassName(selected: boolean): string {
  const base =
    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass";
  return selected
    ? `${base} bg-navy text-chalk`
    : `${base} text-slate hover:bg-paper hover:text-navy`;
}

export function InstallCommandBox({
  commands,
}: {
  commands: readonly ToolInstallCommand[];
}) {
  const initial = defaultInstall(commands);
  const [activePlatform, setActivePlatform] = useState(initial?.platform ?? UNIX_PLATFORM);
  const chosenByUser = useRef(false);
  const tabsId = useId();
  const showTabs = commands.length > 1;
  const active = commands.find((entry) => entry.platform === activePlatform) ?? initial;

  useEffect(() => {
    if (!showTabs || chosenByUser.current) return;
    const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
    const detected = detectInstallPlatform(
      navigator.userAgent,
      uaData?.platform || navigator.platform,
    );
    const match = commandForDetectedPlatform(commands, detected);
    if (match) setActivePlatform(match.platform);
  }, [commands, showTabs]);

  if (!active) return null;

  const selectPlatform = (platform: string) => {
    chosenByUser.current = true;
    setActivePlatform(platform);
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") {
      return;
    }
    event.preventDefault();
    const last = commands.length - 1;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowRight"
            ? (index + 1) % commands.length
            : (index - 1 + commands.length) % commands.length;
    const next = commands[nextIndex];
    if (!next) return;
    selectPlatform(next.platform);
    const nextTab = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex];
    nextTab?.focus();
  };

  const panelId = `${tabsId}-panel`;
  const activeIndex = commands.findIndex((entry) => entry.platform === active.platform);
  const commandBox = (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-chalk px-4 py-2">
      <pre className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-sm leading-relaxed text-navy">
        <code>{active.command}</code>
      </pre>
      <CopyInstallCommand key={active.command} command={active.command} platform={active.platform} />
    </div>
  );

  return (
    <div>
      {showTabs ? (
        <div role="tablist" aria-label="Install platform" className="mb-2 flex flex-wrap gap-1">
          {commands.map((install, index) => {
            const selected = install.platform === active.platform;
            return (
              <button
                key={install.platform}
                type="button"
                role="tab"
                id={`${tabsId}-tab-${index}`}
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                className={tabClassName(selected)}
                onClick={() => selectPlatform(install.platform)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                {install.platform}
              </button>
            );
          })}
        </div>
      ) : null}
      {showTabs ? (
        <div role="tabpanel" id={panelId} aria-labelledby={`${tabsId}-tab-${activeIndex}`}>
          {commandBox}
        </div>
      ) : (
        commandBox
      )}
    </div>
  );
}
