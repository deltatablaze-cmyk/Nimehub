const STORAGE_KEY = "nonton-history-v1";

export interface HistoryItem {
  episodeId: string;
  animeId: string;
  animeTitle: string;
  episodeTitle: string;
  poster: string;
  watchedAt: number;
  duration?: number;
  currentTime?: number;
  progressPercent?: number;
  episodeNumber?: number;
  /** Kapan posisi terakhir ditulis (ms): laporan posisi lama tidak
   * boleh menimpa posisi yang lebih baru (race ganti episode/server). */
  positionAt?: number;
}

/**
 * Posisi resume yang jujur untuk satu episode: detik terakhir yang
 * tersimpan, kecuali belum berarti (<=5 dtk) atau episode hampir
 * tamat (sisa <30 dtk atau >95%) — yang hampir tamat mulai dari
 * awal lagi, bukan loncat ke akhir. Progres asli di riwayat tetap
 * dipertahankan apa adanya.
 */
export function resumePositionFor(item?: Pick<HistoryItem, "currentTime" | "duration"> | null): number {
  const cur = item?.currentTime ?? 0;
  const dur = item?.duration ?? 0;
  if (!Number.isFinite(cur) || cur <= 5) return 0;
  if (dur > 0 && (dur - cur < 30 || cur / dur > 0.95)) return 0;
  return cur;
}

let cachedHistory: HistoryItem[] | null = null;

// Hook sinkronisasi akun (activity-sync.ts mendaftar di sini).
// Penulisan hasil merge dari akun memakai replaceHistoryFromSync
// dengan suppress agar tidak memicu unggah ulang tak berujung.
type HistorySyncHook = (items: HistoryItem[]) => void;
let historySyncHook: HistorySyncHook | null = null;
let suppressHistorySync = false;
export function registerHistorySyncHook(hook: HistorySyncHook | null) {
  historySyncHook = hook;
}
export function replaceHistoryFromSync(items: HistoryItem[]) {
  if (typeof window === "undefined") return;
  suppressHistorySync = true;
  try {
    write(items);
  } finally {
    suppressHistorySync = false;
  }
}

function invalidateCache() {
  cachedHistory = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) invalidateCache();
  });
}

export function readHistory(): HistoryItem[] {
  if (typeof window === "undefined") return [];
  if (cachedHistory) return cachedHistory;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedHistory = [];
      return [];
    }
    const parsed = JSON.parse(raw) as HistoryItem[];
    const items = Array.isArray(parsed) ? parsed.sort((a, b) => b.watchedAt - a.watchedAt) : [];
    cachedHistory = items;
    return items;
  } catch {
    cachedHistory = [];
    return [];
  }
}

function write(items: HistoryItem[]) {
  // Cap lokal 200, sama dengan batas riwayat akun di server.
  cachedHistory = items.slice(0, 200);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // Kuota penuh / storage ditolak: cache memori tetap dipakai sesi
    // ini, playback tidak boleh terganggu.
  }
  window.dispatchEvent(new Event("history-updated"));
  if (!suppressHistorySync) historySyncHook?.(cachedHistory);
}

export function saveHistory(item: HistoryItem) {
  if (typeof window === "undefined") return;
  const currentHistory = readHistory();
  const existing = currentHistory.find((entry) => entry.episodeId === item.episodeId);

  // Preserve existing progress if not explicitly passed
  const duration = item.duration ?? existing?.duration;
  const currentTime = item.currentTime ?? existing?.currentTime ?? 0;
  const progressPercent =
    item.progressPercent ??
    existing?.progressPercent ??
    (duration && duration > 0
      ? Math.min(100, Math.max(0, Math.round((currentTime / duration) * 100)))
      : undefined);

  const updatedItem: HistoryItem = {
    ...existing,
    ...item,
    poster: item.poster || existing?.poster || "",
    positionAt: item.positionAt ?? existing?.positionAt,
    duration,
    currentTime,
    progressPercent,
    episodeNumber:
      item.episodeNumber ??
      existing?.episodeNumber ??
      (() => { const m = item.episodeId.match(/episode[-_]?(\d+)/i); return m ? parseInt(m[1], 10) : undefined; })(),
  };

  const remaining = currentHistory.filter((entry) => entry.episodeId !== item.episodeId);
  write([updatedItem, ...remaining]);
}

export function updateHistoryProgress(
  episodeId: string,
  currentTime: number,
  duration?: number,
  positionAt: number = Date.now(),
) {
  if (typeof window === "undefined" || !episodeId) return;
  if (!Number.isFinite(currentTime) || currentTime < 0) return;
  const items = readHistory();
  const index = items.findIndex((entry) => entry.episodeId === episodeId);
  if (index === -1) return;

  const current = items[index];
  // Laporan posisi yang lebih lama dari yang tersimpan (mis. flush
  // player episode/server lama tiba sesudah posisi baru) tidak boleh
  // menimpa posisi yang lebih baru.
  if (current.positionAt && positionAt < current.positionAt) return;
  const dur = duration && duration > 0 ? duration : current.duration;
  const clamped = dur && dur > 0 ? Math.min(currentTime, dur) : currentTime;
  const progressPercent =
    dur && dur > 0
      ? Math.min(100, Math.max(0, Math.round((clamped / dur) * 100)))
      : current.progressPercent;

  items[index] = {
    ...current,
    currentTime: clamped,
    duration: dur,
    progressPercent,
    positionAt,
    watchedAt: Date.now(),
  };
  write([...items]);
}

export function removeHistory(episodeId: string) {
  write(readHistory().filter((entry) => entry.episodeId !== episodeId));
}

export function clearHistory() {
  write([]);
}
