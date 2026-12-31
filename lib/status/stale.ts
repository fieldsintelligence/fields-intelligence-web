import { STATUS_DATA_STALE_MS } from "./monitors";
import type { StatusPageModel } from "./map";

export function statusDataAgeIsStale(
  monitors: { lastCheckedAt: string | null }[],
  checkedAt: string,
  nowMs: number,
): boolean {
  let newestMs: number | null = null;
  for (const monitor of monitors) {
    if (!monitor.lastCheckedAt) continue;
    const parsed = Date.parse(monitor.lastCheckedAt);
    if (!Number.isFinite(parsed)) continue;
    if (newestMs === null || parsed > newestMs) newestMs = parsed;
  }
  const ageSource = newestMs ?? Date.parse(checkedAt);
  if (!Number.isFinite(ageSource)) return false;
  return nowMs - ageSource > STATUS_DATA_STALE_MS;
}

export function withCurrentDataAge(page: StatusPageModel, nowMs = Date.now()): StatusPageModel {
  if (page.stale) return page;
  if (!statusDataAgeIsStale(page.monitors, page.checkedAt, nowMs)) return page;
  return { ...page, stale: true };
}
