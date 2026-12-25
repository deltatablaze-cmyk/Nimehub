import * as cheerio from "cheerio";
import { cached, cloneCacheValue } from "./cache.server";
import { readD1Cache, writeD1Cache } from "../d1-cache.server";
import { backgroundRefresh } from "../request-context.server";
import { absUrl, cleanText, fetchJson, request } from "./http.server";
import { normalizeTitle } from "./ids";

/**
 * Fitur tambahan yang diadaptasi dari proyek hianime-api:
 * karakter dan pengisi suara, hitung mundur episode berikutnya, berita anime, dan top search.
 * Semuanya hanya pelengkap: kalau sumber gagal, hasilnya kosong dan halaman tetap jalan.
 */

const SOURCE = "extras";
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/**
 * Alamat sumber fitur tambahan hanya dibaca dari environment (EXTRAS_URL), tidak ada alamat
 * bawaan di kode. Kalau kosong, semua fitur tambahan mati dan halaman tetap berjalan normal.
 */
function baseUrl(): string {
  return (process.env["EXTRAS_URL"] || "").trim().replace(/\/+$/, "");
}
function cdnUrl(): string {
  return (process.env["EXTRAS_CDN_URL"] || "https://cdnanimo.xyz").trim().replace(/\/+$/, "");
}
function extrasEnabled(): boolean {
  return /^https?:\/\//i.test(baseUrl());
}

function httpsOnly(url: string | null | undefined): string {
  const value = (url ?? "").trim();
  return /^https?:\/\//i.test(value) ? value : "";
}

/* ----------------------------- Sesi + AJAX ----------------------------- */

interface Session {
  token: string;
  cookie: string;
}

async function bootstrapSession(): Promise<Session> {
  const base = baseUrl();
  const res = await request(`${base}/home`, {
    source: SOURCE,
    timeoutMs: 12000,
    headers: { Accept: "text/html,application/xhtml+xml", Referer: `${base}/home` },
  });
  const html = await res.text();
  const token = html.match(/window\.AJAX_TOKEN\s*=\s*"([^"]+)"/)?.[1];
  if (!token) throw new Error("[extras] token halaman tidak ditemukan");
  const setCookies =
    (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const cookie = setCookies
    .map((c) => c.split(";")[0]?.trim() ?? "")
    .filter(Boolean)
    .join("; ");
  return { token, cookie };
}

async function ajax<T>(path: string, timeoutMs = 12000): Promise<T> {
  const base = baseUrl();
  const session = await cached(`${SOURCE}:session`, 5 * MIN, bootstrapSession);
  return fetchJson<T>(`${base}${path}`, {
    source: SOURCE,
    timeoutMs,
    headers: {
      Referer: `${base}/home`,
      "X-Requested-With": "XMLHttpRequest",
      "X-Page-Token": session.token,
      ...(session.cookie ? { Cookie: session.cookie } : {}),
    },
  });
}

/* --------------------------- Pencocokan judul → id --------------------------- */

interface SearchJson {
  response?: {
    id?: string | number;
    slug?: string;
    title?: string;
    alternativeTitle?: string;
    titles?: { romaji?: string; english?: string; native?: string };
  }[];
}

function numericId(slug: string | undefined, id: string | number | undefined): string | null {
  const fromSlug = slug?.split("-").at(-1);
  if (fromSlug && /^\d+$/.test(fromSlug)) return fromSlug;
  if (id !== undefined && /^\d+$/.test(String(id))) return String(id);
  return null;
}

async function findAnimeId(title: string): Promise<string | null> {
  const key = normalizeTitle(title);
  if (!key) return null;
  return cached(`${SOURCE}:id:${key}`, 6 * HOUR, async () => {
    const keyword = encodeURIComponent(title.trim()).replace(/%20/g, "+");
    const json = await ajax<SearchJson>(`/ajax/search?keyword=${keyword}`);
    const items = Array.isArray(json.response) ? json.response : [];
    const names = (it: (typeof items)[number]) =>
      [it.title, it.alternativeTitle, it.titles?.english, it.titles?.romaji, it.titles?.native]
        .filter((n): n is string => Boolean(n))
        .map(normalizeTitle);
    const exact = items.find((it) => names(it).includes(key));
    // Tanpa kecocokan persis lebih baik kosong daripada menampilkan anime yang salah.
    return exact ? numericId(exact.slug, exact.id) : null;
  });
}

/* ------------------------------ Episode berikutnya ------------------------------ */

export interface NextEpisodeInfo {
  episode: number;
  airingAt: string | null;
  secondsUntil: number | null;
  fetchedAt: number;
}

export async function getNextEpisode(title: string): Promise<NextEpisodeInfo | null> {
  if (!extrasEnabled()) return null;
  try {
    const id = await findAnimeId(title);
    if (!id) return null;
    return await cached(`${SOURCE}:next:${id}`, 5 * MIN, async () => {
      const json = await ajax<{
        episode?: number;
        airing_at_iso?: string;
        timeUntilAiring?: number;
      }>(`/ajax/schedule?animeId=${encodeURIComponent(id)}`);
      if (typeof json.episode !== "number") return null;
      return {
        episode: json.episode,
        airingAt: json.airing_at_iso || null,
        secondsUntil: typeof json.timeUntilAiring === "number" ? json.timeUntilAiring : null,
        fetchedAt: Date.now(),
      };
    });
  } catch (err) {
    console.warn("[extras] episode berikutnya gagal:", err instanceof Error ? err.message : err);
    return null;
  }
}

/* ------------------------------ Karakter + CV ------------------------------ */

export interface VoiceActorInfo {
  name: string;
  language: string;
  image: string;
}
export interface CharacterInfo {
  name: string;
  role: string;
  image: string;
  voiceActors: VoiceActorInfo[];
}

type NameField = string | { full?: string; native?: string } | undefined;
type ImageField = string | { jpg?: string } | undefined;

const nameOf = (n: NameField): string => (typeof n === "string" ? n : (n?.full ?? ""));
const imageOf = (i: ImageField): string => httpsOnly(typeof i === "string" ? i : i?.jpg);

interface CharactersJson {
  data?: {
    name?: NameField;
    image?: ImageField;
    role?: string;
    voice_actors?: { name?: NameField; image?: ImageField; language?: string; cast?: string }[];
  }[];
}

export async function getCharacters(title: string): Promise<CharacterInfo[]> {
  if (!extrasEnabled()) return [];
  try {
    const id = await findAnimeId(title);
    if (!id) return [];
    return await cached(`${SOURCE}:chars:${id}`, 6 * HOUR, async () => {
      const json = await fetchJson<CharactersJson>(
        `${cdnUrl()}/anime/${encodeURIComponent(id)}/characters`,
        {
          source: SOURCE,
          timeoutMs: 12000,
        },
      );
      return (Array.isArray(json.data) ? json.data : [])
        .map((c): CharacterInfo => ({
          name: nameOf(c.name),
          role: c.role ?? "",
          image: imageOf(c.image),
          voiceActors: (c.voice_actors ?? [])
            .map((v) => ({
              name: nameOf(v.name),
              language: v.language || v.cast || "",
              image: imageOf(v.image),
            }))
            .filter((v) => v.name),
        }))
        .filter((c) => c.name)
        .slice(0, 24);
    });
  } catch (err) {
    console.warn("[extras] karakter gagal:", err instanceof Error ? err.message : err);
    return [];
  }
}

/* --------------------------------- Berita --------------------------------- */

export interface NewsItem {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
  url: string;
  postedAt: string;
}

export async function getNews(page = 1): Promise<NewsItem[]> {
  if (!extrasEnabled()) return [];
  const safePage = Math.min(10, Math.max(1, Math.floor(page) || 1));
  page = safePage;
  // Sumber mengulang halaman terakhir untuk page di luar ujung
  // (hal.3 = hal.10 persis): halaman >3 hanya bila hal.3 penuh.
  if (page > 4) return [];
  if (page > 3) {
    const third = await getNews(3);
    if (third.length < 24) return [];
  }
  // Stale persisten D1: berita lama disajikan seketika sambil
  // refresh latar; latar depan tidak menunggu sumber 8-12 dtk.
  const d1 = await readD1Cache<NewsItem[]>(`news:${page}`).catch(() => null);
  const fetchNews = async (): Promise<NewsItem[]> => {
    const items = await cached(`${SOURCE}:news2:${page}`, 15 * MIN, async () => {
      const base = baseUrl();
      const html = await (
        await request(page > 1 ? `${base}/news?page=${page}` : `${base}/news`, {
          source: SOURCE,
          timeoutMs: 2800,
        })
      ).text();
      const $ = cheerio.load(html);
      const items: NewsItem[] = [];
      $(".zr-news-list .item").each((_, el) => {
        const node = $(el);
        const title = cleanText(node.find(".news-title").text());
        const url = httpsOnly(absUrl(base, node.find(".zrn-title").attr("href")));
        if (!title || !url) return;
        const img = node.find(".zrn-image");
        items.push({
          id: url.split("/").filter(Boolean).pop() ?? url,
          title,
          description: cleanText(node.find(".description").text()).slice(0, 280),
          thumbnail: httpsOnly(absUrl(base, img.attr("src") || img.attr("data-src"))),
          url,
          postedAt: cleanText(node.find(".time-posted").text())
            .replace(/(\d+)\s*minutes? ago/i, "$1 menit lalu")
            .replace(/(\d+)\s*hours? ago/i, "$1 jam lalu")
            .replace(/(\d+)\s*days? ago/i, "$1 hari lalu")
            .replace(/an hour ago/i, "1 jam lalu")
            .replace(/a minute ago/i, "1 menit lalu"),
        });
      });
      return items;
    }, { shouldCache: (v: NewsItem[]) => v.length > 0 });
    if (items.length > 0) {
      backgroundRefresh(writeD1Cache(`news:${page}`, items, 15 * MIN));
    }
    return items;
  };
  if (d1 && Array.isArray(d1.value) && d1.value.length > 0) {
    if (d1.expiresAt > Date.now()) return cloneCacheValue(d1.value);
    backgroundRefresh(fetchNews().catch(() => []));
    return cloneCacheValue(d1.value);
  }
  try {
    return await fetchNews();
  } catch (err) {
    console.warn("[extras] berita gagal:", err instanceof Error ? err.message : err);
    return d1?.value ?? [];
  }
}

/* -------------------------------- Top search -------------------------------- */

export async function getTopSearch(): Promise<string[]> {
  if (!extrasEnabled()) return [];
  try {
    return await cached(`${SOURCE}:top-search`, 30 * MIN, async () => {
      const html = await (
        await request(`${baseUrl()}/`, { source: SOURCE, timeoutMs: 12000 })
      ).text();
      const $ = cheerio.load(html);
      const seen = new Set<string>();
      const out: string[] = [];
      $(".xhashtag .item").each((_, el) => {
        const text = cleanText($(el).text());
        const key = text.toLowerCase();
        if (text && text.length <= 60 && !seen.has(key)) {
          seen.add(key);
          out.push(text);
        }
      });
      return out.slice(0, 12);
    }, { shouldCache: (v: string[]) => v.length > 0 });
  } catch (err) {
    console.warn("[extras] top search gagal:", err instanceof Error ? err.message : err);
    return [];
  }
}

/* --------------------------- Jadwal harian extras --------------------------- */

export interface ExtrasScheduleEntry {
  title: string;
  time: string | null;
  episode: number | null;
}

/**
 * Jadwal tayang satu tanggal dari /ajax/schedules?date=YYYY-MM-DD
 * (blok "Estimated Schedule" di beranda sumber extras). Balasannya
 * {status:200, result:"<li>...</li>"}; tiap li memuat judul, jam, dan
 * nomor episode. Endpoint ini dari VM menggantung >45 dtk, tetapi
 * jalur AJAX extras yang sama (berita/karakter) menjawab dari Worker,
 * jadi dicoba dari Worker dengan timeout ajax standar dan kegagalan
 * satu tanggal tidak menjatuhkan tanggal lain.
 */
export async function getExtrasSchedule(dateIso: string): Promise<ExtrasScheduleEntry[]> {
  if (!extrasEnabled()) return [];
  const json = await ajax<{ status?: number; result?: string }>(
    `/ajax/schedules?date=${encodeURIComponent(dateIso)}`, 5000,
  );
  if (!json || typeof json.result !== "string") return [];
  const $ = cheerio.load(`<ul>${json.result}</ul>`);
  const out: ExtrasScheduleEntry[] = [];
  $("li").each((_, el) => {
    const li = $(el);
    if (li.hasClass("schedule-status")) return;
    const anchor = li.find("a[title]").first();
    const title = (anchor.attr("title") || anchor.text() || li.find("[data-title]").first().attr("data-title") || "")
      .replace(/\s+/g, " ").trim();
    if (!title || title.length < 2) return;
    const text = li.text().replace(/\s+/g, " ");
    const time = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)?.[0] ?? null;
    const ep = text.match(/\b(?:episode|eps?)\s*(\d+)\b/i)?.[1];
    out.push({ title, time, episode: ep ? Number(ep) : null });
  });
  return out;
}
