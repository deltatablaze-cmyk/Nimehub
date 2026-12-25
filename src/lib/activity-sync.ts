// Sinkronisasi aktivitas akun (riwayat + watchlist) ke
// /api/activity/* sesudah Clerk loaded dan user login.
//
// Aturan pemilik: penanda nonton-history-owner-v1 /
// nonton-watchlist-owner-v1 menyimpan userId pemilik data lokal.
// - Lokal tanpa pemilik: boleh diunggah sekali ke akun yang login
//   (merge lokal+remote, hasil merge di-POST).
// - Pemilik sama: merge lokal+remote seperti biasa.
// - Pemilik beda: data lokal TIDAK diunggah ke akun lain; lokal
//   diganti data remote akun yang sedang login.
// Penulisan hasil merge disuppress (replace*FromSync) agar tidak
// memicu unggah ulang tak berujung. Kegagalan/401: antrean kotor
// tetap lokal dan dicoba lagi pada muatan/init berikut, tanpa
// loop retry agresif. Posisi resume tetap dibaca sinkron dari
// localStorage; merge yang selesai sebelum player mount membuat
// posisi akun terpakai, player tidak pernah diblokir menunggu ini.
import { useEffect, useState } from "react";
import {
  readHistory,
  registerHistorySyncHook,
  replaceHistoryFromSync,
  type HistoryItem,
} from "./history";
import {
  readWatchlist,
  registerWatchlistSyncHook,
  replaceWatchlistFromSync,
  type WatchlistItem,
} from "./watchlist";

const HISTORY_OWNER_KEY = "nonton-history-owner-v1";
const WATCHLIST_OWNER_KEY = "nonton-watchlist-owner-v1";
const HISTORY_POST_MIN_INTERVAL_MS = 15_000;

let currentUserId: string | null = null;
let initializedFor: string | null = null;
let initPromise: Promise<void> | null = null;
let hooksRegistered = false;

const dirtyHistory = new Map<string, HistoryItem>();
const deletedHistory = new Set<string>();
let clearHistoryPending = false;
const dirtyWatchlist = new Map<string, WatchlistItem>();
const deletedWatchlist = new Set<string>();
let clearWatchlistPending = false;

let historySnapshot = new Map<string, string>();
let watchlistSnapshot = new Map<string, string>();
const historyLastSentAt = new Map<string, number>();
let historyFlushTimer: ReturnType<typeof setTimeout> | null = null;
let watchlistFlushTimer: ReturnType<typeof setTimeout> | null = null;
let historyFlushInFlight = false;
let watchlistFlushInFlight = false;

function historyStamp(item: HistoryItem): string {
  return JSON.stringify([
    item.watchedAt,
    item.positionAt ?? null,
    item.currentTime ?? null,
    item.duration ?? null,
    item.animeTitle,
    item.episodeTitle,
    item.poster,
  ]);
}

function watchlistStamp(item: WatchlistItem): string {
  return JSON.stringify([item.title, item.poster, item.addedAt]);
}

function snapshotHistory(items: HistoryItem[]) {
  historySnapshot = new Map(items.map((item) => [item.episodeId, historyStamp(item)]));
}

function snapshotWatchlist(items: WatchlistItem[]) {
  watchlistSnapshot = new Map(items.map((item) => [item.animeId, watchlistStamp(item)]));
}

async function activityFetch(
  path: string,
  init: RequestInit & { keepalive?: boolean } = {},
): Promise<Response> {
  return fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
}

function onHistoryWrite(items: HistoryItem[]) {
  const next = new Map(items.map((item) => [item.episodeId, historyStamp(item)]));
  for (const item of items) {
    if (historySnapshot.get(item.episodeId) !== next.get(item.episodeId)) {
      dirtyHistory.set(item.episodeId, item);
      deletedHistory.delete(item.episodeId);
      if (items.length > 0) clearHistoryPending = false;
    }
  }
  for (const episodeId of historySnapshot.keys()) {
    if (!next.has(episodeId)) {
      dirtyHistory.delete(episodeId);
      deletedHistory.add(episodeId);
    }
  }
  if (items.length === 0 && historySnapshot.size > 0) {
    // clearHistory(): satu DELETE clear, bukan ratusan DELETE id.
    clearHistoryPending = true;
    deletedHistory.clear();
    dirtyHistory.clear();
  }
  historySnapshot = next;
  scheduleHistoryFlush();
}

function onWatchlistWrite(items: WatchlistItem[]) {
  const next = new Map(items.map((item) => [item.animeId, watchlistStamp(item)]));
  for (const item of items) {
    if (watchlistSnapshot.get(item.animeId) !== next.get(item.animeId)) {
      dirtyWatchlist.set(item.animeId, item);
      deletedWatchlist.delete(item.animeId);
      if (items.length > 0) clearWatchlistPending = false;
    }
  }
  for (const animeId of watchlistSnapshot.keys()) {
    if (!next.has(animeId)) {
      dirtyWatchlist.delete(animeId);
      deletedWatchlist.add(animeId);
    }
  }
  if (items.length === 0 && watchlistSnapshot.size > 0) {
    clearWatchlistPending = true;
    deletedWatchlist.clear();
    dirtyWatchlist.clear();
  }
  watchlistSnapshot = next;
  scheduleWatchlistFlush();
}

function scheduleHistoryFlush() {
  if (!currentUserId || historyFlushTimer) return;
  // Debounce singkat; batas 1x/15dtk per episode ditegakkan saat
  // flush memilih entri yang sudah boleh dikirim.
  historyFlushTimer = setTimeout(() => {
    historyFlushTimer = null;
    void flushHistory(false);
  }, 1000);
}

function scheduleWatchlistFlush() {
  if (!currentUserId || watchlistFlushTimer) return;
  watchlistFlushTimer = setTimeout(() => {
    watchlistFlushTimer = null;
    void flushWatchlist(false);
  }, 1000);
}

async function flushHistory(force: boolean): Promise<void> {
  if (!currentUserId || historyFlushInFlight) return;
  const now = Date.now();
  const due = [...dirtyHistory.values()].filter(
    (item) =>
      force ||
      now - (historyLastSentAt.get(item.episodeId) ?? 0) >= HISTORY_POST_MIN_INTERVAL_MS,
  );
  const hasDeletes = clearHistoryPending || deletedHistory.size > 0;
  if (due.length === 0 && !hasDeletes) {
    // Semua entri kotor masih dalam jendela 15 detik: jadwalkan
    // tepat saat entri paling awal boleh dikirim lagi.
    if (dirtyHistory.size > 0 && !historyFlushTimer) {
      const earliest = Math.min(
        ...[...dirtyHistory.keys()].map(
          (id) => (historyLastSentAt.get(id) ?? 0) + HISTORY_POST_MIN_INTERVAL_MS,
        ),
      );
      historyFlushTimer = setTimeout(
        () => {
          historyFlushTimer = null;
          void flushHistory(false);
        },
        Math.max(250, earliest - now),
      );
    }
    return;
  }
  historyFlushInFlight = true;
  let failed = false;
  try {
    if (due.length > 0) {
      const res = await activityFetch("/api/activity/history", {
        method: "POST",
        body: JSON.stringify({ items: due.slice(0, 200) }),
        keepalive: force,
      });
      if (!res.ok) { failed = true; return; } // antrean tetap, retry muatan berikut
      for (const item of due) {
        // Hanya bersihkan bila tidak berubah lagi selama kirim.
        if (dirtyHistory.get(item.episodeId) === item) {
          dirtyHistory.delete(item.episodeId);
        }
        historyLastSentAt.set(item.episodeId, Date.now());
      }
    }
    if (clearHistoryPending) {
      const res = await activityFetch("/api/activity/history", {
        method: "DELETE",
        body: JSON.stringify({ clear: true }),
        keepalive: force,
      });
      if (res.ok) clearHistoryPending = false;
    } else if (deletedHistory.size > 0) {
      const ids = [...deletedHistory].slice(0, 200);
      const res = await activityFetch("/api/activity/history", {
        method: "DELETE",
        body: JSON.stringify({ episodeIds: ids }),
        keepalive: force,
      });
      if (res.ok) for (const id of ids) deletedHistory.delete(id);
    }
  } catch {
    // Gagal jaringan/401: antrean lokal dipertahankan, tanpa
    // loop retry; dicoba lagi pada muatan/init berikut.
    failed = true;
  } finally {
    historyFlushInFlight = false;
    if (!failed && (dirtyHistory.size > 0 || deletedHistory.size > 0 || clearHistoryPending)) {
      scheduleHistoryFlush();
    }
  }
}

async function flushWatchlist(force: boolean): Promise<void> {
  if (!currentUserId || watchlistFlushInFlight) return;
  const due = [...dirtyWatchlist.values()];
  const hasDeletes = clearWatchlistPending || deletedWatchlist.size > 0;
  if (due.length === 0 && !hasDeletes) return;
  watchlistFlushInFlight = true;
  try {
    if (due.length > 0) {
      const res = await activityFetch("/api/activity/watchlist", {
        method: "POST",
        body: JSON.stringify({
          items: due.slice(0, 200).map((item) => ({
            animeId: item.animeId,
            title: item.title,
            poster: item.poster,
            addedAt: item.addedAt,
          })),
        }),
        keepalive: force,
      });
      if (!res.ok) return;
      for (const item of due) {
        if (dirtyWatchlist.get(item.animeId) === item) {
          dirtyWatchlist.delete(item.animeId);
        }
      }
    }
    if (clearWatchlistPending) {
      const res = await activityFetch("/api/activity/watchlist", {
        method: "DELETE",
        body: JSON.stringify({ clear: true }),
        keepalive: force,
      });
      if (res.ok) clearWatchlistPending = false;
    } else if (deletedWatchlist.size > 0) {
      const ids = [...deletedWatchlist].slice(0, 200);
      const res = await activityFetch("/api/activity/watchlist", {
        method: "DELETE",
        body: JSON.stringify({ animeIds: ids }),
        keepalive: force,
      });
      if (res.ok) for (const id of ids) deletedWatchlist.delete(id);
    }
  } catch {
    // Antrean lokal dipertahankan untuk muatan berikut.
  } finally {
    watchlistFlushInFlight = false;
  }
}

/** Flush paksa (pause/pagehide): posisi terakhir tidak menunggu debounce. */
export function flushActivitySync(): void {
  if (!currentUserId) return;
  if (historyFlushTimer) {
    clearTimeout(historyFlushTimer);
    historyFlushTimer = null;
  }
  if (watchlistFlushTimer) {
    clearTimeout(watchlistFlushTimer);
    watchlistFlushTimer = null;
  }
  void flushHistory(true);
  void flushWatchlist(true);
}

function mergeHistory(local: HistoryItem[], remote: HistoryItem[]): HistoryItem[] {
  const byEpisode = new Map<string, HistoryItem>();
  for (const item of [...remote, ...local]) {
    const existing = byEpisode.get(item.episodeId);
    const stamp = item.positionAt ?? item.watchedAt;
    const existingStamp = existing ? (existing.positionAt ?? existing.watchedAt) : -1;
    if (!existing || stamp >= existingStamp) byEpisode.set(item.episodeId, item);
  }
  return [...byEpisode.values()]
    .sort((a, b) => b.watchedAt - a.watchedAt)
    .slice(0, 200);
}

function mergeWatchlist(local: WatchlistItem[], remote: WatchlistItem[]): WatchlistItem[] {
  const byAnime = new Map<string, WatchlistItem>();
  for (const item of remote) byAnime.set(item.animeId, item);
  for (const item of local) {
    const existing = byAnime.get(item.animeId);
    if (!existing) {
      byAnime.set(item.animeId, item);
      continue;
    }
    // Server hanya menyimpan title/poster/addedAt; field lokal
    // (status/progres/rating/catatan) dipertahankan dari lokal,
    // identitas dari yang addedAt-nya lebih baru.
    const winner = item.addedAt >= existing.addedAt ? item : existing;
    byAnime.set(item.animeId, {
      ...item,
      title: winner.title,
      poster: winner.poster || item.poster,
      addedAt: winner.addedAt,
    });
  }
  return [...byAnime.values()].sort(
    (a, b) => (b.updatedAt || b.addedAt) - (a.updatedAt || a.addedAt),
  );
}

async function syncHistoryOnLogin(userId: string): Promise<void> {
  const res = await activityFetch("/api/activity/history");
  if (!res.ok) throw new Error(`activity history ${res.status}`);
  const body = (await res.json()) as { items?: HistoryItem[] };
  const remote = Array.isArray(body.items) ? body.items : [];
  const owner = window.localStorage.getItem(HISTORY_OWNER_KEY);
  if (owner && owner !== userId) {
    // Data lokal milik akun lain: jangan unggah, ganti dengan
    // data akun yang sedang login.
    dirtyHistory.clear();
    deletedHistory.clear();
    clearHistoryPending = false;
    replaceHistoryFromSync(remote.slice(0, 200));
    snapshotHistory(readHistory());
    window.localStorage.setItem(HISTORY_OWNER_KEY, userId);
    return;
  }
  const merged = mergeHistory(readHistory(), remote);
  replaceHistoryFromSync(merged);
  snapshotHistory(merged);
  window.localStorage.setItem(HISTORY_OWNER_KEY, userId);
  if (merged.length > 0) {
    const post = await activityFetch("/api/activity/history", {
      method: "POST",
      body: JSON.stringify({ items: merged }),
    });
    if (!post.ok) {
      // Hasil merge tetap lokal; antrekan untuk retry berikut.
      for (const item of merged) dirtyHistory.set(item.episodeId, item);
      throw new Error(`activity history post ${post.status}`);
    }
    const sentAt = Date.now();
    for (const item of merged) {
      historyLastSentAt.set(item.episodeId, sentAt);
      dirtyHistory.delete(item.episodeId);
    }
  }
}

async function syncWatchlistOnLogin(userId: string): Promise<void> {
  const res = await activityFetch("/api/activity/watchlist");
  if (!res.ok) throw new Error(`activity watchlist ${res.status}`);
  const body = (await res.json()) as { items?: WatchlistItem[] };
  const remote = Array.isArray(body.items) ? body.items : [];
  const owner = window.localStorage.getItem(WATCHLIST_OWNER_KEY);
  if (owner && owner !== userId) {
    dirtyWatchlist.clear();
    deletedWatchlist.clear();
    clearWatchlistPending = false;
    replaceWatchlistFromSync(remote);
    snapshotWatchlist(readWatchlist());
    window.localStorage.setItem(WATCHLIST_OWNER_KEY, userId);
    return;
  }
  const merged = mergeWatchlist(readWatchlist(), remote);
  replaceWatchlistFromSync(merged);
  snapshotWatchlist(merged);
  window.localStorage.setItem(WATCHLIST_OWNER_KEY, userId);
  if (merged.length > 0) {
    // Batch server maks 200 item; watchlist lokal bisa 500.
    for (let i = 0; i < merged.length; i += 200) {
      const chunk = merged.slice(i, i + 200);
      const post = await activityFetch("/api/activity/watchlist", {
        method: "POST",
        body: JSON.stringify({
          items: chunk.map((item) => ({
            animeId: item.animeId,
            title: item.title,
            poster: item.poster,
            addedAt: item.addedAt,
          })),
        }),
      });
      if (!post.ok) {
        for (const item of merged) dirtyWatchlist.set(item.animeId, item);
        throw new Error(`activity watchlist post ${post.status}`);
      }
    }
    for (const item of merged) dirtyWatchlist.delete(item.animeId);
  }
}

function registerHooksOnce() {
  if (hooksRegistered || typeof window === "undefined") return;
  hooksRegistered = true;
  snapshotHistory(readHistory());
  snapshotWatchlist(readWatchlist());
  registerHistorySyncHook(onHistoryWrite);
  registerWatchlistSyncHook(onWatchlistWrite);
  window.addEventListener("pagehide", flushActivitySync);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushActivitySync();
  });
}

/**
 * Inisialisasi dari root sesudah Clerk loaded. userId null =
 * belum login: hook tetap terpasang (entri kotor antre lokal),
 * tidak ada request aktivitas. Login: merge + unggah hasil.
 */
export function initActivitySync(userId: string | null): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  registerHooksOnce();
  currentUserId = userId;
  window.dispatchEvent(new Event("activity-auth-updated"));
  if (!userId) {
    initializedFor = null;
    initPromise = null;
    return Promise.resolve();
  }
  if (initializedFor === userId && initPromise) return initPromise;
  initializedFor = userId;
  initPromise = (async () => {
    // Riwayat dulu (resume), watchlist menyusul; kegagalan satu
    // tidak membatalkan yang lain dan tidak memblokir player.
    const results = await Promise.allSettled([
      syncHistoryOnLogin(userId),
      syncWatchlistOnLogin(userId),
    ]);
    if (results.some((r) => r.status === "rejected")) {
      // Izinkan init ulang pada muatan/attempt berikut.
      if (initializedFor === userId) {
        initializedFor = null;
        initPromise = null;
      }
    }
    // Entri yang berubah selama merge tetap antre terkirim.
    scheduleHistoryFlush();
    scheduleWatchlistFlush();
  })();
  return initPromise;
}

export function isActivityLoggedIn(): boolean {
  return currentUserId !== null;
}

/** Deteksi login client-side saja untuk label; tanpa SSR data akun. */
export function useActivityLoggedIn(): boolean {
  const [loggedIn, setLoggedIn] = useState(false);
  useEffect(() => {
    const sync = () => setLoggedIn(isActivityLoggedIn());
    sync();
    window.addEventListener("activity-auth-updated", sync);
    return () => window.removeEventListener("activity-auth-updated", sync);
  }, []);
  return loggedIn;
}
