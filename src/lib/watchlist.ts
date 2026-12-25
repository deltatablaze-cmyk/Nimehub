const STORAGE_KEY = "nonton-watchlist-v1";
const validStatus = new Set(["plan", "watching", "completed", "onhold", "dropped"]);

// Sync Firestore dimuat dinamis hanya saat watchlist berubah, supaya
// SDK Firebase tidak ikut bundle awal setiap halaman berkartu anime.
async function syncWatchlistItem(item: WatchlistItem): Promise<void> {
  try {
    const [{ auth, db }, { doc, setDoc }] = await Promise.all([
      import("./firebase"),
      import("firebase/firestore"),
    ]);
    if (!auth.currentUser) return;
    await setDoc(doc(db, "users", auth.currentUser.uid, "watchlist", item.animeId), item, {
      merge: true,
    });
  } catch (e) {
    console.warn("Firestore watchlist sync failed:", e);
  }
}
async function deleteWatchlistItemRemote(animeId: string): Promise<void> {
  try {
    const [{ auth, db }, { doc, deleteDoc }] = await Promise.all([
      import("./firebase"),
      import("firebase/firestore"),
    ]);
    if (!auth.currentUser) return;
    await deleteDoc(doc(db, "users", auth.currentUser.uid, "watchlist", animeId));
  } catch (e) {
    console.warn("Firestore watchlist delete failed:", e);
  }
}

export type WatchlistStatus = "watching" | "plan" | "completed";

export interface WatchlistItem {
  animeId: string;
  title: string;
  poster: string;
  addedAt: number;
  status?: WatchlistStatus;
  currentEpisode?: number;
  totalEpisodes?: number;
  userRating?: number;
  notes?: string;
  updatedAt?: number;
}

let cachedWatchlist: WatchlistItem[] | null = null;

// Hook sinkronisasi akun (activity-sync.ts mendaftar di sini);
// penulisan hasil merge akun disuppress agar tidak unggah ulang.
type WatchlistSyncHook = (items: WatchlistItem[]) => void;
let watchlistSyncHook: WatchlistSyncHook | null = null;
let suppressWatchlistSync = false;
export function registerWatchlistSyncHook(hook: WatchlistSyncHook | null) {
  watchlistSyncHook = hook;
}
export function replaceWatchlistFromSync(items: WatchlistItem[]) {
  if (typeof window === "undefined") return;
  suppressWatchlistSync = true;
  try {
    write(items);
  } finally {
    suppressWatchlistSync = false;
  }
}
let cachedIdSet: Set<string> | null = null;

function invalidateCache() {
  cachedWatchlist = null;
  cachedIdSet = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) invalidateCache();
  });
}

export function readWatchlist(): WatchlistItem[] {
  if (typeof window === "undefined") return [];
  if (cachedWatchlist) return cachedWatchlist;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedWatchlist = [];
      cachedIdSet = new Set();
      return [];
    }
    const parsed = JSON.parse(raw) as WatchlistItem[];
    const items = Array.isArray(parsed)
      ? parsed
          .map((item) => ({
            ...item,
            status: validStatus.has(item.status) ? item.status : "plan",
            currentEpisode: Math.max(0, Math.min(10000, Math.floor(item.currentEpisode ?? 0) || 0)),
            totalEpisodes: Math.max(0, Math.min(10000, Math.floor(item.totalEpisodes ?? 0) || 0)),
          }))
          .sort((a, b) => (b.updatedAt || b.addedAt) - (a.updatedAt || a.addedAt))
      : [];
    cachedWatchlist = items;
    cachedIdSet = new Set(items.map((i) => i.animeId));
    return items;
  } catch {
    cachedWatchlist = [];
    cachedIdSet = new Set();
    return [];
  }
}

function write(items: WatchlistItem[]) {
  cachedWatchlist = items;
  cachedIdSet = new Set(items.map((i) => i.animeId));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Kuota penuh: cache memori tetap dipakai sesi ini.
  }
  window.dispatchEvent(new Event("watchlist-updated"));
  if (!suppressWatchlistSync) watchlistSyncHook?.(items);
}

export function isInWatchlist(animeId: string): boolean {
  if (!cachedIdSet) {
    readWatchlist();
  }
  return cachedIdSet?.has(animeId) ?? false;
}

export function getWatchlistItem(animeId: string): WatchlistItem | undefined {
  return readWatchlist().find((item) => item.animeId === animeId);
}

export function addToWatchlist(
  animeId: string,
  title: string,
  poster: string,
  status: WatchlistStatus = "plan",
  currentEpisode: number = 1,
  totalEpisodes: number = 0,
) {
  if (typeof window === "undefined") return;
  const prev = readWatchlist().find((entry) => entry.animeId === animeId);
  const existing = readWatchlist().filter((entry) => entry.animeId !== animeId);
  const newItem: WatchlistItem = {
    ...prev,
    animeId,
    title,
    poster: poster || prev?.poster || "",
    addedAt: prev?.addedAt ?? Date.now(),
    status: prev?.status ?? status,
    currentEpisode: prev?.currentEpisode ?? currentEpisode,
    totalEpisodes: totalEpisodes || prev?.totalEpisodes || 0,
    updatedAt: Date.now(),
  };
  write([newItem, ...existing]);

  void syncWatchlistItem(newItem);
}

export function removeFromWatchlist(animeId: string) {
  write(readWatchlist().filter((entry) => entry.animeId !== animeId));

  void deleteWatchlistItemRemote(animeId);
}

export function updateWatchlistItem(
  animeId: string,
  updates: Partial<Omit<WatchlistItem, "animeId">>,
) {
  const items = readWatchlist();
  const index = items.findIndex((i) => i.animeId === animeId);
  if (index === -1) return;
  const updatedItem = { ...items[index], ...updates, updatedAt: Date.now() };
  items[index] = updatedItem;
  write(items);

  void syncWatchlistItem(updatedItem);
}

export function updateEpisodeProgress(
  animeId: string,
  currentEpisode: number,
  totalEpisodes?: number,
) {
  const item = getWatchlistItem(animeId);
  if (!item) return;

  const validEpisode = Math.max(1, currentEpisode);
  const targetTotal = totalEpisodes ?? item.totalEpisodes ?? 0;
  const isCompleted = targetTotal > 0 && validEpisode >= targetTotal;
  const newStatus: WatchlistStatus = isCompleted ? "completed" : "watching";

  updateWatchlistItem(animeId, {
    currentEpisode: validEpisode,
    totalEpisodes: targetTotal,
    status: newStatus,
  });

}

export function updateWatchlistStatus(animeId: string, status: WatchlistStatus) {
  const item = getWatchlistItem(animeId);
  if (!item) return;

  updateWatchlistItem(animeId, { status });

}

export function toggleWatchlist(animeId: string, title: string, poster: string) {
  if (isInWatchlist(animeId)) {
    removeFromWatchlist(animeId);
    return false;
  }
  addToWatchlist(animeId, title, poster);
  return true;
}

export function exportWatchlist(): string {
  const items = readWatchlist();
  return JSON.stringify(
    {
      app: "nimehub",
      version: 1,
      exportedAt: new Date().toISOString(),
      items,
    },
    null,
    2,
  );
}

export function importWatchlist(jsonString: string): { count: number; error?: string } {
  try {
    const data = JSON.parse(jsonString);
    const candidateItems: WatchlistItem[] = Array.isArray(data)
      ? data
      : Array.isArray(data.items)
        ? data.items
        : [];

    if (candidateItems.length === 0) {
      return { count: 0, error: "Format berkas tidak valid atau tidak berisi anime." };
    }

    const current = readWatchlist();
    const map = new Map<string, WatchlistItem>();

    for (const item of current) {
      map.set(item.animeId, item);
    }

    let addedCount = 0;
    for (const item of candidateItems) {
      if (
        typeof item.animeId === "string" && item.animeId.length <= 200 &&
        typeof item.title === "string" && item.title.length <= 300
      ) {
        const existingItem = map.get(item.animeId);
        // Impor tidak menimpa progres lokal yang lebih baru.
        if (existingItem && (existingItem.updatedAt ?? 0) > (item.updatedAt ?? 0)) continue;
        const fullItem: WatchlistItem = {
          animeId: item.animeId,
          title: item.title,
          poster: item.poster || "",
          addedAt: item.addedAt || Date.now(),
          status: validStatus.has(item.status) ? item.status : "plan",
          currentEpisode: Math.max(0, Math.min(10000, Math.floor(item.currentEpisode ?? 0) || 0)),
          totalEpisodes: Math.max(0, Math.min(10000, Math.floor(item.totalEpisodes ?? 0) || 0)),
          userRating: item.userRating,
          notes: item.notes,
          updatedAt: item.updatedAt || Date.now(),
        };
        if (!existingItem) addedCount++;
        map.set(item.animeId, fullItem);

        void syncWatchlistItem(fullItem);
      }
    }

    const merged = Array.from(map.values()).sort(
      (a, b) => (b.updatedAt || b.addedAt) - (a.updatedAt || a.addedAt),
    );
    write(merged);
    return { count: addedCount };
  } catch {
    return { count: 0, error: "Gagal membaca berkas JSON. Pastikan format valid." };
  }
}
