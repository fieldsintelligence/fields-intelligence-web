"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { StatusDay, StatusMonitor, StatusPageModel } from "@/lib/status/map";
import { statusDataAgeIsStale } from "@/lib/status/stale";
import { truncateUptimePercent } from "@/lib/status/uptime";

const HISTORY_LINE_1 =
  "Daily uptime for the last 90 days, where status is captured every 5 minutes and refreshed here every minute.";
const HISTORY_LINE_2 =
  "Statuses shown below are reported as of the \"last checked\" time, and may be delayed up to an additional 60 seconds. For models, latency is unrelated to inference speed.";

const STATE_LABEL: Record<StatusMonitor["state"], string> = {
  up: "Up",
  down: "Down",
  standby: "Standby",
  unknown: "Unknown",
};

function stateDot(state: StatusMonitor["state"]): string {
  if (state === "up") return "bg-[#166534]";
  if (state === "down") return "bg-[#991b1b]";
  if (state === "unknown") return "border-2 border-[#57534e] bg-transparent";
  return "bg-[#d1d5db] ring-1 ring-[#9ca3af]";
}

function latencyTone(ms: number | null): { bucket: string; className: string } {
  if (ms === null) return { bucket: "No latency data", className: "text-navy" };
  if (ms < 300) return { bucket: "fast", className: "text-[#22c55e]" };
  if (ms <= 500) return { bucket: "moderate", className: "text-[#f97316]" };
  return { bucket: "slow", className: "text-[#ef4444]" };
}

function displayedUptime(value: number): string {
  return truncateUptimePercent(value).toFixed(1);
}

function barTone(day: StatusDay): { label: string; className: string } {
  if (day.uptime === null) {
    return { label: "No data", className: "border border-[#a8a29e] bg-transparent" };
  }
  const uptime = truncateUptimePercent(day.uptime);
  if (uptime >= 100) return { label: "100% uptime", className: "bg-[#166534]" };
  if (uptime >= 95) return { label: "Below 100% uptime", className: "bg-[#854d0e]" };
  return { label: "Below 95% uptime", className: "bg-[#991b1b]" };
}

function stateLabel(monitor: StatusMonitor): string {
  const state = STATE_LABEL[monitor.state];
  if (monitor.state === "unknown" || monitor.allTimeUptime === null || monitor.allTimeUptime === undefined) {
    return state;
  }
  return `${state} · Uptime: ${displayedUptime(monitor.allTimeUptime)}%`;
}

function formatCheckedUtc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function formatCheckedInZone(iso: string, timeZone: string): string {
  const fallback = formatCheckedUtc(iso);
  const date = new Date(iso);
  if (!timeZone || Number.isNaN(date.getTime())) return fallback;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
    const zone = value("timeZoneName");
    const year = value("year");
    const month = value("month");
    const day = value("day");
    const hour = value("hour");
    const minute = value("minute");
    const second = value("second");
    if (!zone || !year || !month || !day || hour === "" || !minute || !second) return fallback;
    return `${year}-${month}-${day} ${hour}:${minute}:${second} ${zone}`;
  } catch {
    return fallback;
  }
}

function subscribeToBrowserZone(): () => void {
  return () => {};
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
}

function serverTimeZone(): string {
  return "";
}

function LastChecked({ iso }: { iso: string }) {
  const timeZone = useSyncExternalStore(subscribeToBrowserZone, browserTimeZone, serverTimeZone);
  const label = timeZone ? formatCheckedInZone(iso, timeZone) : formatCheckedUtc(iso);
  return <time dateTime={iso}>{label}</time>;
}

function MonitorChecked({ iso }: { iso: string | null }) {
  if (!iso) return <>Checked: —</>;
  return (
    <>
      Checked: <LastChecked iso={iso} />
    </>
  );
}

function DayBars({ days }: { days: StatusDay[] }) {
  return (
    <ol className="flex min-w-0 flex-1 items-end gap-px overflow-hidden" aria-label="Daily uptime">
      {days.map((day) => {
        const tone = barTone(day);
        const percent = day.uptime === null ? "No data" : `${truncateUptimePercent(day.uptime)}%`;
        const tip = `${day.date}: ${percent}`;
        return (
          <li key={day.date} className="min-w-0 max-w-2 flex-1">
            <span
              title={tip}
              aria-hidden="true"
              className={`block h-8 w-full rounded-[1px] ${tone.className}`}
            />
            <span className="sr-only">{`${tip}. ${tone.label}`}</span>
          </li>
        );
      })}
    </ol>
  );
}

function clientModelIsStale(model: StatusPageModel, nowMs: number): boolean {
  return model.stale || statusDataAgeIsStale(model.monitors, model.checkedAt, nowMs);
}

export function StatusBoard({ initial }: { initial: StatusPageModel | null }) {
  const [model, setModel] = useState(initial);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const response = await fetch("/api/status");
        if (!response.ok) return;
        const next = (await response.json()) as StatusPageModel;
        if (!cancelled && Array.isArray(next.monitors)) {
          setModel(next);
          setNowMs(Date.now());
        }
      } catch {
        // Keep the last rendered status if a refresh fails.
      }
    }
    setNowMs(Date.now());
    void refresh();
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      void refresh();
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (!model) {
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

  const stale = nowMs === null ? model.stale : clientModelIsStale(model, nowMs);

  return (
    <div className="border-b border-line bg-chalk">
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
        <p className="text-sm font-medium text-navy">Status</p>
        <h1 className="mt-2 font-serif text-4xl font-normal tracking-tight text-navy">
          Service status
        </h1>
        <div aria-hidden="true" className="mt-5 h-px w-16 bg-brass" />
        <p className="mt-5 max-w-3xl text-base leading-relaxed text-navy">{HISTORY_LINE_1}</p>
        <p className="mt-3 max-w-3xl text-base leading-relaxed text-navy">
          <em>{HISTORY_LINE_2}</em>
        </p>
        {model.source === "fixture" ? (
          <p className="mt-4 rounded-lg border border-line bg-cream px-4 py-3 text-sm text-navy" role="status">
            Preview data. This is invented fixture status, not a live reading.
          </p>
        ) : null}
        {stale ? (
          <p className="mt-4 rounded-lg border border-line bg-cream px-4 py-3 text-sm text-navy" role="status">
            The latest check did not complete. Some readings may be out of date.
          </p>
        ) : null}
        <ul className="mt-8 space-y-4">
          {model.monitors.map((monitor) => {
            const latency = latencyTone(monitor.averageResponseMs);
            const latencyText =
              monitor.averageResponseMs === null
                ? "No latency data"
                : `${Math.round(monitor.averageResponseMs)} ms`;
            return (
              <li
                key={monitor.name}
                data-monitor-row=""
                className="rounded-xl border border-line bg-cream p-4 sm:p-5"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
                  <div className="flex min-w-48 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-4 w-4 shrink-0 rounded-full ${stateDot(monitor.state)}`}
                    />
                    <div>
                      <p className="font-medium text-navy">{monitor.name}</p>
                      <p className="text-sm text-navy">{stateLabel(monitor)}</p>
                      <p className="text-sm text-navy">
                        <MonitorChecked iso={monitor.lastCheckedAt} />
                      </p>
                    </div>
                  </div>
                  <p className={`shrink-0 whitespace-nowrap text-2xl font-bold tabular-nums ${latency.className}`}>
                    {latencyText}
                    {monitor.averageResponseMs === null ? null : (
                      <span className="sr-only"> {latency.bucket}</span>
                    )}
                  </p>
                  <DayBars days={monitor.days} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
