import type { StatusPageModel } from "./map";

// Durable last-good snapshot. Runtime Cache TTL is 7 days, above the 24 h floor.
export const STATUS_SNAPSHOT_TTL_SECONDS = 7 * 24 * 60 * 60;
export const STATUS_SNAPSHOT_KEY = "fields.status.lastGood.v1";

type SnapshotRecord = {
  generation: number;
  savedAt: number;
  page: StatusPageModel;
};

type SnapshotMemory = {
  generation: number;
  record: SnapshotRecord | null;
};

const MEMORY_KEY = Symbol.for("fields.status.snapshot");

function memory(): SnapshotMemory {
  const globalStore = globalThis as typeof globalThis & { [MEMORY_KEY]?: SnapshotMemory };
  if (!globalStore[MEMORY_KEY]) {
    globalStore[MEMORY_KEY] = { generation: 0, record: null };
  }
  return globalStore[MEMORY_KEY];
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

function parseRecord(value: unknown): SnapshotRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { generation?: unknown; savedAt?: unknown; page?: unknown };
  if (typeof record.generation !== "number" || !Number.isFinite(record.generation)) return null;
  if (typeof record.savedAt !== "number" || !Number.isFinite(record.savedAt)) return null;
  if (!isPageModel(record.page)) return null;
  if (record.page.source !== "live") return null;
  return { generation: record.generation, savedAt: record.savedAt, page: record.page };
}

function isFresh(record: SnapshotRecord): boolean {
  if (record.generation !== memory().generation) return false;
  return Date.now() - record.savedAt <= STATUS_SNAPSHOT_TTL_SECONDS * 1000;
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

async function readDataCache(): Promise<SnapshotRecord | null> {
  try {
    const { unstable_cache } = await import("next/cache");
    const read = unstable_cache(
      async () => memory().record,
      [STATUS_SNAPSHOT_KEY, String(memory().generation)],
      { revalidate: STATUS_SNAPSHOT_TTL_SECONDS, tags: [STATUS_SNAPSHOT_KEY] },
    );
    return parseRecord(await read());
  } catch {
    return null;
  }
}

async function writeDataCache(record: SnapshotRecord): Promise<void> {
  try {
    const { revalidateTag, unstable_cache } = await import("next/cache");
    revalidateTag(STATUS_SNAPSHOT_KEY, { expire: 0 });
    const write = unstable_cache(
      async () => record,
      [STATUS_SNAPSHOT_KEY, String(record.generation), String(record.savedAt)],
      { revalidate: STATUS_SNAPSHOT_TTL_SECONDS, tags: [STATUS_SNAPSHOT_KEY] },
    );
    await write();
  } catch {
    // Data Cache is unavailable outside the Next.js runtime.
  }
}

export function resetStatusSnapshot(): void {
  const shared = memory();
  shared.generation += 1;
  shared.record = null;
  void runtimeCache().then((cache) => cache?.delete(STATUS_SNAPSHOT_KEY)).catch(() => undefined);
}

export async function writeStatusSnapshot(page: StatusPageModel): Promise<void> {
  if (page.source !== "live") return;
  const record: SnapshotRecord = {
    generation: memory().generation,
    savedAt: Date.now(),
    page,
  };
  memory().record = record;
  const cache = await runtimeCache();
  if (cache) {
    try {
      await cache.set(STATUS_SNAPSHOT_KEY, record, {
        ttl: STATUS_SNAPSHOT_TTL_SECONDS,
        name: STATUS_SNAPSHOT_KEY,
      });
      return;
    } catch {
      // Fall through to the Data Cache when Runtime Cache rejects the write.
    }
  }
  await writeDataCache(record);
}

export async function readStatusSnapshot(): Promise<StatusPageModel | null> {
  const cache = await runtimeCache();
  if (cache) {
    try {
      const parsed = parseRecord(await cache.get(STATUS_SNAPSHOT_KEY));
      if (parsed && isFresh(parsed)) {
        memory().record = parsed;
        return parsed.page;
      }
    } catch {
      // Fall through to the Data Cache and the process snapshot.
    }
  } else {
    const data = await readDataCache();
    if (data && isFresh(data)) {
      memory().record = data;
      return data.page;
    }
  }
  const local = memory().record;
  if (local && isFresh(local) && local.page.source === "live") return local.page;
  return null;
}
