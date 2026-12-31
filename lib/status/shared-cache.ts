import type { StatusPageModel } from "./map";

// Shared read-through entry. TTL is longer than the 60 s freshness window so
// an older entry can still be served while a background refresh runs.
export const STATUS_SHARED_TTL_SECONDS = 7 * 24 * 60 * 60;
export const STATUS_SHARED_FRESH_MS = 60_000;
export const STATUS_REFRESH_LOCK_TTL_SECONDS = 15;
export const STATUS_SHARED_KEY_PREFIX = "fields.status.shared.v1";
export const STATUS_REFRESH_LOCK_KEY_PREFIX = "fields.status.refreshLock.v1";

export type SharedStatusRecord = {
  generation: number;
  savedAt: number;
  page: StatusPageModel;
};

type LockRecord = {
  token: string;
  savedAt: number;
};

type SharedMemory = {
  generation: number;
  record: SharedStatusRecord | null;
  lockToken: string | null;
};

const MEMORY_KEY = Symbol.for("fields.status.shared");

function memory(): SharedMemory {
  const globalStore = globalThis as typeof globalThis & { [MEMORY_KEY]?: SharedMemory };
  if (!globalStore[MEMORY_KEY]) {
    globalStore[MEMORY_KEY] = { generation: 0, record: null, lockToken: null };
  }
  return globalStore[MEMORY_KEY];
}

function envName(): string {
  const env = process.env.VERCEL_ENV?.trim();
  return env || "development";
}

export function statusSharedKey(): string {
  return `${STATUS_SHARED_KEY_PREFIX}.${envName()}`;
}

export function statusRefreshLockKey(): string {
  return `${STATUS_REFRESH_LOCK_KEY_PREFIX}.${envName()}`;
}

function isPageModel(value: unknown): value is StatusPageModel {
  if (typeof value !== "object" || value === null) return false;
  const page = value as Partial<StatusPageModel>;
  return (
    (page.source === "live" || page.source === "fixture") &&
    typeof page.stale === "boolean" &&
    typeof page.checkedAt === "string" &&
    typeof page.historyDays === "number" &&
    typeof page.historyLabel === "string" &&
    Array.isArray(page.monitors)
  );
}

function parseShared(value: unknown): SharedStatusRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { generation?: unknown; savedAt?: unknown; page?: unknown };
  if (typeof record.generation !== "number" || !Number.isFinite(record.generation)) return null;
  if (typeof record.savedAt !== "number" || !Number.isFinite(record.savedAt)) return null;
  if (!isPageModel(record.page)) return null;
  return { generation: record.generation, savedAt: record.savedAt, page: record.page };
}

function parseLock(value: unknown): LockRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { token?: unknown; savedAt?: unknown };
  if (typeof record.token !== "string" || record.token.length === 0) return null;
  if (typeof record.savedAt !== "number" || !Number.isFinite(record.savedAt)) return null;
  return { token: record.token, savedAt: record.savedAt };
}

async function runtimeCache(): Promise<{
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ttl?: number; name?: string }): Promise<void>;
  delete(key: string): Promise<void>;
} | null> {
  try {
    const { getCache } = await import("@vercel/functions");
    return getCache();
  } catch {
    return null;
  }
}

export function resetSharedStatusCache(): void {
  const shared = memory();
  shared.generation += 1;
  shared.record = null;
  shared.lockToken = null;
  void runtimeCache()
    .then((cache) => cache?.delete(statusRefreshLockKey()))
    .catch(() => undefined);
}

export async function clearSharedStatusEntry(): Promise<void> {
  memory().record = null;
  const cache = await runtimeCache();
  if (!cache) return;
  try {
    await cache.delete(statusSharedKey());
  } catch {
    // Ignore cache delete failures; the next read falls through.
  }
}

export function sharedEntryAgeMs(record: SharedStatusRecord, nowMs = Date.now()): number {
  return nowMs - record.savedAt;
}

export function sharedEntryIsFresh(record: SharedStatusRecord, nowMs = Date.now()): boolean {
  return sharedEntryAgeMs(record, nowMs) <= STATUS_SHARED_FRESH_MS;
}

export async function readSharedStatus(): Promise<SharedStatusRecord | null> {
  const cache = await runtimeCache();
  const key = statusSharedKey();
  if (cache) {
    try {
      const parsed = parseShared(await cache.get(key));
      if (parsed && parsed.generation === memory().generation) {
        memory().record = parsed;
        return parsed;
      }
    } catch {
      // Fall through to the process copy when Runtime Cache rejects the read.
    }
  }
  const local = memory().record;
  if (local && local.generation === memory().generation) return local;
  return null;
}

export async function writeSharedStatus(page: StatusPageModel): Promise<void> {
  const record: SharedStatusRecord = {
    generation: memory().generation,
    savedAt: Date.now(),
    page,
  };
  memory().record = record;
  const cache = await runtimeCache();
  const key = statusSharedKey();
  if (cache) {
    try {
      await cache.set(key, record, { ttl: STATUS_SHARED_TTL_SECONDS, name: key });
    } catch {
      // Keep the process copy when Runtime Cache rejects the write.
    }
  }
  console.info("status shared cache written");
}

// Runtime Cache has get/set/delete only, with no atomic set-if-absent. The
// lock writes a random token with a 15 s TTL, then reads the key back. The
// winner is the instance whose token is present on that read. Race window:
// if instance B writes after instance A has already read its own token back,
// both can observe a match and both may call the vendor. The window is the
// time between a successful read-back and a competing write.
export async function acquireStatusRefreshLock(): Promise<boolean> {
  const cache = await runtimeCache();
  const key = statusRefreshLockKey();
  const token = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  if (!cache) {
    if (memory().lockToken) return false;
    memory().lockToken = token;
    return true;
  }
  try {
    const existing = parseLock(await cache.get(key));
    if (existing && Date.now() - existing.savedAt < STATUS_REFRESH_LOCK_TTL_SECONDS * 1000) {
      return false;
    }
    await cache.set(key, { token, savedAt: Date.now() }, { ttl: STATUS_REFRESH_LOCK_TTL_SECONDS, name: key });
    const read = parseLock(await cache.get(key));
    const won = read?.token === token;
    if (won) memory().lockToken = token;
    return won;
  } catch {
    if (memory().lockToken) return false;
    memory().lockToken = token;
    return true;
  }
}

export async function releaseStatusRefreshLock(): Promise<void> {
  const token = memory().lockToken;
  memory().lockToken = null;
  const cache = await runtimeCache();
  if (!cache || !token) return;
  try {
    const current = parseLock(await cache.get(statusRefreshLockKey()));
    if (current?.token === token) await cache.delete(statusRefreshLockKey());
  } catch {
    // Lock TTL expires the key if delete fails.
  }
}
