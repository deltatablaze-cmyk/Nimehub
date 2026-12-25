// Aktivitas akun: riwayat tontonan + watchlist tersinkron
// antarperangkat lewat D1 (binding ACTIVITY_DB), dikunci sesi
// Clerk terverifikasi. user_id selalu sub token yang tanda
// tangannya terbukti (getClerkUserId), tidak pernah dari body.
//
// Tabel dibuat koordinator di D1 nimehub-activity:
//   history(user_id, episode_id, anime_id, anime_title,
//     episode_title, poster, watched_at, position_at,
//     current_time, duration, episode_number,
//     PK(user_id, episode_id)) + index
//   watchlist(user_id, anime_id, title, poster, added_at,
//     PK(user_id, anime_id))
// Handler tidak membuat tabel per request; bila binding/tabel
// tidak tersedia jawabannya 503 jujur, bukan data karangan.
import { getClerkUserId } from "./clerk-auth.server";

interface D1Prepared {
  bind: (...values: unknown[]) => D1Prepared;
  all: <T>() => Promise<{ results?: T[] }>;
  run: () => Promise<unknown>;
}
interface D1Database {
  prepare: (sql: string) => D1Prepared;
  batch: (statements: D1Prepared[]) => Promise<unknown>;
}

const HISTORY_LIMIT = 200;
const WATCHLIST_LIMIT = 500;
const SINGLE_BODY_LIMIT = 16 * 1024;
const BATCH_BODY_LIMIT = 256 * 1024;
const BATCH_ITEMS_LIMIT = 200;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // Data per-akun: tidak pernah masuk cache bersama/browser.
      "cache-control": "private, no-store",
      vary: "Cookie",
    },
  });
}

function activityDb(env: unknown): D1Database | null {
  const db = (env as { ACTIVITY_DB?: unknown } | null)?.ACTIVITY_DB;
  if (!db || typeof db !== "object") return null;
  const candidate = db as Partial<D1Database>;
  return typeof candidate.prepare === "function" && typeof candidate.batch === "function"
    ? (candidate as D1Database)
    : null;
}

// Mutasi hanya dari origin situs sendiri (anti-CSRF: cookie sesi
// ikut terkirim lintas situs, Origin tidak bisa dipalsukan browser).
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readJsonBody(
  request: Request,
  limit: number,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > limit) {
    return { ok: false, response: jsonResponse({ error: "Body terlalu besar." }, 413) };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > limit) {
    return { ok: false, response: jsonResponse({ error: "Body terlalu besar." }, 413) };
  }
  if (!text.trim()) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: jsonResponse({ error: "JSON tidak valid." }, 400) };
  }
}

function cleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function cleanPoster(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length > 2048) return "";
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith("/") ? trimmed : "";
}

function cleanTime(value: unknown, now: number): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  // Jam klien yang meleset jauh ke masa depan dijepit, bukan
  // dipercaya: entri tidak boleh selamanya "paling baru".
  return Math.min(Math.floor(n), now + CLOCK_SKEW_MS);
}

function cleanSeconds(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 24 * 3600) return null;
  return n;
}

interface HistoryRow {
  episode_id: string;
  anime_id: string;
  anime_title: string;
  episode_title: string;
  poster: string;
  watched_at: number;
  position_at: number | null;
  current_time: number | null;
  duration: number | null;
  episode_number: number | null;
}

interface CleanHistoryItem {
  episodeId: string;
  animeId: string;
  animeTitle: string;
  episodeTitle: string;
  poster: string;
  watchedAt: number;
  positionAt: number | null;
  currentTime: number | null;
  duration: number | null;
  episodeNumber: number | null;
}

// Whitelist field HistoryItem: field lain dari klien dibuang,
// progressPercent tidak diterima dari klien (dihitung server).
function cleanHistoryItem(raw: unknown, now: number): CleanHistoryItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const episodeId = cleanString(item["episodeId"], 300);
  const animeId = cleanString(item["animeId"], 300) ?? "";
  const animeTitle = cleanString(item["animeTitle"], 500);
  const episodeTitle = cleanString(item["episodeTitle"], 500) ?? animeTitle;
  const watchedAt = cleanTime(item["watchedAt"], now);
  if (!episodeId || !animeTitle || !episodeTitle || !watchedAt) return null;
  const positionAt = cleanTime(item["positionAt"], now);
  let currentTime = cleanSeconds(item["currentTime"]);
  const duration = cleanSeconds(item["duration"]);
  if (currentTime !== null && duration !== null && duration > 0) {
    currentTime = Math.min(currentTime, duration);
  }
  const episodeNumberRaw = Number(item["episodeNumber"]);
  const episodeNumber =
    Number.isFinite(episodeNumberRaw) && episodeNumberRaw > 0 && episodeNumberRaw <= 100000
      ? Math.floor(episodeNumberRaw)
      : null;
  return {
    episodeId,
    animeId,
    animeTitle,
    episodeTitle,
    poster: cleanPoster(item["poster"]),
    watchedAt,
    positionAt,
    currentTime,
    duration: duration && duration > 0 ? duration : null,
    episodeNumber,
  };
}

function historyRowToItem(row: HistoryRow) {
  const currentTime = row.current_time ?? undefined;
  const duration = row.duration ?? undefined;
  return {
    episodeId: row.episode_id,
    animeId: row.anime_id,
    animeTitle: row.anime_title,
    episodeTitle: row.episode_title,
    poster: row.poster,
    watchedAt: row.watched_at,
    positionAt: row.position_at ?? undefined,
    currentTime,
    duration,
    // Dihitung server dari posisi/durasi asli, bukan label klien.
    progressPercent:
      duration && duration > 0 && currentTime !== undefined
        ? Math.min(100, Math.max(0, Math.round((currentTime / duration) * 100)))
        : undefined,
    episodeNumber: row.episode_number ?? undefined,
  };
}

// Merge batch per episode: pemenang positionAt ?? watchedAt
// terbesar; laporan lama dalam batch yang sama tidak menimpa baru.
function mergeHistoryBatch(items: CleanHistoryItem[]): CleanHistoryItem[] {
  const byEpisode = new Map<string, CleanHistoryItem>();
  for (const item of items) {
    const existing = byEpisode.get(item.episodeId);
    const stamp = item.positionAt ?? item.watchedAt;
    const existingStamp = existing ? (existing.positionAt ?? existing.watchedAt) : -1;
    if (!existing || stamp >= existingStamp) byEpisode.set(item.episodeId, item);
  }
  return [...byEpisode.values()];
}

async function pruneHistory(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(
      `DELETE FROM history WHERE user_id = ? AND episode_id NOT IN (
         SELECT episode_id FROM history WHERE user_id = ?
         ORDER BY watched_at DESC LIMIT ${HISTORY_LIMIT}
       )`,
    )
    .bind(userId, userId)
    .run();
}

async function handleHistory(
  request: Request,
  db: D1Database,
  userId: string,
): Promise<Response> {
  if (request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT episode_id, anime_id, anime_title, episode_title, poster,
                watched_at, position_at, current_time, duration, episode_number
         FROM history WHERE user_id = ? ORDER BY watched_at DESC LIMIT ${HISTORY_LIMIT}`,
      )
      .bind(userId)
      .all<HistoryRow>();
    return jsonResponse({ items: (results ?? []).map(historyRowToItem) });
  }

  if (!sameOrigin(request)) {
    return jsonResponse({ error: "Origin tidak diizinkan." }, 403);
  }

  if (request.method === "POST") {
    // Batas ukuran dibaca dari bentuk body: batch {items:[...]}
    // boleh 256KB/200 item, entri tunggal hanya 16KB.
    const peek = await readJsonBody(request, BATCH_BODY_LIMIT);
    if (!peek.ok) return peek.response;
    const body = peek.value as Record<string, unknown>;
    const isBatch = Array.isArray(body?.["items"]);
    if (!isBatch) {
      const size = new TextEncoder().encode(JSON.stringify(body ?? {})).length;
      if (size > SINGLE_BODY_LIMIT) {
        return jsonResponse({ error: "Body terlalu besar." }, 413);
      }
    }
    const rawItems = isBatch ? (body["items"] as unknown[]) : [body];
    if (rawItems.length > BATCH_ITEMS_LIMIT) {
      return jsonResponse({ error: "Terlalu banyak item." }, 413);
    }
    const now = Date.now();
    const cleaned = mergeHistoryBatch(
      rawItems
        .map((raw) => cleanHistoryItem(raw, now))
        .filter((item): item is CleanHistoryItem => item !== null),
    );
    if (cleaned.length === 0) {
      return jsonResponse({ error: "Tidak ada item riwayat yang valid." }, 400);
    }
    // Upsert berpenjaga position_at: laporan posisi lama (flush
    // player episode/server lama, perangkat lain yang tertinggal)
    // tidak menimpa posisi yang lebih baru di akun.
    const statements = cleaned.map((item) =>
      db
        .prepare(
          `INSERT INTO history (
             user_id, episode_id, anime_id, anime_title, episode_title,
             poster, watched_at, position_at, current_time, duration, episode_number
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, episode_id) DO UPDATE SET
             anime_id = excluded.anime_id,
             anime_title = excluded.anime_title,
             episode_title = excluded.episode_title,
             poster = CASE WHEN excluded.poster != '' THEN excluded.poster ELSE history.poster END,
             watched_at = excluded.watched_at,
             position_at = excluded.position_at,
             current_time = excluded.current_time,
             duration = excluded.duration,
             episode_number = excluded.episode_number
           WHERE COALESCE(excluded.position_at, excluded.watched_at)
              >= COALESCE(history.position_at, history.watched_at)`,
        )
        .bind(
          userId,
          item.episodeId,
          item.animeId,
          item.animeTitle,
          item.episodeTitle,
          item.poster,
          item.watchedAt,
          item.positionAt,
          item.currentTime,
          item.duration,
          item.episodeNumber,
        ),
    );
    await db.batch(statements);
    await pruneHistory(db, userId);
    return jsonResponse({ ok: true, saved: cleaned.length });
  }

  if (request.method === "DELETE") {
    const url = new URL(request.url);
    const queryId = url.searchParams.get("episodeId");
    let episodeIds: string[] = queryId ? [queryId] : [];
    let clearAll = url.searchParams.get("all") === "1";
    if (!queryId && !clearAll) {
      const parsed = await readJsonBody(request, SINGLE_BODY_LIMIT);
      if (!parsed.ok) return parsed.response;
      const body = (parsed.value ?? {}) as Record<string, unknown>;
      if (body["clear"] === true) clearAll = true;
      if (Array.isArray(body["episodeIds"])) {
        episodeIds = body["episodeIds"]
          .map((value) => cleanString(value, 300))
          .filter((value): value is string => value !== null)
          .slice(0, BATCH_ITEMS_LIMIT);
      } else {
        const single = cleanString(body["episodeId"], 300);
        if (single) episodeIds = [single];
      }
    }
    if (clearAll) {
      await db.prepare("DELETE FROM history WHERE user_id = ?").bind(userId).run();
      return jsonResponse({ ok: true, cleared: true });
    }
    if (episodeIds.length === 0) {
      return jsonResponse({ error: "episodeId wajib disertakan." }, 400);
    }
    await db.batch(
      episodeIds.map((episodeId) =>
        db
          .prepare("DELETE FROM history WHERE user_id = ? AND episode_id = ?")
          .bind(userId, episodeId),
      ),
    );
    return jsonResponse({ ok: true, deleted: episodeIds.length });
  }

  return jsonResponse({ error: "Metode tidak diizinkan." }, 405);
}

interface WatchlistRow {
  anime_id: string;
  title: string;
  poster: string;
  added_at: number;
}

interface CleanWatchlistItem {
  animeId: string;
  title: string;
  poster: string;
  addedAt: number;
}

// Tabel watchlist hanya menyimpan anime_id/title/poster/added_at;
// field lokal lain (status, progres episode, rating, catatan)
// tetap milik perangkat dan tidak diklaim tersinkron.
function cleanWatchlistItem(raw: unknown, now: number): CleanWatchlistItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const animeId = cleanString(item["animeId"], 300);
  const title = cleanString(item["title"], 500);
  if (!animeId || !title) return null;
  return {
    animeId,
    title,
    poster: cleanPoster(item["poster"]),
    addedAt: cleanTime(item["addedAt"], now) ?? now,
  };
}

async function handleWatchlist(
  request: Request,
  db: D1Database,
  userId: string,
): Promise<Response> {
  if (request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT anime_id, title, poster, added_at FROM watchlist
         WHERE user_id = ? ORDER BY added_at DESC LIMIT ${WATCHLIST_LIMIT}`,
      )
      .bind(userId)
      .all<WatchlistRow>();
    return jsonResponse({
      items: (results ?? []).map((row) => ({
        animeId: row.anime_id,
        title: row.title,
        poster: row.poster,
        addedAt: row.added_at,
      })),
    });
  }

  if (!sameOrigin(request)) {
    return jsonResponse({ error: "Origin tidak diizinkan." }, 403);
  }

  if (request.method === "POST") {
    const peek = await readJsonBody(request, BATCH_BODY_LIMIT);
    if (!peek.ok) return peek.response;
    const body = peek.value as Record<string, unknown>;
    const isBatch = Array.isArray(body?.["items"]);
    if (!isBatch) {
      const size = new TextEncoder().encode(JSON.stringify(body ?? {})).length;
      if (size > SINGLE_BODY_LIMIT) {
        return jsonResponse({ error: "Body terlalu besar." }, 413);
      }
    }
    const rawItems = isBatch ? (body["items"] as unknown[]) : [body];
    if (rawItems.length > BATCH_ITEMS_LIMIT) {
      return jsonResponse({ error: "Terlalu banyak item." }, 413);
    }
    const now = Date.now();
    const byAnime = new Map<string, CleanWatchlistItem>();
    for (const raw of rawItems) {
      const item = cleanWatchlistItem(raw, now);
      if (!item) continue;
      const existing = byAnime.get(item.animeId);
      if (!existing || item.addedAt >= existing.addedAt) byAnime.set(item.animeId, item);
    }
    const cleaned = [...byAnime.values()];
    if (cleaned.length === 0) {
      return jsonResponse({ error: "Tidak ada item watchlist yang valid." }, 400);
    }
    await db.batch(
      cleaned.map((item) =>
        db
          .prepare(
            `INSERT INTO watchlist (user_id, anime_id, title, poster, added_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id, anime_id) DO UPDATE SET
               title = excluded.title,
               poster = CASE WHEN excluded.poster != '' THEN excluded.poster ELSE watchlist.poster END,
               added_at = excluded.added_at
             WHERE excluded.added_at >= watchlist.added_at`,
          )
          .bind(userId, item.animeId, item.title, item.poster, item.addedAt),
      ),
    );
    await db
      .prepare(
        `DELETE FROM watchlist WHERE user_id = ? AND anime_id NOT IN (
           SELECT anime_id FROM watchlist WHERE user_id = ?
           ORDER BY added_at DESC LIMIT ${WATCHLIST_LIMIT}
         )`,
      )
      .bind(userId, userId)
      .run();
    return jsonResponse({ ok: true, saved: cleaned.length });
  }

  if (request.method === "DELETE") {
    const url = new URL(request.url);
    const queryId = url.searchParams.get("animeId");
    let animeIds: string[] = queryId ? [queryId] : [];
    let clearAll = url.searchParams.get("all") === "1";
    if (!queryId && !clearAll) {
      const parsed = await readJsonBody(request, SINGLE_BODY_LIMIT);
      if (!parsed.ok) return parsed.response;
      const body = (parsed.value ?? {}) as Record<string, unknown>;
      if (body["clear"] === true) clearAll = true;
      if (Array.isArray(body["animeIds"])) {
        animeIds = body["animeIds"]
          .map((value) => cleanString(value, 300))
          .filter((value): value is string => value !== null)
          .slice(0, BATCH_ITEMS_LIMIT);
      } else {
        const single = cleanString(body["animeId"], 300);
        if (single) animeIds = [single];
      }
    }
    if (clearAll) {
      await db.prepare("DELETE FROM watchlist WHERE user_id = ?").bind(userId).run();
      return jsonResponse({ ok: true, cleared: true });
    }
    if (animeIds.length === 0) {
      return jsonResponse({ error: "animeId wajib disertakan." }, 400);
    }
    await db.batch(
      animeIds.map((animeId) =>
        db
          .prepare("DELETE FROM watchlist WHERE user_id = ? AND anime_id = ?")
          .bind(userId, animeId),
      ),
    );
    return jsonResponse({ ok: true, deleted: animeIds.length });
  }

  return jsonResponse({ error: "Metode tidak diizinkan." }, 405);
}

export async function handleActivityRequest(
  request: Request,
  env: unknown,
): Promise<Response> {
  const userId = await getClerkUserId(request);
  if (!userId) {
    return jsonResponse({ error: "Login dulu untuk menyinkronkan aktivitas." }, 401);
  }
  const db = activityDb(env);
  if (!db) {
    return jsonResponse({ error: "Penyimpanan aktivitas belum tersedia." }, 503);
  }
  const pathname = new URL(request.url).pathname;
  try {
    if (pathname === "/api/activity/history") {
      return await handleHistory(request, db, userId);
    }
    if (pathname === "/api/activity/watchlist") {
      return await handleWatchlist(request, db, userId);
    }
    return jsonResponse({ error: "Tidak ditemukan." }, 404);
  } catch (error) {
    console.error("ACTIVITY ERROR:", error);
    return jsonResponse({ error: "Aktivitas gagal disimpan/dibaca." }, 503);
  }
}
