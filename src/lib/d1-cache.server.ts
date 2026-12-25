import { getRequestEnv } from "./request-context.server";

// Cache persisten lintas-isolate di D1 ACTIVITY_DB, tabel terpisah
// stream_cache (bukan tabel aktivitas akun). Cache API terbukti
// tidak menyimpan untuk Worker ini dan memori per-isolate membuat
// muatan dingin mengulang augment/probe penuh. Isi hanya data
// publik hasil scrape (daftar server/berita), tanpa data pengguna.
// Semua kegagalan D1 ditelan: cache adalah optimasi, bukan syarat.
interface D1Prepared {
  bind: (...values: unknown[]) => D1Prepared;
  first: <T>() => Promise<T | null>;
  run: () => Promise<unknown>;
}
interface D1Database {
  prepare: (sql: string) => D1Prepared;
}

function db(): D1Database | null {
  const env = getRequestEnv() as { ACTIVITY_DB?: unknown } | undefined;
  const candidate = env?.ACTIVITY_DB as Partial<D1Database> | undefined;
  return candidate && typeof candidate.prepare === "function"
    ? (candidate as D1Database)
    : null;
}

let tableReady: Promise<boolean> | null = null;
function ensureTable(database: D1Database): Promise<boolean> {
  if (!tableReady) {
    tableReady = database
      .prepare(
        "CREATE TABLE IF NOT EXISTS stream_cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, stored_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)",
      )
      .run()
      .then(() => true)
      .catch(() => {
        tableReady = null;
        return false;
      });
  }
  return tableReady;
}

export interface D1CacheEntry<T> {
  value: T;
  storedAt: number;
  expiresAt: number;
}

export async function readD1Cache<T>(key: string): Promise<D1CacheEntry<T> | null> {
  const database = db();
  if (!database) return null;
  try {
    if (!(await ensureTable(database))) return null;
    const row = await Promise.race([
      database
        .prepare("SELECT v, stored_at, expires_at FROM stream_cache WHERE k = ?")
        .bind(key)
        .first<{ v: string; stored_at: number; expires_at: number }>(),
      new Promise<null>((r) => setTimeout(() => r(null), 1200)),
    ]);
    if (!row) return null;
    return {
      value: JSON.parse(row.v) as T,
      storedAt: Number(row.stored_at) || 0,
      expiresAt: Number(row.expires_at) || 0,
    };
  } catch {
    return null;
  }
}

export async function writeD1Cache(
  key: string,
  value: unknown,
  ttlMs: number,
): Promise<void> {
  const database = db();
  if (!database) return;
  try {
    const text = JSON.stringify(value);
    if (!text || text.length > 512 * 1024) return;
    if (!(await ensureTable(database))) return;
    const now = Date.now();
    await database
      .prepare(
        "INSERT INTO stream_cache (k, v, stored_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, stored_at = excluded.stored_at, expires_at = excluded.expires_at",
      )
      .bind(key, text, now, now + ttlMs)
      .run();
  } catch {
    // abaikan: muatan berikutnya menghitung ulang
  }
}
