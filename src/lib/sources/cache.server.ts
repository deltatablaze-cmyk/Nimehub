import { backgroundRefresh } from "../request-context.server";

interface Entry {
  value: unknown;
  expires: number;
  storedAt: number;
}

const MAX_ENTRIES = 250;
const store = new Map<string, Entry>();
const inFlight = new Map<string, Promise<unknown>>();

// Nilai cache tidak boleh dimutasi pemanggil (daftar server hasil
// augment pernah di-unshift/push langsung ke array cache sehingga
// muatan berikutnya meng-augment ulang / daftar membengkak).
// Simpan salinan, sajikan salinan.
export function cloneCacheValue<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function put(key: string, value: unknown, ttlMs: number) {
  store.delete(key);
  if (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  const now = Date.now();
  store.set(key, { value: cloneCacheValue(value), expires: now + ttlMs, storedAt: now });
}

function refresh<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  stale: Entry | undefined,
  opts?: CacheOpts,
): Promise<T> {
  const pending = inFlight.get(key);
  if (pending) {
    // Promise loader dari request sebelumnya (refresh latar) tidak boleh
    // di-await request lain: runtime menolaknya ("promise was created
    // by a request that has since ended"). Tangkap dan mulai segar.
    return (pending as Promise<T>).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (/promise was created by a request|cross.request/i.test(message)) {
        if (inFlight.get(key) === pending) inFlight.delete(key);
        return refresh(key, ttlMs, loader, stale, opts);
      }
      throw error;
    });
  }

  const run = (async (): Promise<T> => {
    try {
      const value = await loader();
      if (opts?.shouldCache && !opts.shouldCache(value as never)) return value;
      put(key, value, ttlMs);
      if (opts?.persistent) {
        const entry = store.get(key);
        if (entry) writePersistent(key, entry, ttlMs, opts.staleMs ?? 0);
      }
      return value;
    } catch (error) {
      if (stale && Date.now() - stale.storedAt < ttlMs + (opts?.staleMs ?? ttlMs)) {
        console.warn(`[cache] ${key} gagal diperbarui, memakai data lama`);
        // Jangan hantam sumber tiap request: coba lagi paling cepat 1 menit,
        // data lama tetap disajikan selama masih dalam jendela stale.
        stale.expires = Date.now() + 60 * 1000;
        return cloneCacheValue(stale.value) as T;
      }
      throw error;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, run);
  return run;
}

// Hasil dipakai ulang selama TTL, request kembar digabung, dan data lama
// dipakai kalau sumber gagal. Dengan opts.staleMs (stale-while-revalidate),
// data yang baru kedaluwarsa langsung disajikan apa adanya sementara
// scraping ulang berjalan di latar (ctx.waitUntil) — pengunjung tidak lagi
// menunggu scraping 8 sumber hanya karena TTL habis. Tanpa staleMs
// perilaku lama dipertahankan (wajib untuk stream URL, jangan basi).
interface CacheOpts {
  staleMs?: number;
  // Simpan juga di Cloudflare Cache API: cache memori per-isolate membuat
  // alokasi rak beranda berotasi antar-muatan (isolate/colo berbeda =
  // subset sumber berbeda). Persisten membuat semua muatan dalam TTL
  // melihat susunan yang sama.
  persistent?: boolean;
  // Hasil yang tidak memenuhi syarat (mis. daftar kosong) tidak disimpan,
  // supaya kegagalan sesaat sumber tidak membekukan halaman kosong.
  shouldCache?: (value: never) => boolean;
}

type EdgeCache = {
  match: (req: Request) => Promise<Response | undefined>;
  put: (req: Request, res: Response) => Promise<void>;
};
function edgeCache(): EdgeCache | null {
  try {
    return ((globalThis as { caches?: { default?: EdgeCache } }).caches?.default ?? null);
  } catch {
    return null;
  }
}
function persistentRequest(key: string): Request {
  return new Request(
    `https://nimehub-data-cache.internal/v2/${encodeURIComponent(key)}`,
  );
}
async function readPersistent<T>(key: string): Promise<Entry | undefined> {
  const cache = edgeCache();
  if (!cache) return undefined;
  try {
    const hit = await cache.match(persistentRequest(key));
    if (!hit) return undefined;
    const data = (await hit.json()) as { storedAt: number; expires: number; value: T };
    if (typeof data?.storedAt !== "number" || typeof data?.expires !== "number") return undefined;
    return { value: data.value, storedAt: data.storedAt, expires: data.expires };
  } catch {
    return undefined;
  }
}
function writePersistent(key: string, entry: Entry, ttlMs: number, staleMs: number): void {
  const cache = edgeCache();
  if (!cache) return;
  const maxAge = Math.max(60, Math.ceil((ttlMs + staleMs) / 1000));
  const res = new Response(
    JSON.stringify({ storedAt: entry.storedAt, expires: entry.expires, value: entry.value }),
    {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${maxAge}`,
      },
    },
  );
  backgroundRefresh(cache.put(persistentRequest(key), res).catch(() => undefined));
}

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  opts?: CacheOpts,
): Promise<T> {
  const hit = store.get(key);
  const now = Date.now();
  if (hit && hit.expires > now && now - hit.storedAt < ttlMs) {
    store.delete(key);
    store.set(key, hit);
    return cloneCacheValue(hit.value) as T;
  }

  if (hit && opts?.staleMs && now - hit.storedAt < ttlMs + opts.staleMs) {
    backgroundRefresh(refresh(key, ttlMs, loader, hit, opts));
    return cloneCacheValue(hit.value) as T;
  }

  if (!hit && opts?.persistent) {
    const persisted = await readPersistent<T>(key);
    if (persisted) {
      store.set(key, persisted);
      if (persisted.expires > now) return cloneCacheValue(persisted.value) as T;
      if (opts.staleMs && now - persisted.storedAt < ttlMs + opts.staleMs) {
        backgroundRefresh(refresh(key, ttlMs, loader, persisted, opts));
        return cloneCacheValue(persisted.value) as T;
      }
      return refresh(key, ttlMs, loader, persisted, opts);
    }
  }

  return refresh(key, ttlMs, loader, hit, opts);
}

// Tulis nilai hasil penyelesaian latar (mis. jadwal yang tadinya
// parsial karena tenggat) ke memori + persisten sekaligus.
export function putCachedValue(key: string, value: unknown, ttlMs: number, staleMs = 0): void {
  put(key, value, ttlMs);
  const entry = store.get(key);
  if (entry) writePersistent(key, entry, ttlMs, staleMs);
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} melewati batas ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

// Akses nilai persisten (Cache API) untuk indeks yang dibangun bertahap,
// mis. indeks keanggotaan genre dari katalog yang pernah terlihat.
export async function readPersistentValue<T>(key: string): Promise<T | undefined> {
  const entry = await readPersistent<T>(key);
  return entry?.value;
}
export function writePersistentValue(key: string, value: unknown, ttlMs: number): void {
  const now = Date.now();
  writePersistent(key, { value, storedAt: now, expires: now + ttlMs }, ttlMs, 0);
}

// Baca cache tanpa memicu loader (beranda membaca jadwal dari
// cache saja, tidak membangunnya di latar depan).
export async function peekCached<T>(
  key: string,
): Promise<{ value: T; storedAt: number; expires: number } | undefined> {
  const hit = store.get(key);
  if (hit) {
    return { value: cloneCacheValue(hit.value) as T, storedAt: hit.storedAt, expires: hit.expires };
  }
  const persisted = await readPersistent<T>(key);
  if (!persisted) return undefined;
  return { value: cloneCacheValue(persisted.value) as T, storedAt: persisted.storedAt, expires: persisted.expires };
}
