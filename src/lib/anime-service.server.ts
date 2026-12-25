import type {
  AnimeDetail,
  AnimeSummary,
  BatchDetail,
  DirectoryGroup,
  GenreItem,
  HomeSections,
  ListResult,
  QualityServerGroup,
  ScheduleMap,
  StreamResult,
} from "./anime-types";
import { SCHEDULE_DAYS } from "./anime-types";
import { cached, cloneCacheValue, peekCached, putCachedValue, readPersistentValue, withTimeout, writePersistentValue } from "./sources/cache.server";
import { readD1Cache, writeD1Cache } from "./d1-cache.server";
import { backgroundRefresh } from "./request-context.server";
import { BROWSER_UA, fetchText, isDirectMediaUrl, slugify } from "./sources/http.server";
import { extractTitleAndEpisodeFromSlug, normalizeTitle, parseId, toEpisodeId } from "./sources/ids";
import {
  normalizeLoose,
  parseSearchQuery,
  stripSeasonWords,
  titleSeason,
  tokenCoverage,
  type ParsedQuery,
} from "./search-query";
import { findBatchFor, getBatchDetail, searchBatch } from "./sources/kusonime.server";
import { resolveNontonAnimeIdPlayer } from "./sources/nontonanimeid.server";
import { enabledSources, getSource } from "./sources/registry.server";
import { decodeStreamUrl } from "./sources/nontonanime.server";
import { getExtrasSchedule } from "./sources/extras.server";
import { resolveSamehadakuPlayer } from "./sources/samehadaku.server";
import { assertPublicHttpUrl, decodeServerRef, encodeServerRef } from "./sources/token.server";
import { formatSafePoster } from "./sources/poster.server";
import { GENRE_SEED } from "./genre-seed.server";
import { cleanSynopsis, synopsisLanguage, translateSynopsisToId } from "./synopsis.server";
import { formatReleaseDate } from "./format-date";
import {
  getSearchQueryTerms,
  resolveAnimeAliases,
  type AnimeAliasData,
} from "./sources/alias.server";
import { extractBloggerMedia } from "./blogger-media.server";
import { stripQualityTokens } from "./sources/types";
import type {
  AnimeSource,
  HomeFeed,
  SourceId,
  SourceDetail,
  SourceItem,
  SourcePage,
  SourceServer,
  SourceStream,
} from "./sources/types";

const MIN = 60 * 1000;
const SOURCE_TIMEOUT_MS = 14000;
const DETAIL_TIMEOUT_MS = 12000;

/* ========================================================================== */
/*                                  HELPERS                                   */
/* ========================================================================== */


/* Genre kanonis: hanya genre sungguhan yang terbukti punya judul di sumber
   (diuji 18 Des 2026: tiap slug di bawah mengembalikan judul dari Aniwatch;
   Yaoi/Yuri 404 di sana dan tercakup Boys Love/Girls Love). Tema MAL seperti
   Adult Cast, CGDCT, Award Winning, Animation, Teen, Cars, Business bukan
   genre dan tidak lagi ditampilkan. Daftar lama menggabungkan 50 label
   Aniwatch + 38 genre standar paksa = 95 genre, 53 di antaranya kosong. */
const GENRE_REGISTRY: Record<string, string> = {
  action: "Action", adventure: "Adventure", "avant-garde": "Avant Garde",
  "boys-love": "Boys Love", comedy: "Comedy", demons: "Demons",
  drama: "Drama", ecchi: "Ecchi", erotica: "Erotica", fantasy: "Fantasy",
  game: "Game", "girls-love": "Girls Love", gourmet: "Gourmet",
  harem: "Harem", hentai: "Hentai", historical: "Historical",
  horror: "Horror", isekai: "Isekai", josei: "Josei", kids: "Kids",
  magic: "Magic", "martial-arts": "Martial Arts", mecha: "Mecha",
  military: "Military", music: "Music", mystery: "Mystery",
  parody: "Parody", police: "Police", psychological: "Psychological",
  romance: "Romance", samurai: "Samurai", school: "School",
  "sci-fi": "Sci-Fi", seinen: "Seinen", shoujo: "Shoujo",
  shounen: "Shounen", "slice-of-life": "Slice of Life", space: "Space",
  sports: "Sports", "super-power": "Super Power",
  supernatural: "Supernatural", suspense: "Suspense", thriller: "Thriller",
  vampire: "Vampire",
};
const GENRE_ALIASES: Record<string, string> = {
  "action-&-adventure": "action", "sci-fi-&-fantasy": "sci-fi",
  "school-life": "school",
  "shoujo-ai": "girls-love", yaoi: "boys-love", yuri: "girls-love",
  superpower: "super-power", "super-powers": "super-power",
  "martial-art": "martial-arts", "slice-life": "slice-of-life",
  "science-fiction": "sci-fi", scifi: "sci-fi", demon: "demons",
  "video-game": "game", "strategy-game": "game", "high-stakes-game": "game",
  "reverse-harem": "harem", "love-polygon": "romance",
  "combat-sports": "sports", "team-sports": "sports", racing: "sports",
  detective: "mystery", investigation: "mystery", crime: "mystery",
  "organized-crime": "mystery", gore: "horror", survival: "thriller",
  "time-travel": "sci-fi", reincarnation: "isekai", "urban-fantasy": "fantasy",
  mythology: "fantasy", "mahou-shoujo": "magic", villainess: "fantasy",
  family: "slice-of-life", childcare: "slice-of-life",
  iyashikei: "slice-of-life", workplace: "slice-of-life",
  "work-life": "slice-of-life", educational: "kids",
  "fantasy-world": "fantasy", "contemporary-fantasy": "fantasy",
  "urban-fantasy-2": "fantasy", "virtual-reality": "game",
  "space-opera": "space", pirate: "adventure", cops: "police",
  war: "military", "super-deformed": "comedy", swordplay: "action",
  "martial-arts-2": "martial-arts", violence: "action",
  "coming-of-age": "drama", "slice-of-life-2": "slice-of-life",
};
export function canonicalGenreId(raw: string): string | null {
  const slug = raw.toLowerCase().trim()
    .replace(/\s*\(\s*\d+\s*\)/g, "")
    .replace(/\s+anime$/i, "").replace(/-anime$/i, "")
    .replace(/[_\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  if (GENRE_REGISTRY[slug]) return slug;
  return GENRE_ALIASES[slug] ?? null;
}
function normalizeGenres(list: string[] | undefined | null): string[] {
  const out: string[] = [];
  for (const g of list ?? []) {
    const id = canonicalGenreId(g);
    if (id && !out.includes(GENRE_REGISTRY[id]!)) out.push(GENRE_REGISTRY[id]!);
  }
  return out;
}

// Judul kartu sumber sering kotor: akhiran "poster" (alt gambar Aniwatch),
// "Episode N Subtitle Indonesia" (Samehadaku), label [RAW]. Dibersihkan
// supaya kartu tampil rapi dan pencocokan genre/metadata tidak meleset.
export function cleanCatalogTitle(title: string): string {
  return title
    .replace(/\\"/g, '"')
    .replace(/\s*\[(?:raw|sub[^\]]*)\]\s*$/i, "")
    .replace(/\s+episode\s+\d+.*$/i, "")
    .replace(/\s+poster$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function toSummary(item: SourceItem): AnimeSummary {
  const poster = formatSafePoster(item.poster, item.title);
  const cover = formatSafePoster(item.cover || item.poster, item.title);

  // Accurate status normalization for old vs ongoing anime
  let normalizedStatus = item.status;
  if (normalizedStatus && /^(popular|hot|trending)$/i.test(normalizedStatus.trim())) normalizedStatus = null;
  if (normalizedStatus && /ongoing|tayang|airing/i.test(normalizedStatus)) normalizedStatus = "Ongoing";
  const currentYear = new Date().getFullYear();
  const yearNum = item.year ? parseInt(item.year, 10) : null;
  const isPastYear = yearNum !== null && yearNum > 1900 && yearNum < currentYear;

  if (normalizedStatus && /tamat|complete|finish|selesai|ended/i.test(normalizedStatus)) {
    normalizedStatus = "Completed";
  } else if (isPastYear && (!normalizedStatus || !/ongoing|tayang/i.test(normalizedStatus))) {
    // Anime from past years that are not actively airing are Completed
    normalizedStatus = "Completed";
  } else if (item.type === "Movie" && (!normalizedStatus || isPastYear)) {
    normalizedStatus = "Completed";
  }

  // Only assign active broadcast day if the anime is not completed
  const activeDay = isPastYear || normalizedStatus === "Completed" ? null : item.day;

  return {
    id: item.id,
    title: cleanCatalogTitle(item.title),
    poster,
    cover,
    score: item.score,
    status: normalizedStatus,
    type: item.type ? item.type.replace(/^tv$/i, "TV").replace(/^movie$/i, "Movie").replace(/^ova$/i, "OVA").replace(/^ona$/i, "ONA") : null,
    genres: normalizeGenres(item.genres),
    synopsis: (() => { const s = cleanSynopsis(item.synopsis); return s && synopsisLanguage(s) !== "en" ? s : null; })(),
    year: item.year,
    views: item.views,
    day: activeDay,
    releaseDay: activeDay,
    latestReleaseDate: item.episodeLabel,
    episodeCount: null,
  };
}


/* ========================================================================== */
/*              ENRICHMENT GENRE KATALOG + INDEKS KEANGGOTAAN                 */
/* ========================================================================== */

// Kartu katalog dari semua sumber hampir tidak pernah membawa genre
// (audit 18 Des 2026: 192 judul unik beranda/ongoing/popular/tamat/jadwal,
// 0% ber-genre, hanya 14% muncul di halaman genre mana pun karena isi
// genre praktis hanya dari Aniwatch). Supaya SEMUA judul katalog masuk
// genre, genre tiap judul dilengkapi dari data nyata berurutan:
// kategori Kitsu (judul harus cocok), genre detail sumbernya sendiri,
// lalu AniList. Hasil per judul di-cache persisten 30 hari; yang gagal
// di semua jalur tetap kosong jujur dan dicoba lagi sesudah 12 jam.
// Seed judul dikenal -> genre + item anggota, kunci judul ternormalisasi
// (normalizeTitle sama dengan kunci indeks keanggotaan).
const seedGenresByKey = new Map<string, string[]>();
const seedGenresById = new Map<string, string[]>();
const seedMembersBySlug = new Map<string, AnimeSummary[]>();
for (const [id, title, poster, score, status, type, genres, year] of GENRE_SEED) {
  const key = normalizeTitle(title) || id;
  seedGenresByKey.set(key, genres);
  seedGenresById.set(id, genres);
  const item: AnimeSummary = {
    id, title, poster, cover: poster,
    score: score == null ? null : String(score),
    status, type, genres: [...genres], synopsis: null,
    year: year == null ? null : String(year),
    views: null, day: null, releaseDay: null,
    latestReleaseDate: null, episodeCount: null,
  };
  for (const g of genres) {
    const slug = canonicalGenreId(g);
    if (!slug) continue;
    const list = seedMembersBySlug.get(slug) ?? [];
    list.push(item);
    seedMembersBySlug.set(slug, list);
  }
}
function knownGenresFor(item: AnimeSummary): string[] {
  const key = normalizeTitle(item.title) || item.id;
  return titleGenreMemory.get(key) ?? seedGenresByKey.get(key) ?? [];
}

const genreNegativeCache = new Map<string, number>();
let genreSlotsActive = 0;
const genreSlotWaiters: (() => void)[] = [];
async function withGenreSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (genreSlotsActive >= 12) {
    await new Promise<void>((resolve) => genreSlotWaiters.push(resolve));
  }
  genreSlotsActive++;
  try {
    return await fn();
  } finally {
    genreSlotsActive--;
    genreSlotWaiters.shift()?.();
  }
}

function titleMatchScore(wanted: string, candidate: string): number {
  const w = normalizeTitle(wanted);
  const c = normalizeTitle(candidate);
  if (!w || !c) return 0;
  if (w === c) return 100;
  const wCore = stripSeasonWords(normalizeLoose(wanted));
  const cCore = stripSeasonWords(normalizeLoose(candidate));
  if (wCore && wCore === cCore) return 90;
  // Entri spesial/OVA/franchise: judul kandidat adalah awalan judul
  // katalog (mis. "Overlord Ple Ple Pleiades" untuk "...Nazarick's
  // Greatest Crisis") atau sebaliknya — genre franchise-nya sama.
  const shorter = wCore.length <= cCore.length ? wCore : cCore;
  const longer = wCore.length <= cCore.length ? cCore : wCore;
  if (shorter.length >= 8 && longer.startsWith(shorter + " ")) return 85;
  return Math.round(tokenCoverage(wCore, cCore) * 80);
}

async function fetchKitsuGenres(title: string): Promise<string[]> {
  const variants = [
    title,
    stripSeasonWords(normalizeLoose(title)),
    title.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim(),
    title.split(":")[0]?.trim() ?? "",
  ].filter((v, i, arr) => v && v.length >= 3 && arr.indexOf(v) === i);
  for (const variant of variants.slice(0, 3)) {
    try {
      const url =
        `https://kitsu.io/api/edge/anime?filter%5Btext%5D=${encodeURIComponent(variant)}` +
        `&page%5Blimit%5D=5&include=categories`;
      const res = await fetch(url, {
        headers: { Accept: "application/vnd.api+json", "User-Agent": BROWSER_UA },
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: {
          id: string;
          attributes?: {
            canonicalTitle?: string;
            titles?: Record<string, string | null>;
            abbreviatedTitles?: string[];
          };
          relationships?: { categories?: { data?: { id: string }[] } };
        }[];
        included?: { id: string; type: string; attributes?: { title?: string } }[];
      };
      const categoryName = new Map<string, string>();
      for (const inc of json.included ?? []) {
        if (inc.type === "categories" && inc.attributes?.title) {
          categoryName.set(inc.id, inc.attributes.title);
        }
      }
      let best: { score: number; genres: string[] } | null = null;
      for (const media of json.data ?? []) {
        const names = [
          media.attributes?.canonicalTitle,
          ...Object.values(media.attributes?.titles ?? {}),
          ...(media.attributes?.abbreviatedTitles ?? []),
        ].filter(Boolean) as string[];
        const score = Math.max(0, ...names.map((n) => titleMatchScore(title, n)));
        if (score < 70) continue;
        const genres = normalizeGenres(
          (media.relationships?.categories?.data ?? [])
            .map((c) => categoryName.get(c.id))
            .filter(Boolean) as string[],
        );
        if (genres.length && (!best || score > best.score)) best = { score, genres };
      }
      if (best) return best.genres;
    } catch {
      // jalur berikutnya
    }
  }
  return [];
}


// Memori judul -> genre, diisi dari snapshot indeks + hasil enrichment.
// Menghindari baca Cache API per judul (tiap baca = subrequest).
const titleGenreMemory = new Map<string, string[]>();
const genreAttemptedAt = new Map<string, number>();
let genreFallbackWindowAt = 0;
let genreFallbackCount = 0;
let genreCrossWindowAt = 0;
let genreCrossCount = 0;
function takeGenreCrossBudget(): boolean {
  if (Date.now() - genreCrossWindowAt > 10 * 1000) {
    genreCrossWindowAt = Date.now();
    genreCrossCount = 0;
  }
  if (genreCrossCount >= 2) return false;
  genreCrossCount++;
  return true;
}
function takeGenreFallbackBudget(): boolean {
  if (Date.now() - genreFallbackWindowAt > 3000) {
    genreFallbackWindowAt = Date.now();
    genreFallbackCount = 0;
  }
  if (genreFallbackCount >= 14) return false;
  genreFallbackCount++;
  return true;
}

async function lookupTitleGenres(item: AnimeSummary): Promise<string[]> {
  const title = cleanCatalogTitle(item.title);
  const key = normalizeTitle(title) || item.id;
  const known = knownGenresFor(item);
  if (known.length) return known;
  const negativeAt = genreNegativeCache.get(key);
  // Negatif tidak memblokir: antrean enrichment sudah mengutamakan yang
  // belum dicoba dan anggaran membatasi jumlah lookup per invocation,
  // sedangkan judul negatif justru butuh jalur lintas-sumber di bawah.
  const genres = await (async () => {
        // Kitsu duluan: satu subrequest, kategori lengkap termasuk
        // demografi (Shounen/Seinen). Detail sumber sendiri cadangan
        // bila Kitsu tidak menemukan judulnya. AniList membalas 403
        // dari Worker (terbukti di log), jadi tidak dipakai di sini.
        const kitsu = await fetchKitsuGenres(title);
        if (kitsu.length) return kitsu;
        const parsed = parseId(item.id);
        if (parsed?.kind === "anime") {
          try {
            const detail = await withTimeout(
              getSource(parsed.source).getDetail(parsed.slug),
              7000,
              `${parsed.source}.detail-genre`,
            );
            const own = normalizeGenres(detail.genres);
            if (own.length) return own;
          } catch {
            // tetap kosong jujur
          }
        }
        // Judul keras (pernah gagal di percobaan sebelumnya): cari judul
        // sama di sumber lain, ambil genre kartu/detailnya. Mahal
        // subrequest, jadi hanya untuk yang sudah terbukti sulit.
        if (negativeAt && takeGenreCrossBudget()) {
          try {
            // Tiga sumber paling berguna saja: pencarian 8 sumber
            // sekaligus membuat invocation kena batas resource (1102).
            const settled = await Promise.allSettled(
              (["samehadaku", "nimegami", "aniwatch"] as SourceId[]).map((id) =>
                withTimeout(getSource(id).search(title, 1), 3000, `${id}.search-genre`),
              ),
            );
            const candidates = settled.flatMap((r) =>
              r.status === "fulfilled" ? r.value.items : [],
            );
            const exact = candidates.find(
              (c) => titleMatchScore(title, cleanCatalogTitle(c.title)) >= 90,
            );
            if (exact) {
              const fromCard = normalizeGenres(exact.genres);
              if (fromCard.length) return fromCard;
              const parsedExact = parseId(exact.id);
              if (parsedExact?.kind === "anime") {
                const detail = await withTimeout(
                  getSource(parsedExact.source).getDetail(parsedExact.slug),
                  7000,
                  `${parsedExact.source}.detail-genre-cross`,
                );
                const own = normalizeGenres(detail.genres);
                if (own.length) return own;
              }
            }
          } catch {
            // tetap kosong jujur
          }
        }
        return [] as string[];
      })().catch(() => [] as string[]);
  if (genres.length) titleGenreMemory.set(key, genres);
  else genreNegativeCache.set(key, Date.now());
  return genres;
}

// Indeks keanggotaan genre: judul katalog yang pernah terlihat + genrenya
// terdaftar di sini (memori isolate + snapshot Cache API), supaya halaman
// genre memuat judul katalog Sub Indo, bukan hanya hasil genre sumber.
const genreIndex = new Map<string, Map<string, AnimeSummary>>();
const genreDirtySlugs = new Set<string>();
let genreMetaLoadedAt = 0;
const genreMembersLoadedAt = new Map<string, number>();

// Persistensi dipecah per genre + satu meta kecil (judul->genre,
// percobaan, negatif). Snapshot tunggal semua genre terlalu besar:
// parse/stringify-nya di tiap isolate membuat invocation genre kena
// batas resource Worker (1102).
let genreSnapshotScheduled = false;
function scheduleGenreSnapshot(): void {
  if (genreSnapshotScheduled) return;
  genreSnapshotScheduled = true;
  backgroundRefresh(
    (async () => {
      // Tunggu sebentar supaya pendaftaran beruntun dalam satu muatan
      // katalog tergabung, lalu tulis SEMUA slug kotor. Cara lama
      // (maks 8 slug per 8 detik, panggilan di dalam jendela dibuang)
      // membuat sebagian indeks tidak pernah tersimpan.
      await new Promise((resolve) => setTimeout(resolve, 2000));
      genreSnapshotScheduled = false;
      const dirty = [...genreDirtySlugs];
      genreDirtySlugs.clear();
      for (const slug of dirty) {
        const existing = await readPersistentValue<AnimeSummary[]>(
          `genre-members:v2:${slug}`,
        ).catch(() => undefined);
        const merged = new Map<string, AnimeSummary>();
        for (const item of existing ?? []) {
          merged.set(normalizeTitle(item.title) || item.id, item);
        }
        for (const [key, item] of genreIndex.get(slug) ?? []) {
          merged.set(key, item);
        }
        writePersistentValue(
          `genre-members:v2:${slug}`,
          [...merged.values()].slice(-600),
          7 * 24 * 60 * MIN,
        );
      }
      const meta = await readPersistentValue<{
        attempted?: Record<string, number>;
        negative?: Record<string, number>;
        titleGenres?: Record<string, string[]>;
      }>("genre-meta:v2").catch(() => undefined);
      writePersistentValue(
        "genre-meta:v2",
        {
          attempted: {
            ...(meta?.attempted ?? {}),
            ...Object.fromEntries(genreAttemptedAt),
          },
          negative: {
            ...(meta?.negative ?? {}),
            ...Object.fromEntries(genreNegativeCache),
          },
          titleGenres: {
            ...(meta?.titleGenres ?? {}),
            ...Object.fromEntries(titleGenreMemory),
          },
        },
        7 * 24 * 60 * MIN,
      );
      if (genreDirtySlugs.size > 0) scheduleGenreSnapshot();
    })(),
  );
}

function registerGenreMembers(items: AnimeSummary[]): void {
  let changed = false;
  for (const rawItem of items) {
    const key = normalizeTitle(rawItem.title) || rawItem.id;
    const seedGenres = seedGenresByKey.get(key) ?? [];
    if (
      seedGenres.length &&
      (rawItem.genres ?? []).every((g) => seedGenres.includes(g))
    ) {
      continue;
    }
    const item = seedGenres.length
      ? { ...rawItem, genres: [...new Set([...(rawItem.genres ?? []), ...seedGenres])] }
      : rawItem;
    if (item.genres?.length && !titleGenreMemory.has(key)) {
      titleGenreMemory.set(key, [...item.genres]);
      changed = true;
    }
    for (const genreName of item.genres ?? []) {
      const slug = canonicalGenreId(genreName);
      if (!slug) continue;
      let members = genreIndex.get(slug);
      if (!members) {
        members = new Map();
        genreIndex.set(slug, members);
      }
      const existing = members.get(key);
      if (!existing || (item.genres?.length ?? 0) > (existing.genres?.length ?? 0)) {
        members.set(key, {
          id: item.id,
          title: item.title,
          poster: item.poster,
          cover: item.cover ?? item.poster,
          score: item.score ?? null,
          status: item.status ?? null,
          type: item.type ? item.type.replace(/^tv$/i, "TV").replace(/^movie$/i, "Movie").replace(/^ova$/i, "OVA").replace(/^ona$/i, "ONA") : null,
          genres: [...(item.genres ?? [])],
          synopsis: null,
          year: item.year ?? null,
          views: null,
          day: null,
          releaseDay: null,
          latestReleaseDate: item.latestReleaseDate ?? null,
          episodeCount: null,
        });
        genreDirtySlugs.add(slug);
        changed = true;
      }
      while (members.size > 600) {
        const oldest = members.keys().next().value;
        if (oldest === undefined) break;
        members.delete(oldest);
      }
    }
  }
  if (changed) scheduleGenreSnapshot();
}

async function loadGenreMeta(): Promise<void> {
  if (Date.now() - genreMetaLoadedAt < 60 * 1000) return;
  genreMetaLoadedAt = Date.now();
  try {
    const meta = await readPersistentValue<{
      attempted?: Record<string, number>;
      negative?: Record<string, number>;
      titleGenres?: Record<string, string[]>;
    }>("genre-meta:v2");
    if (!meta) return;
    for (const [key, genres] of Object.entries(meta.titleGenres ?? {})) {
      if (!titleGenreMemory.has(key)) titleGenreMemory.set(key, genres);
    }
    for (const [key, at] of Object.entries(meta.attempted ?? {})) {
      if (!genreAttemptedAt.has(key)) genreAttemptedAt.set(key, at);
    }
    for (const [key, at] of Object.entries(meta.negative ?? {})) {
      if (!genreNegativeCache.has(key)) genreNegativeCache.set(key, at);
    }
  } catch {
    // dibangun ulang dari katalog
  }
}

async function loadGenreMembers(slug: string): Promise<void> {
  if (Date.now() - (genreMembersLoadedAt.get(slug) ?? 0) < 60 * 1000) return;
  genreMembersLoadedAt.set(slug, Date.now());
  try {
    const items = await readPersistentValue<AnimeSummary[]>(
      `genre-members:v2:${slug}`,
    );
    if (items?.length) {
      let members = genreIndex.get(slug);
      if (!members) {
        members = new Map();
        genreIndex.set(slug, members);
      }
      for (const item of items) {
        members.set(normalizeTitle(item.title) || item.id, item);
      }
    }
  } catch {
    // indeks dibangun ulang dari katalog
  }
}

// Lengkapi genre kartu yang kosong dengan tenggat keras: yang belum
// selesai tetap berjalan di latar (waitUntil) dan masuk cache persisten,
// jadi muatan berikutnya lengkap tanpa menahan halaman sekarang.
async function enrichSummaries(
  items: AnimeSummary[],
  deadlineMs = 2200,
): Promise<AnimeSummary[]> {
  const out = items.map((item) => ({
    ...item,
    title: cleanCatalogTitle(item.title),
    genres: [...(item.genres ?? [])],
  }));
  await loadGenreMeta().catch(() => undefined);
  const unknown = new Map<string, AnimeSummary[]>();
  for (const item of out) {
    if (item.genres.length) continue;
    const key = normalizeTitle(item.title) || item.id;
    const known = knownGenresFor(item);
    if (known.length) {
      item.genres = [...new Set([...item.genres, ...known])];
      continue;
    }
    const group = unknown.get(key) ?? [];
    group.push(item);
    unknown.set(key, group);
  }
  if (unknown.size > 0) {
    const work = (async () => {
      // Genre dilengkapi dari detail sumber sendiri (Kitsu cadangan),
      // dibatasi anggaran 14 lookup per jendela invocation supaya tidak
      // menabrak batas 50 subrequest Worker. Judul yang belum pernah
      // dicoba didahulukan; hasil masuk indeks persisten sehingga tiap
      // request berikutnya melanjutkan dari progres sebelumnya sampai
      // seluruh katalog ber-genre.
      // Deterministik: belum pernah dicoba dulu, lalu yang percobaan
      // terakhirnya paling lama. Acak membuat judul yang sama bisa
      // terus terlewat anggaran di colo dingin.
      const queue = [...unknown.entries()].sort((a, b) => {
        const aAt = genreAttemptedAt.get(a[0]) ?? 0;
        const bAt = genreAttemptedAt.get(b[0]) ?? 0;
        return aAt - bAt || a[0].localeCompare(b[0]);
      });
      const jobs: Promise<void>[] = [];
      for (const [key, group] of queue) {
        if (!takeGenreFallbackBudget()) break;
        genreAttemptedAt.set(key, Date.now());
        jobs.push(
          (async () => {
            const genres = await lookupTitleGenres(group[0]!);
            if (genres.length) for (const item of group) item.genres = [...genres];
          })(),
        );
      }
      await Promise.allSettled(jobs);
      registerGenreMembers(out);
    })();
    backgroundRefresh(work);
    await Promise.race([
      work,
      new Promise((resolve) => setTimeout(resolve, deadlineMs)),
    ]);
  }
  registerGenreMembers(out);
  return out;
}

interface SourceResult<T> {
  source: SourceId;
  value: T;
}

// Semua sumber dipanggil bersamaan, yang gagal atau terlalu lama dilewati tanpa merusak hasil lain.
// Dengan softDeadlineMs, halaman tidak menunggu sumber paling lambat:
// bila tenggat lewat dan sudah ada cukup hasil, hasil parsial dipakai
// (sumber lambat tetap menyelesaikan scraping-nya ke cache per-sumber
// untuk request berikutnya). Tanpa tenggat, satu sumber lambat bisa
// menahan TTFB beranda sampai belasan detik pada cache dingin.
async function fromSources<T>(
  label: string,
  pick: (source: AnimeSource) => Promise<T> | undefined,
  opts?: { softDeadlineMs?: number; hardDeadlineMs?: number; minResults?: number; isEnough?: (values: T[]) => boolean },
): Promise<{ results: SourceResult<T>[]; attempted: number }> {
  const calls: { source: AnimeSource; promise: Promise<T> }[] = [];
  for (const source of enabledSources()) {
    // Sumber terbukti 403/503 dari Worker hanya membakar CPU parsing
    // halaman error (1102): pencarian cukup sumber terjangkau.
    if (label === "search" && ["stucknime","gomunime","nontonanimeid","nimegami"].includes(source.id)) continue;
    const promise = pick(source);
    if (promise) {
      calls.push({
        source,
        promise: withTimeout(promise, SOURCE_TIMEOUT_MS, `${source.id}.${label}`),
      });
    }
  }
  const allSettled = Promise.allSettled(calls.map((c) => c.promise));
  let settled: PromiseSettledResult<T>[];
  if (opts?.softDeadlineMs) {
    const tracked: (PromiseSettledResult<T> | undefined)[] = calls.map(() => undefined);
    calls.forEach((c, i) => {
      void c.promise.then(
        (value) => {
          tracked[i] = { status: "fulfilled", value };
        },
        (reason) => {
          tracked[i] = { status: "rejected", reason };
        },
      );
    });
    const deadline = new Promise<"deadline">((resolve) =>
      setTimeout(() => resolve("deadline"), opts.softDeadlineMs),
    );
    // Tenggat keras: tanpa ini, hasil belum cukup di tenggat lunak
    // berarti menunggu sumber paling lambat sampai 14 dtk (jadwal/
    // ongoing/tamat dingin 8-9 dtk, 24 Des 2026).
    const hard = opts.hardDeadlineMs
      ? new Promise<"hard">((resolve) => setTimeout(() => resolve("hard"), opts.hardDeadlineMs))
      : new Promise<"hard">(() => undefined);
    const winner = await Promise.race([allSettled.then(() => "all" as const), deadline, hard]);
    const fulfilledValues = tracked
      .filter((t): t is PromiseFulfilledResult<T> => t?.status === "fulfilled")
      .map((t) => t.value);
    const enough =
      fulfilledValues.length >= (opts.minResults ?? 1) ||
      (opts.isEnough ? opts.isEnough(fulfilledValues) : false);
    settled =
      winner === "hard" || (winner === "deadline" && enough)
        ? tracked.map(
            (t) =>
              t ?? { status: "rejected" as const, reason: new Error("lewat tenggat") },
          )
        : winner === "deadline"
          ? await Promise.race([
              allSettled,
              hard.then(() =>
                tracked.map(
                  (t) =>
                    t ?? { status: "rejected" as const, reason: new Error("lewat tenggat keras") },
                ),
              ),
            ])
          : await allSettled;
  } else {
    settled = await allSettled;
  }
  const results: SourceResult<T>[] = [];
  settled.forEach((res, i) => {
    const call = calls[i];
    if (!call) return;
    if (res.status === "fulfilled") {
      results.push({ source: call.source.id, value: res.value });
    } else {
      const reason = res.reason instanceof Error ? res.reason.message : String(res.reason);
      if (!reason.includes("403")) {
        console.warn(`[sources] ${call.source.id}.${label} gagal: ${reason}`);
      }
    }
  });
  return { results, attempted: calls.length };
}

// Skor kelengkapan entri untuk memilih wakil judul kembar antar-sumber:
// Sub Indo di atas Sub Eng (Aniwatch), poster asli di atas kosong,
// label episode/score/sinopsis sebagai penentu berikutnya.
function itemCompleteness(item: SourceItem): number {
  let score = 0;
  if (!item.id.startsWith("aw_")) score += 100;
  if (item.poster && /^https?:\/\//i.test(item.poster)) score += 40;
  if (item.episodeLabel) score += 10;
  if (item.score) score += 5;
  if (item.synopsis) score += 5;
  if (item.genres && item.genres.length > 0) score += 3;
  if (item.year) score += 2;
  return score;
}

// Hasil tiap sumber diselang-seling; judul kembar (kunci judul ternormalisasi)
// hanya tampil sekali, diwakili entri paling lengkap.
function mergeItems(lists: SourceItem[][], limit?: number): SourceItem[] {
  const indexByKey = new Map<string, number>();
  const out: SourceItem[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const item = list[i];
      if (!item) continue;
      // Judul berkolon: varian ejaan subjudul antar-sumber adalah
      // anime yang sama (Hell Mode: Yarikomi Suki... vs Yarikomizuki...).
      // Kunci dedupe memakai judul inti sebelum kolon + penanda season.
      const colonCore = item.title.split(":")[0] ?? item.title;
      const seasonMark = normalizeTitle(item.title).match(/season\d+/)?.[0] ?? "";
      const key =
        item.title.includes(":") && normalizeTitle(colonCore).split(" ").length >= 2
          ? `${normalizeTitle(colonCore)} ${seasonMark}`.trim()
          : normalizeTitle(item.title) || item.id;
      const existingIdx = indexByKey.get(key);
      if (existingIdx === undefined) {
        indexByKey.set(key, out.length);
        out.push(item);
      } else {
        const existing = out[existingIdx];
        if (existing) {
          // Genre digabung dari semua sumber judul yang sama: wakil terpilih
          // sering tidak membawa genre padahal sumber lain punya.
          const genres = normalizeGenres([...(existing.genres ?? []), ...(item.genres ?? [])]);
          if (itemCompleteness(item) > itemCompleteness(existing)) {
            out[existingIdx] = {
              ...item,
              poster: item.poster || existing.poster,
              genres,
            };
          } else {
            out[existingIdx] = {
              ...existing,
              poster: existing.poster || item.poster,
              genres,
            };
          }
        }
      }
      if (limit && out.length >= limit) return out;
    }
  }
  return out;
}

function mergePages(results: SourceResult<SourcePage>[], page: number): ListResult {
  const items = mergeItems(results.map((r) => r.value.items)).map(toSummary);
  const hasNext = results.some((r) => r.value.hasNext);
  return {
    items,
    page,
    hasNext,
    totalPages: hasNext ? undefined : page,
    pagination: null,
  };
}

function requireResults<T>(
  results: SourceResult<T>[],
  attempted: number,
  label: string,
): SourceResult<T>[] {
  if (results.length === 0 && attempted > 0) {
    throw new Error(`Semua sumber anime gagal dihubungi saat memuat ${label}`);
  }
  return results;
}

function titleCaseDay(value: string): string {
  const lower = value.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function relevance(
  title: string,
  itemId: string,
  parsed: ParsedQuery,
  aliasData?: AnimeAliasData | null,
): number {
  const t = normalizeLoose(title);
  const tCore = stripSeasonWords(t);
  const q = normalizeLoose(parsed.base);

  // Kecocokan judul inti dengan yang diketik (season diabaikan di sini, dinilai terpisah)
  let baseScore = 0;
  if (q) {
    if (tCore === q) baseScore = 1000;
    else if (tCore.startsWith(q)) baseScore = 600;
    else if (t.includes(q)) baseScore = 400;
    else baseScore = Math.round(tokenCoverage(q, t) * 300);
  }

  // Alias (Romaji, Inggris, Jepang, sinonim): "Yuru Camp" = "Laid-Back Camp" = ゆるキャン
  let aliasBonus = 0;
  if (aliasData) {
    const names = [
      aliasData.romaji,
      aliasData.english,
      aliasData.native,
      ...aliasData.synonyms.slice(0, 4),
    ];
    for (const name of names) {
      if (!name) continue;
      const n = stripSeasonWords(normalizeLoose(name));
      if (!n) continue;
      if (tCore === n) aliasBonus = Math.max(aliasBonus, 900);
      else if (tCore.startsWith(n)) aliasBonus = Math.max(aliasBonus, 500);
      else if (t.includes(n)) aliasBonus = Math.max(aliasBonus, 300);
    }
  }

  // Season: cocok dengan permintaan naik jauh, season lain turun, tanpa penanda dianggap season 1
  let seasonBonus = 0;
  if (parsed.season && parsed.season > 1) {
    const found = titleSeason(title);
    if (found === parsed.season) seasonBonus = 600;
    else if (found !== null) seasonBonus = -300;
    else seasonBonus = -50;
  } else if (parsed.season === null) {
    const found = titleSeason(title);
    if (found !== null && found > 1) seasonBonus = -20;
  }

  // Sub Indo diprioritaskan untuk penonton Indonesia
  const subIndoBonus = itemId.startsWith("aw_") ? 0 : 500;

  return baseScore + aliasBonus + subIndoBonus + seasonBonus - Math.abs(t.length - q.length) / 100;
}

/* ========================================================================== */
/*                                HOME SECTIONS                               */
/* ========================================================================== */


// Cache persisten lintas-colo (D1 stream_cache) untuk katalog/
// detail/jadwal publik: Cache API terbukti tidak menyimpan dan
// memori per-isolate membuat colo dingin mengulang scrape penuh.
// Stale disajikan seketika + refresh latar; kegagalan D1 ditelan.
async function d1Stale<T>(
  key: string,
  ttlMs: number,
  staleMs: number,
  loader: () => Promise<T>,
  shouldStore: (value: T) => boolean,
): Promise<T> {
  const d1 = await readD1Cache<T>(key).catch(() => null);
  const now = Date.now();
  if (d1 && d1.value != null) {
    if (d1.expiresAt > now) return cloneCacheValue(d1.value);
    if (now - d1.expiresAt < staleMs) {
      backgroundRefresh(
        loader()
          .then((value) => (shouldStore(value) ? writeD1Cache(key, value, ttlMs) : undefined))
          .catch(() => undefined),
      );
      return cloneCacheValue(d1.value);
    }
  }
  const value = await loader();
  if (shouldStore(value)) backgroundRefresh(writeD1Cache(key, value, ttlMs));
  return value;
}

const EMPTY_HOME: HomeSections = {
  slider: [],
  trending: [],
  today: [],
  hot: [],
  popular: [],
  new: [],
  waiting: [],
};

// Beranda tiap sumber disimpan sendiri, dipakai ulang oleh beranda, terbaru, dan populer
async function sourceHome(source: AnimeSource, day: string | null): Promise<HomeFeed> {
  const key = `srchome:${source.id}:${source.homeUsesDay ? (day ?? "") : ""}`;
  return cached(key, 15 * MIN, async () => (source.getHome ? source.getHome(day) : {}), {
    staleMs: 55 * MIN,
    persistent: true,
  });
}

// Daftar pertama yang terisi dipakai, jadi sumber tanpa bagian tertentu tetap ikut lewat daftar lain
function pool(feeds: HomeFeed[], ...keys: (keyof HomeFeed)[]): SourceItem[][] {
  return feeds.map((feed) => {
    for (const key of keys) {
      const list = feed[key];
      if (list && list.length > 0) return list;
    }
    return [];
  });
}

export async function getHome(
  dayFilter?: string | null,
  _provider = "otakudesu",
): Promise<HomeSections> {
  const day = dayFilter ? dayFilter.trim() : null;
  try {
    const home = await cached(`home:${day ?? "default"}`, 15 * MIN, async () => {
      const { results, attempted } = await fromSources<HomeFeed>(
        "home",
        (s) => (s.getHome ? sourceHome(s, day) : undefined),
        // Tenggat lebih longgar + cache persisten: subset sumber yang
        // masuk tidak lagi berotasi antar-muatan dingin.
        { softDeadlineMs: 1600, hardDeadlineMs: 3500, minResults: 3 },
      );
      requireResults(results, attempted, "beranda");
      const feeds = results.map((r) => r.value);

      const rawLatest = mergeItems(pool(feeds, "latest", "today")).map(toSummary);
      const rawPopular = mergeItems(pool(feeds, "popular", "hot", "latest")).map(toSummary);
      const rawHot = mergeItems(pool(feeds, "hot", "popular", "latest")).map(toSummary);
      const rawSlider = mergeItems(pool(feeds, "slider", "hot", "popular", "latest")).map(
        toSummary,
      );
      const rawToday = mergeItems(day ? pool(feeds, "today") : pool(feeds, "today", "latest")).map(
        toSummary,
      );

      const isCompleted = (item: AnimeSummary) =>
        item.status === "Completed" ||
        /tamat|complete|finish|selesai|ended/i.test(item.status ?? "");

      // 1. Sedang Tayang (Ongoing): STRICTLY ongoing! Filter out any completed series
      const ongoingItems = rawHot.filter((item) => !isCompleted(item));

      // 2. Tayang Hari Ini: STRICTLY ongoing broadcast series
      const todayItems = rawToday.filter((item) => !isCompleted(item));

      // 3. Episode Terbaru (Baru Rilis): fresh ongoing releases / latest episodes, never old completed series
      const freshNewItems = rawLatest.filter((item) => !isCompleted(item));

      // 4. Anime Tamat (Completed): STRICTLY completed anime
      const completedItems = rawPopular.filter(isCompleted);
      if (completedItems.length < 10) {
        const poolCompleted = [...rawHot, ...rawLatest, ...rawSlider].filter(isCompleted);
        const seen = new Set(completedItems.map((c) => c.id));
        for (const c of poolCompleted) {
          if (!seen.has(c.id)) {
            seen.add(c.id);
            completedItems.push(c);
          }
        }
      }

      // Judul yang sama tidak diulang antar-rak beranda, termasuk
      // hero: alokasi dilakukan urut urutan tampil (hero, trending,
      // tayang hari ini, episode terbaru, ongoing, tamat) dan tiap
      // rak berikutnya hanya mengambil judul unik berikutnya dari
      // pool-nya. Sebelumnya hero dikecualikan dan frontend memakai
      // array hot yang sama untuk Trending sekaligus Ongoing,
      // sehingga 7 hero berulang persis di Trending dan 10 Trending
      // berulang persis di Ongoing. Rak yang pool-nya habis tampil
      // lebih tipis daripada mengulang judul.
      const shownKeys = new Set<string>();
      const takeSection = (items: AnimeSummary[], count: number): AnimeSummary[] => {
        const picked: AnimeSummary[] = [];
        for (const item of items) {
          if (picked.length >= count) break;
          const key = normalizeTitle(item.title) || item.id;
          if (shownKeys.has(key)) continue;
          shownKeys.add(key);
          picked.push(item);
        }
        return picked;
      };

      const slider = takeSection(rawSlider, 7);
      const trending = takeSection(ongoingItems, 10);
      // Ongoing dialokasikan sebelum Tayang/Episode Terbaru: pool-nya
      // sama dengan Trending dan lebih kecil, sedangkan dua rak itu
      // punya pool besar sendiri — urutan tampil murni membuat
      // Ongoing kehabisan judul unik (tersisa 7).
      const hot = takeSection(ongoingItems, 10);
      const today = takeSection(todayItems, 12);
      const fresh = takeSection(freshNewItems, 12);
      const popular = takeSection(completedItems, 12);
      // waiting tidak dirender di beranda/gacha/filter: jangan dikirim
      // (payload + enrichment sia-sia, audit kecepatan 18 Des 2026).
      const waiting: AnimeSummary[] = [];

      const home: HomeSections = {
        slider,
        trending,
        today,
        hot,
        popular,
        new: fresh,
        waiting,
      };
      return home;
    }, { staleMs: 55 * MIN, persistent: true,
         shouldCache: ((v: HomeSections) => v.slider.length + v.trending.length + v.new.length >= 20) as never });
    // Genre dilengkapi di luar cache beranda: cache menyimpan kartu mentah,
    // tiap muatan memperkaya dari cache genre per judul (cepat saat hangat)
    // dan mendaftarkan judul ke indeks keanggotaan genre.
    // Rak Tayang Hari Ini kosong dari sumber home padahal jadwal
    // hari ini berisi: sambungkan dari jadwal (cache 6 jam, tenggat
    // 2 dtk agar beranda tidak menahan muatan dingin jadwal).
    let todayItems = home.today;
    if (todayItems.length < 12) {
      try {
        // Beranda tidak membangun jadwal di latar depan: baca
        // cache saja, bangun di latar bila belum ada.
        const peeked = await peekCached<ScheduleMap>("schedule7").catch(() => undefined);
        const schedule = peeked?.value ?? null;
        if (!schedule) backgroundRefresh(getSchedule().catch(() => null));
        if (schedule) {
          const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Jakarta" }).format(new Date());
          const idx = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(wd);
          const dayName = idx >= 0 ? SCHEDULE_DAYS[idx] : undefined;
          const shown = new Set([...home.slider, ...home.trending, ...home.hot].map((i) => normalizeTitle(i.title)));
          const sched = (dayName ? schedule[dayName] ?? [] : [])
            .filter((i) => !shown.has(normalizeTitle(i.title)) &&
              !todayItems.some((x) => normalizeTitle(x.title) === normalizeTitle(i.title)));
          todayItems = [...todayItems,
            ...sched.filter((i) => !i.id.startsWith("ext_")),
            ...sched.filter((i) => i.id.startsWith("ext_"))].slice(0, 12);
        }
      } catch { /* rak kosong jujur */ }
    }
    const sections = [home.slider, home.trending, todayItems, home.hot, home.popular, home.new, home.waiting];
    const enriched = await enrichSummaries(sections.flat(), 0);
    let offset = 0;
    const take = (count: number) => enriched.slice(offset, (offset += count));
    return {
      slider: take(home.slider.length),
      trending: take(home.trending.length),
      today: take(todayItems.length),
      hot: take(home.hot.length),
      popular: take(home.popular.length),
      new: take(home.new.length),
      waiting: take(home.waiting.length),
    };
  } catch (error) {
    console.error("Error in getHome:", error);
    return EMPTY_HOME;
  }
}

/* ========================================================================== */
/*                             LATEST AND COMPLETED                           */
/* ========================================================================== */

// Sumber tanpa daftar bertingkat hanya ikut di halaman pertama lewat berandanya
async function pageFromHome(source: AnimeSource, keys: (keyof HomeFeed)[]): Promise<SourcePage> {
  if (!source.getHome) return { items: [], hasNext: false };
  const feed = await sourceHome(source, null);
  for (const key of keys) {
    const list = feed[key];
    if (list && list.length > 0) return { items: list, hasNext: false };
  }
  return { items: [], hasNext: false };
}

// Katalog ongoing dibangun SEKALI dari semua jalur nyata lalu dipotong
// per halaman. Cara lama meminta "halaman N" ke tiap sumber: hanya 3
// sumber punya getLatest (Nimegami kosong by design, NontonAnimeID
// terblokir, AnimeIn lambat) sehingga halaman 2 kosong padahal
// hasNext ditebak hidup dari jumlah item halaman 1 (19 Des 2026).
const ONGOING_PER_PAGE = 30;
async function ongoingCatalogue(): Promise<AnimeSummary[]> {
  return cached("latestCatalogue2", 5 * MIN, async () => {
    const extraPages = Promise.all([
      getSource("animein").getLatest?.(2).catch(() => null),
      getSource("animein").getLatest?.(3).catch(() => null),
      getSource("nontonanimeid").getLatest?.(2).catch(() => null),
      getSource("nontonanimeid").getLatest?.(3).catch(() => null),
    ]);
    const { results, attempted } = await fromSources<SourcePage>(
      "latest",
      (s) => (s.getLatest ? s.getLatest(1) : pageFromHome(s, ["latest"])),
      { softDeadlineMs: 2500, hardDeadlineMs: 4000, minResults: 2 },
    );
    requireResults(results, attempted, "daftar terbaru");
    const extras = (await Promise.race([
      extraPages,
      new Promise<null[]>((resolve) => setTimeout(() => resolve([]), 1500)),
    ])).filter((pg): pg is SourcePage => Boolean(pg && pg.items && pg.items.length));
    const lists = [...results.map((r) => r.value.items), ...extras.map((pg) => pg.items)];
    // Judul tamat tidak boleh tampil sebagai ongoing.
    return mergeItems(lists).map(toSummary).filter((i) => i.status !== "Completed");
  }, { staleMs: 55 * MIN, persistent: true,
       shouldCache: (v: AnimeSummary[]) => v.length >= 10 });
}

export async function getLatest(page = 1, _provider = "otakudesu"): Promise<ListResult> {
  const safePage = Math.max(1, page);
  const catalogue = await ongoingCatalogue();
  const items = catalogue.slice((safePage - 1) * ONGOING_PER_PAGE, safePage * ONGOING_PER_PAGE);
  return {
    items: await enrichSummaries(items, 0),
    page: safePage,
    // hasNext dari sisa katalog nyata, bukan tebakan jumlah item.
    hasNext: safePage * ONGOING_PER_PAGE < catalogue.length,
    totalPages: Math.max(1, Math.ceil(catalogue.length / ONGOING_PER_PAGE)),
  };
}

export async function getPopular(page = 1, _provider = "otakudesu"): Promise<ListResult> {
  const safePage = Math.max(1, page);
  const result = await cached(`popular:${safePage}`, 10 * MIN, async () => {
    const { results, attempted } = await fromSources<SourcePage>(
      "popular",
      (s) =>
        s.getPopular
          ? s.getPopular(safePage)
          : safePage === 1
            ? pageFromHome(s, ["popular", "hot"])
            : undefined,
      { softDeadlineMs: 1600, hardDeadlineMs: 3500, minResults: 2 },
    );
    return mergePages(requireResults(results, attempted, "daftar populer"), safePage);
  }, { staleMs: 50 * MIN, persistent: true });
  return {
    ...result,
    hasNext: result.hasNext,
    items: await enrichSummaries(result.items, 0),
  };
}

const COMPLETED_PATTERN = /tamat|complete|finish|selesai/i;

// Sumber tidak punya daftar tamat sendiri, jadi daftar populer disaring lewat status
async function completedCatalogue(provider: string): Promise<AnimeSummary[]> {
  return d1Stale(
    "completedCatalogue2",
    15 * MIN,
    60 * MIN,
    () => completedCatalogueFresh(provider),
    (v) => v.length >= 10,
  );
}
async function completedCatalogueFresh(provider: string): Promise<AnimeSummary[]> {
  return cached("completedCatalogue2", 15 * MIN, async () => {
    const pages = await Promise.race([
      Promise.all([1, 2, 3].map((n) => getPopular(n, provider).catch(() => null))),
      new Promise<null[]>((r) => setTimeout(() => r([null, null, null]), 1800)),
    ]);
    const seen = new Set<string>();
    const done: AnimeSummary[] = [];
    for (const pg of pages) {
      for (const item of pg?.items ?? []) {
        if (!COMPLETED_PATTERN.test(item.status ?? "")) continue;
        const key = normalizeTitle(item.title) || item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        done.push({ ...item, status: "Completed" });
      }
    }
    return done;
  }, {
    staleMs: 60 * MIN,
    persistent: true,
    shouldCache: ((v: AnimeSummary[]) => v.length >= 10) as never,
  });
}

export async function getCompleted(page = 1, provider = "otakudesu"): Promise<ListResult> {
  const safePage = Math.max(1, page);
  const done = await completedCatalogue(provider);
  const perPage = 24;
  const items = done.slice((safePage - 1) * perPage, safePage * perPage);
  return { items, page: safePage, hasNext: safePage * perPage < done.length, totalPages: Math.max(1, Math.ceil(done.length / perPage)) };
}

/* ========================================================================== */
/*                                   SEARCH                                   */
/* ========================================================================== */

export async function search(
  keyword: string,
  page = 1,
  _provider = "otakudesu",
): Promise<ListResult> {
  const term = keyword.trim();
  if (!term) return { items: [], page: 1, hasNext: false };
  const safePage = Math.max(1, page);

  // 1. Direct URL / ID check (e.g. https://aniwatch.cx/episode/yuruyuri-nachuyachumi-1-c5d95)
  const parsedDirect = parseId(term);
  if (parsedDirect && safePage === 1) {
    try {
      if (parsedDirect.kind === "episode") {
        const stream = await getSource(parsedDirect.source).getStream(parsedDirect.slug);
        if (stream) {
          const item: AnimeSummary = {
            id: stream.animeId || toEpisodeId(parsedDirect.source, parsedDirect.slug),
            title: stream.title,
            poster: null,
            type: "Episode",
            status: "Ongoing",
          };
          // Try fetching parent anime detail for rich poster
          if (stream.animeId) {
            try {
              const cleanOwner = stream.animeId.replace(/^[a-z]+_/, "");
              const parentDetail = await getSource(parsedDirect.source).getDetail(cleanOwner);
              if (parentDetail) {
                return {
                  items: await enrichSummaries([toSummary(parentDetail)], 1200),
                  page: 1,
                  hasNext: false,
                };
              }
            } catch {
              // ignore detail lookup error
            }
          }
          return { items: [item], page: 1, hasNext: false };
        }
      } else if (parsedDirect.kind === "anime") {
        const detail = await getSource(parsedDirect.source).getDetail(parsedDirect.slug);
        if (detail) {
          return {
            items: await enrichSummaries([toSummary(detail)], 1200),
            page: 1,
            hasNext: false,
          };
        }
      }
    } catch {
      // ignore URL resolution error
    }
  }

  // 2. Clean query if a URL or slug was pasted (e.g. sekai-saikyou-no-majo-hajimemashita-2-episode-1-msaexfb)
  const slugInfo = extractTitleAndEpisodeFromSlug(term);
  const cleanTerm =
    slugInfo.cleanTitle ||
    term
      .replace(/^https?:\/\/[^/]+\/(?:episode|anime|watch)\//i, "")
      .replace(/-[a-z0-9]{4,10}$/i, "")
      .replace(/-(?:episode|eps?)-?\d+/i, "")
      .replace(/-\d+$/, "")
      .replace(/[-_]+/g, " ")
      .trim() ||
    term;

  // Kata pengganggu ("sub indo", "sub eng", "nonton") dan nomor season dibuang sebelum dikirim ke situs sumber
  const parsed = parseSearchQuery(cleanTerm);
  if (!parsed.base) return { items: [], page: 1, hasNext: false };
  const primaryTerm = parsed.base;

  const searchResult = await cached(`search5:${cleanTerm.toLowerCase()}:${safePage}`, 5 * MIN, async () => {
    // Alias AniList (bisa 2 dtk) TIDAK lagi memblokir pencarian utama:
    // ketiganya jalan bersamaan, hasil utama cukup ditunggu tenggat lunak.
    const aliasPromise = resolveAnimeAliases(primaryTerm).catch(() => null);
    const variantsPromise = getSearchQueryTerms(cleanTerm).catch(() => [] as string[]);
    const { results, attempted } = await fromSources<SourcePage>(
      "search",
      (s) => s.search(primaryTerm, safePage),
      {
        // Dropdown pencarian harus menampilkan hasil parsial: tenggat
        // 1,4 dtk dan satu sumber yang menjawab sudah cukup. Syarat lama
        // (3 sumber / 10 item) membuat dropdown spinner kosong sampai
        // sumber paling lambat selesai (hingga 14 dtk).
        softDeadlineMs: 1200,
        hardDeadlineMs: 1700,
        // Sumber cepat yang KOSONG tidak boleh memuaskan tenggat:
        // pencarian "Hell Mode" berhenti di hasil kosong sumber
        // tercepat lalu ter-cache, padahal NontonAnime punya judulnya.
        minResults: 99,
        isEnough: (pages) =>
          pages.reduce((n, pg) => n + (pg.items?.length ?? 0), 0) >= 1,
      },
    );
    requireResults(results, attempted, "pencarian");
    const merged = mergePages(results, safePage);
    if (merged.items.length === 0 && safePage === 1) {
      const twoWords = primaryTerm.split(/\s+/).slice(0, 2).join(" ");
      for (const term of [...new Set([primaryTerm, twoWords])]) {
        const nn = await withTimeout(getSource("nontonanime").search(term, 1), 1200, "search.nnFallback").catch(() => null);
        if (nn?.items.length) {
          merged.items.push(...nn.items.map(toSummary));
          break;
        }
      }
    }
    const [aliasData, variants] = await Promise.all([
      Promise.race([
        aliasPromise,
        new Promise<null>((r) => setTimeout(() => r(null), 300)),
      ]),
      Promise.race([
        variantsPromise,
        new Promise<string[]>((r) => setTimeout(() => r([]), 300)),
      ]),
    ]);

    if (safePage === 1) {
      const allCandidateVariants = [
        ...variants,
        aliasData?.english,
        aliasData?.romaji,
        ...(aliasData?.synonyms || []),
      ].filter((v): v is string => Boolean(v && v.trim().length >= 3));
      const extra = Array.from(new Set(allCandidateVariants))
        .filter((v) => normalizeTitle(v) !== normalizeTitle(primaryTerm))
        .slice(0, 4);
      const batchQueries = [primaryTerm];
      if (aliasData?.romaji) batchQueries.push(aliasData.romaji.replace(/[△▲★☆]/g, " ").trim());
      if (parsed.season && parsed.season > 1)
        batchQueries.push(`${primaryTerm} season ${parsed.season}`);

      // Varian nama + batch Kusonime jalan PARALEL di bawah satu tenggat
      // 1,4 dtk: yang belum selesai ditinggal (hasilnya masuk cache
      // per-sumber untuk pencarian berikutnya), hasil utama tampil dulu.
      const extrasWork = (async () => {
        const [variantOutcomes, batchOutcomes] = await Promise.all([
          Promise.allSettled(
            extra.map((v) =>
              fromSources<SourcePage>("search", (src) => src.search(v, 1), {
                softDeadlineMs: 700,
                minResults: 1,
              }),
            ),
          ),
          Promise.allSettled(
            [...new Set(batchQueries.filter(Boolean))].map((bQuery) =>
              withTimeout(searchBatch(bQuery), 2500, "kusonime.searchBatch"),
            ),
          ),
        ]);
        return { variantOutcomes, batchOutcomes };
      })();
      const extras = await Promise.race([
        extrasWork,
        new Promise<null>((r) => setTimeout(() => r(null), 400)),
      ]);
      if (extras) {
        const seen = new Set(merged.items.map((i) => normalizeTitle(i.title) || i.id));
        for (const outcome of extras.variantOutcomes) {
          if (outcome.status !== "fulfilled" || outcome.value.results.length === 0) continue;
          for (const item of mergePages(outcome.value.results, 1).items) {
            const key = normalizeTitle(item.title) || item.id;
            if (!seen.has(key)) {
              seen.add(key);
              merged.items.push(item);
            }
          }
        }
        for (const outcome of extras.batchOutcomes) {
          if (outcome.status !== "fulfilled" || !outcome.value?.length) continue;
          const existingKeys = new Set(merged.items.map((i) => normalizeTitle(i.title)));
          for (const hit of outcome.value.slice(0, 5)) {
            const hitKey = normalizeTitle(hit.title);
            if (!existingKeys.has(hitKey)) {
              existingKeys.add(hitKey);
              merged.items.push({
                id: `ks_${hit.slug}`,
                title: hit.title,
                poster: hit.poster,
                cover: hit.poster,
                score: null,
                status: "Completed",
                type: "Batch",
                genres: [],
                synopsis: null,
                year: null,
                views: null,
                day: null,
                releaseDay: null,
                latestReleaseDate: "Batch Lengkap",
                episodeCount: null,
              });
            }
          }
        }
      }
    }

    for (const item of merged.items) {
      // Alias hanya untuk judul yang memang cocok; dulu semua hasil
      // pencarian diberi englishTitle yang sama (judul Inggris tertukar).
      const key = normalizeTitle(item.title);
      const matches = [primaryTerm, aliasData?.english, aliasData?.romaji].some(
        (v) => v && normalizeTitle(v) === key,
      );
      if (!matches) continue;
      if (!item.englishTitle && aliasData?.english) item.englishTitle = aliasData.english;
      if (!item.romajiTitle && aliasData?.romaji) item.romajiTitle = aliasData.romaji;
    }

    merged.items.sort(
      (a, b) =>
        relevance(b.title, b.id, parsed, aliasData) - relevance(a.title, a.id, parsed, aliasData),
    );
    // hasNext sumber tidak membuktikan halaman 2 berisi (naruto p2 kosong):
    // hanya halaman penuh yang boleh menjanjikan berikutnya.
    merged.hasNext = merged.items.length >= 25;
    return merged;
  }, { staleMs: 30 * MIN, persistent: true,
       shouldCache: (v: ListResult) => v.items.length >= 3 });
  return { ...searchResult, items: await enrichSummaries(searchResult.items, 0) };
}

/* ========================================================================== */
/*                                   GENRES                                   */
/* ========================================================================== */

export async function getGenres(_provider = "otakudesu"): Promise<GenreItem[]> {
  // Hanya genre kanonis yang terbukti berisi; tidak lagi menggabungkan
  // semua label tema sumber + daftar standar paksa. count = anggota
  // katalog yang sudah dikenal (seed); halaman genre masih menambah
  // judul dari sumber, jadi angka ini batas bawah yang jujur.
  return Object.entries(GENRE_REGISTRY)
    .map(([id, name]) => ({
      id,
      name,
      image: null,
      count: seedMembersBySlug.get(id)?.length ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getByGenre(
  genreId: string,
  page = 1,
  sort = "views",
  provider = "otakudesu",
): Promise<ListResult> {
  const slug = canonicalGenreId(genreId);
  if (!slug) return { items: [], page: Math.max(1, page), hasNext: false };
  return d1Stale(
    `genre12:${slug}:${Math.max(1, page)}`,
    10 * MIN,
    45 * MIN,
    () => getByGenreFresh(genreId, page, sort, provider),
    (v) => v.items.length > 0,
  );
}
async function getByGenreFresh(
  genreId: string,
  page = 1,
  _sort = "views",
  _provider = "otakudesu",
): Promise<ListResult> {
  const safePage = Math.max(1, page);
  const slug = canonicalGenreId(genreId);
  if (!slug) return { items: [], page: safePage, hasNext: false };
  const genreName = GENRE_REGISTRY[slug]!;
  const PAGE_SIZE = 60;

  // Halaman genre = SEMUA anggota katalog ber-genre ini (seed judul
  // dikenal + indeks keanggotaan persisten) dipaginasi 60/halaman,
  // dilanjutkan hasil genre sumber (Samehadaku + Aniwatch) tanpa
  // mengulang anggota katalog. Tanpa fallback pencarian judul:
  // kosong jujur lebih baik daripada isi palsu.
  //
  // Audit 18 Des 2026 menemukan duplikat antar-halaman fase sumber
  // (Action 90 duplikat dari 625 item) dan halaman kosong di ujung
  // (Comedy halaman 24): indeks keanggotaan tumbuh setiap halaman
  // sumber dibuka (registerGenreMembers), menggeser pemetaan
  // halaman->halaman sumber, dan hasNext sumber tidak menjamin
  // halaman berikutnya berisi sesudah dedupe. Perbaikannya:
  // anggota seed (stabil) selalu di depan, anggota indeks tambahan
  // di belakangnya; halaman sumber di-cache persisten dan didedupe
  // kumulatif terhadap katalog + semua halaman sumber sebelumnya;
  // halaman kosong dilompati; hasNext hanya true bila halaman
  // berikutnya terbukti punya judul baru.
  return cached(`genre12:${slug}:${safePage}`, 10 * MIN, async () => {
    const sortMembers = (items: AnimeSummary[]) =>
      [...items].sort((a, b) => {
        const aAw = a.id.startsWith("aw_") ? 1 : 0;
        const bAw = b.id.startsWith("aw_") ? 1 : 0;
        return aAw - bAw || a.title.localeCompare(b.title);
      });
    const seedMap = new Map<string, AnimeSummary>();
    for (const item of seedMembersBySlug.get(slug) ?? []) {
      seedMap.set(normalizeTitle(item.title) || item.id, item);
    }
    // Fase katalog HANYA dari seed: jumlah anggota indeks persisten
    // berbeda antar-colo dan tumbuh tiap halaman sumber dibuka,
    // sehingga pemetaan halaman pengguna -> halaman sumber bergeser
    // dan judul yang sama tampil di dua halaman (terbukti audit:
    // Action halaman 7/8 identik, isi halaman berubah antar-muatan).
    // Seed stabil di semua colo; judul di luar seed tetap masuk lewat
    // fase sumber di bawah dan dedupe kumulatif mencegah pengulangan.
    const catalogMembers = sortMembers([...seedMap.values()]);
    const catalogPages = Math.ceil(catalogMembers.length / PAGE_SIZE);
    const sourcePage = safePage > catalogPages ? safePage - catalogPages : 1;

    // Hanya sumber genre yang terbukti terjangkau dari Worker:
    // Gomunime/NontonAnimeID membalas 403 dan Stucknime 503, tapi tetap
    // menghabiskan CPU parsing halaman error sampai invocation kena
    // batas resource (1102). Judul katalog mereka tetap masuk genre
    // lewat seed + indeks keanggotaan.
    if (safePage <= catalogPages) {
      // Fase katalog murni dari seed+indeks: tanpa scrape sumber,
      // halaman genre cepat dan tidak kena batas resource Worker.
      // Halaman katalog terakhir tetap cek sumber supaya hasNext
      // jujur: halaman berikutnya hanya ada bila sumber punya judul
      // yang belum tampil (Hentai/Avant Garde tidak punya halaman 2,
      // dan genre besar tidak berakhir di halaman kosong).
      return {
        items: catalogMembers.slice(
          (safePage - 1) * PAGE_SIZE,
          safePage * PAGE_SIZE,
        ),
        page: safePage,
        hasNext: safePage < catalogPages || catalogMembers.length >= PAGE_SIZE,
        totalPages: catalogPages + (catalogMembers.length >= PAGE_SIZE ? 1 : 0),
        pagination: null,
      };
    }
    const genreSources = new Set(["samehadaku", "aniwatch"]);
    const fetchSourcePage = (sp: number) =>
      cached(
        `genre-src10:${slug}:${sp}`,
        30 * MIN,
        async () => {
          const { results } = await fromSources<SourcePage>(
            "genre",
            (src) =>
              genreSources.has(src.id) ? src.getByGenre?.(slug, sp) : undefined,
            { softDeadlineMs: 1400, hardDeadlineMs: 2200, minResults: 2 },
          );
          return mergePages(results, sp);
        },
        {
          staleMs: 60 * MIN,
          persistent: true,
          shouldCache: (v: ListResult) => v.items.length > 0,
        },
      );
    const keyOf = (item: AnimeSummary) =>
      normalizeTitle(item.title) || item.id;
    // Kunci inti sebelum kolon + season: varian bahasa/subjudul judul
    // sama (JP vs EN) tidak tampil dua kali di ekor genre.
    const coreKeyOf = (item: AnimeSummary) => {
      const core = stripSeasonWords(normalizeLoose(item.title.split(":")[0] ?? item.title));
      const season = titleSeason(item.title) ?? 1;
      return core.split(" ").length >= 2 ? `core:${core}:${season}` : keyOf(item);
    };
    const memberKeys = new Set(catalogMembers.flatMap((i) => [keyOf(i), coreKeyOf(i)]));
    const uniqueFrom = (items: AnimeSummary[], seen: Set<string>) => {
      const out: AnimeSummary[] = [];
      for (const item of items) {
        if (seen.has(keyOf(item)) || seen.has(coreKeyOf(item))) continue;
        seen.add(keyOf(item));
        seen.add(coreKeyOf(item));
        out.push(item);
      }
      return out;
    };
    // Fase sumber sebagai aliran chunk deterministik: halaman sumber
    // yang kosong sesudah dedupe terhadap katalog (mis. halaman 1
    // Samehadaku/Aniwatch yang semua judulnya sudah ada di seed)
    // TIDAK dihitung sebagai halaman pengguna. Cara lama melompati
    // halaman kosong itu di halaman pengguna pertama lalu memetakan
    // halaman pengguna berikutnya ke halaman sumber yang sama,
    // sehingga isinya identik (Action halaman 7 = 8, terbukti audit).
    // Di sini chunk dibangun berurutan dari halaman sumber 1 dengan
    // dedupe kumulatif; halaman pengguna ke-N selalu chunk ke-N yang
    // berisi, dan hasNext hanya true bila chunk berikutnya ada.
    // Halaman sumber ter-cache persisten 30 menit.
    // Sekuensial, bukan paralel semua: halaman dalam yang dingin
    // tidak boleh membakar batas 50 subrequest Worker. Berhenti
    // begitu chunk berikutnya terbukti ada.
    const maxSourcePage = Math.min(sourcePage * 4 + 12, 60);
    const seenKeys = new Set(memberKeys);
    const chunks: AnimeSummary[][] = [];
    // Chunk fase sumber diisi sampai 60 seperti fase katalog:
    // halaman tidak menyusut 60 -> 12 -> 1 di ekor genre.
    let buffer: AnimeSummary[] = [];
    const genreStartedAt = Date.now();
    for (let sp = 1; sp <= maxSourcePage && chunks.length <= sourcePage; sp++) {
      // Deadline total halaman dalam: chunk yang sudah ada
      // disajikan, halaman sumber berikutnya menghangat di cache
      // untuk muatan berikutnya.
      if (Date.now() - genreStartedAt > 2600 && (chunks.length >= sourcePage || buffer.length > 0)) {
        backgroundRefresh(fetchSourcePage(sp).catch(() => null));
        break;
      }
      const merged = await fetchSourcePage(sp).catch(() => null);
      if (!merged) continue;
      const items = uniqueFrom(merged.items, seenKeys);
      buffer.push(...items);
      while (buffer.length >= PAGE_SIZE && chunks.length <= sourcePage) {
        chunks.push(buffer.slice(0, PAGE_SIZE));
        buffer = buffer.slice(PAGE_SIZE);
      }
      if (!merged.hasNext && items.length === 0) break;
    }
    if (buffer.length > 0 && chunks.length <= sourcePage) chunks.push(buffer);
    let sourceItems = chunks[sourcePage - 1] ?? [];
    const hasNext = chunks.length > sourcePage;
    sourceItems = sourceItems.map((item) => ({
      ...item,
      genres: [
        ...new Set([...(item.genres ?? []), ...knownGenresFor(item), genreName]),
      ],
    }));
    registerGenreMembers(sourceItems);
    // Judul sumber yang belum dikenal dilengkapi genre lengkapnya di
    // latar supaya ikut terdaftar di genre-genre lainnya juga.
    if (sourceItems.some((item) => !knownGenresFor(item).length)) {
      backgroundRefresh(enrichSummaries(sourceItems, 0).catch(() => []));
    }

    if (safePage <= catalogPages) {
      return {
        items: catalogMembers.slice(
          (safePage - 1) * PAGE_SIZE,
          safePage * PAGE_SIZE,
        ),
        page: safePage,
        hasNext: sourceItems.length > 0,
        totalPages: catalogPages + (sourceItems.length > 0 ? 1 : 0),
        pagination: null,
      };
    }
    return {
      items: sourceItems,
      page: safePage,
      hasNext,
      totalPages: safePage + (hasNext ? 1 : 0),
      pagination: null,
    };
  }, {
    staleMs: 45 * MIN,
    persistent: true,
    shouldCache: (v: ListResult) => v.items.length > 0,
  });
}

/* ========================================================================== */
/*                                  SCHEDULE                                  */
/* ========================================================================== */

let scheduleSeedMapsCache: { seedByKey: Map<string, AnimeSummary>; seedByCore: Map<string, AnimeSummary> } | null = null;
function scheduleSeedMaps() {
  if (scheduleSeedMapsCache) return scheduleSeedMapsCache;
  const seedByKey = new Map<string, AnimeSummary>();
  const seedByCore = new Map<string, AnimeSummary>();
  for (const list of seedMembersBySlug.values()) {
    for (const item of list) {
      seedByKey.set(normalizeTitle(item.title), item);
      const core = stripSeasonWords(normalizeLoose(item.title.split(":")[0] ?? item.title));
      if (core && !seedByCore.has(core)) seedByCore.set(core, item);
    }
  }
  scheduleSeedMapsCache = { seedByKey, seedByCore };
  return scheduleSeedMapsCache;
}

export async function getSchedule(provider = "otakudesu"): Promise<ScheduleMap> {
  return d1Stale(
    "schedule7-d1",
    15 * MIN,
    12 * 60 * MIN,
    () => getScheduleFresh(provider),
    (v) => SCHEDULE_DAYS.reduce((n, d) => n + (v[d]?.length ?? 0), 0) >= 10,
  );
}
async function getScheduleFresh(_provider = "otakudesu"): Promise<ScheduleMap> {
  // Diagnosis 19 Des 2026 (jadwal kosong total): versi sebelumnya
  // menumpuk semua jalur sekaligus — jadwal sumber (AnimeIn 7 +
  // NontonAnimeID 1), Jikan 7 paralel (kena rate-limit), air_date NN
  // 24 judul, extras per-judul 36 judul x 2 AJAX, Kitsu 4 halaman —
  // jauh melewati batas 50 subrequest Worker, jadi jalur yang
  // belakangan selalu gagal dan pemetaan ke seed membuang sisanya.
  // AniList 403 dari VM dan Worker, Jikan timeout dari VM, Kitsu
  // nextRelease jarang (3/20 judul current teratas), halaman jadwal
  // Samehadaku/Gomunime/Stucknime/Nimegami 404/403/503/mati.
  // Versi ini ramping (<= ~30 subrequest) dan judul eksternal yang
  // tidak ada di seed tetap tampil sebagai kartu ext_ yang menaut ke
  // pencarian, bukan dibuang.
  let scheduleFinished = false;
  const schedule = await cached("schedule7", 6 * 60 * MIN, async () => {
    const map: ScheduleMap = {};
    for (const day of SCHEDULE_DAYS) map[day] = [];
    const seen = new Set<string>();
    const fmtDate = (at: number) =>
      new Intl.DateTimeFormat("id-ID", {
        weekday: "long", day: "numeric", month: "long", year: "numeric",
        hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
      }).format(new Date(at)) + " WIB";
    const dayOf = (at: number) => {
      const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Jakarta" }).format(new Date(at));
      const idx = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(wd);
      return idx >= 0 ? SCHEDULE_DAYS[idx] : undefined;
    };
    const addItem = (day: string, item: AnimeSummary, at?: number, episode?: number | null) => {
      const key = normalizeTitle(item.title) || item.id;
      if (seen.has(key)) return;
      seen.add(key);
      map[day] = [...(map[day] ?? []), {
        ...item, releaseDay: day, day, status: "Ongoing",
        latestReleaseDate: at
          ? `${episode ? `Episode ${episode} · ` : ""}${fmtDate(at)}`
          : item.latestReleaseDate ?? null,
      }];
    };
    const { seedByKey, seedByCore } = scheduleSeedMaps();
    const matchSeed = (titles: (string | null | undefined)[]) => {
      for (const t of titles) {
        if (!t) continue;
        const hit = seedByKey.get(normalizeTitle(t));
        if (hit) return hit;
      }
      for (const t of titles) {
        if (!t) continue;
        const core = stripSeasonWords(normalizeLoose(t.split(":")[0] ?? t));
        const hit = seedByCore.get(core);
        if (hit) return hit;
      }
      return undefined;
    };
    const extItem = (title: string, poster?: string | null): AnimeSummary => ({
      id: `ext_${slugify(title)}`, title, poster: poster ?? null, cover: poster ?? null,
      score: null, status: "Ongoing", type: "TV", genres: [], synopsis: null,
      year: null, views: null, day: null, releaseDay: null,
      latestReleaseDate: null, episodeCount: null,
    });
    const now = Date.now();
    const wibToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(now));
    // Jendela jadwal: 7 hari bergulir mulai hari ini WIB. Entri di
    // luar jendela (mis. nextRelease Sabtu depan saat kolom Sabtu
    // berisi Sabtu ini — Detective Conan 26 Des di kolom 19 Des)
    // tidak boleh masuk kolom yang sama.
    const windowStart = Date.parse(`${wibToday}T00:00:00+07:00`);
    const windowEnd = windowStart + 7 * 86400000;
    const inWindow = (at: number) => at >= windowStart && at < windowEnd;

    // Semua jalur jalan paralel, masing-masing boleh gagal sendiri.
    const sourceWork = (async () => {
      const { results } = await fromSources("schedule", (src) => src.getSchedule?.(), { softDeadlineMs: 2000, hardDeadlineMs: 3000, minResults: 1 });
      for (const day of SCHEDULE_DAYS) {
        const lists = results.map((r) => {
          const entry = Object.entries(r.value).find(([key]) => titleCaseDay(key) === day);
          return entry ? entry[1] : [];
        });
        for (const item of mergeItems(lists)) addItem(day, { ...toSummary(item), latestReleaseDate: null });
      }
    })().catch(() => undefined);

    // Extras /ajax/schedules per tanggal (7 tanggal mulai hari ini WIB).
    const extrasWork = (async () => {
      const dates = Array.from({ length: 7 }, (_, i) =>
        new Date(Date.parse(`${wibToday}T00:00:00+07:00`) + i * 86400000)
          .toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }));
      const settled = await Promise.allSettled(dates.map((d) => getExtrasSchedule(d)));
      settled.forEach((res, i) => {
        if (res.status !== "fulfilled") return;
        for (const entry of res.value) {
          const at = Date.parse(`${dates[i]}T${entry.time ?? "00:00"}:00+07:00`);
          if (!inWindow(at)) continue;
          const day = dayOf(at);
          if (!day) continue;
          const member = matchSeed([entry.title]) ?? extItem(entry.title);
          addItem(day, member, at, entry.episode);
        }
      });
    })().catch(() => undefined);

    // Kitsu current lebih luas: nextRelease nyata per judul.
    const kitsuWork = (async () => {
      const pages = await Promise.allSettled(
        Array.from({ length: 8 }, (_, page) =>
          fetch(
            `https://kitsu.io/api/edge/anime?filter[status]=current&sort=-userCount&page[limit]=20&page[offset]=${page * 20}&fields[anime]=canonicalTitle,titles,nextRelease,posterImage,subtype`,
            { headers: { Accept: "application/vnd.api+json" }, signal: AbortSignal.timeout(4000) },
          ).then(async (res) => (res.ok ? res.json() : null))),
      );
      for (const page of pages) {
        if (page.status !== "fulfilled" || !page.value) continue;
        const json = page.value as { data?: Array<{ attributes?: Record<string, unknown> }> };
        for (const entry of json.data ?? []) {
          const a = entry.attributes ?? {};
          const next = typeof a["nextRelease"] === "string" ? Date.parse(a["nextRelease"] as string) : NaN;
          if (!Number.isFinite(next) || !inWindow(next)) continue;
          const titles = (a["titles"] ?? {}) as Record<string, string>;
          const names = [a["canonicalTitle"] as string, titles["en_jp"], titles["en"], titles["ja_jp"]];
          const poster = ((a["posterImage"] ?? {}) as Record<string, string>)["medium"] ?? null;
          const member = matchSeed(names) ?? extItem(names.find(Boolean) ?? "", poster);
          if (!member.title) continue;
          const day = dayOf(next);
          if (day) addItem(day, member, next);
        }
      }
    })().catch(() => undefined);

    // Jikan/MAL per hari siaran: berurutan dengan jeda (rate-limit
    // 3/dtk; 7 paralel sebelumnya kena 429). Jam broadcast MAL adalah
    // JST, dikonversi ke WIB (hari bisa bergeser, itu benar).
    const jikanWork = (async () => {
      const jikanDays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
      // Paralel berjenjang 350ms (rate-limit Jikan 3/dtk): versi
      // berurutan menunggu respons tiap hari adalah penyebab utama
      // muatan dingin jadwal ~18 detik.
      const jstTodayIdx = (new Date(new Date(now).toLocaleString("en-US", { timeZone: "Asia/Tokyo" })).getDay() + 6) % 7;
      const orderedJikan = jikanDays.map((d, i) => ({ d, i })).sort((a, b) => ((a.i - jstTodayIdx + 7) % 7) - ((b.i - jstTodayIdx + 7) % 7));
      await Promise.allSettled(orderedJikan.map(async ({ d: jikanDay, i }, order) => {
        if (order > 0) await new Promise((r) => setTimeout(r, order * 350));
        const res = await fetch(`https://api.jikan.moe/v4/schedules?filter=${jikanDay}&limit=25`, {
          headers: { Accept: "application/json", "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) return;
        const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
        for (const entry of json.data ?? []) {
          const titles = [entry["title"], entry["title_english"],
            ...(((entry["title_synonyms"] as string[] | undefined) ?? []))] as (string | null)[];
          const broadcast = (entry["broadcast"] ?? {}) as Record<string, unknown>;
          const time = typeof broadcast["time"] === "string" ? broadcast["time"] : "00:00";
          const images = (entry["images"] ?? {}) as Record<string, Record<string, string>>;
          const poster = images["jpg"]?.["image_url"] ?? null;
          const member = matchSeed(titles) ?? extItem(titles.find(Boolean) ?? "", poster);
          if (!member.title) continue;
          // Kejadian siaran mingguan yang jatuh di jendela 7 hari ini:
          // hitung tanggal hari siaran (JST) lalu geser +-7 hari sampai
          // masuk jendela WIB (konversi JST->WIB bisa menggeser hari).
          const nowJst = new Date(new Date(now).toLocaleString("en-US", { timeZone: "Asia/Tokyo" }));
          const todayIdx = (nowJst.getDay() + 6) % 7;
          const offset = (i - todayIdx + 7) % 7;
          const date = new Date(nowJst); date.setDate(date.getDate() + offset);
          const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
          let at = Date.parse(`${iso}T${time}:00+09:00`);
          while (at < windowStart) at += 7 * 86400000;
          while (at >= windowEnd) at -= 7 * 86400000;
          if (!inWindow(at)) continue;
          const day = dayOf(at);
          if (day) addItem(day, member, at);
        }
      }));
    })().catch(() => undefined);

    // Tenggat total pembangunan jadwal 2,2 dtk: jalur paling lambat
    // (Jikan menggantung: jeda berjenjang 2,1 dtk + timeout 6 dtk)
    // dulu menahan halaman ~9 dtk di colo dingin. Hasil parsial
    // disajikan, jalur yang belum selesai tetap jalan di latar dan
    // menimpa cache dengan hasil lengkap — parsial tidak membeku.
    const allWork = Promise.allSettled([sourceWork, extrasWork, kitsuWork, jikanWork]);
    const finished = await Promise.race([
      allWork.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 2200)),
    ]);
    scheduleFinished = finished;
    const sortedMap = (): ScheduleMap => {
      const out: ScheduleMap = {};
      for (const day of SCHEDULE_DAYS) {
        out[day] = [...(map[day] ?? [])].sort((a, b) => a.title.localeCompare(b.title));
      }
      return out;
    };
    if (!finished) {
      backgroundRefresh(
        allWork.then(() => {
          const full = sortedMap();
          if (SCHEDULE_DAYS.some((d) => (full[d]?.length ?? 0) > 0)) {
            putCachedValue("schedule7", full, 6 * 60 * MIN, 12 * 60 * MIN);
          }
        }),
      );
    }
    return sortedMap();
  }, { staleMs: 12 * 60 * MIN, persistent: true,
       shouldCache: (v: ScheduleMap) =>
         scheduleFinished && SCHEDULE_DAYS.some((d) => (v[d]?.length ?? 0) > 0) });
  const days = Object.keys(schedule);
  const enriched = await enrichSummaries(days.flatMap((d) => schedule[d] ?? []), 0);
  let offset = 0;
  const out: ScheduleMap = {};
  for (const day of days) {
    const count = schedule[day]?.length ?? 0;
    out[day] = enriched.slice(offset, (offset += count)).map((item, i) => ({
      ...item,
      latestReleaseDate: schedule[day]?.[i]?.latestReleaseDate ?? item.latestReleaseDate ?? null,
    }));
  }
  return out;
}

/* ========================================================================== */
/*                                  DIRECTORY                                 */
/* ========================================================================== */

// Daftar abjad hanya ada di sumber lama, sumber baru tidak menyediakannya
export async function getDirectory(_provider = "otakudesu"): Promise<DirectoryGroup[]> {
  return [];
}

/* ========================================================================== */
/*                                ANIME DETAIL                                */
/* ========================================================================== */

// ID lama dari sumber sebelumnya tidak punya awalan, jadi dicari ulang lewat judul dari slug
async function resolveLegacyAnimeId(id: string): Promise<string | null> {
  const { cleanTitle } = extractTitleAndEpisodeFromSlug(id);
  const title =
    cleanTitle ||
    id
      .replace(/-sub-indo.*$/i, "")
      .replace(/-subtitle-indonesia.*$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
  if (!title) return null;
  const found = await search(title, 1);
  const wanted = normalizeTitle(title);
  const exact = found.items.find((item) => normalizeTitle(item.title) === wanted);
  return exact?.id ?? null;
}


// Detail sumber kadang tidak membawa genre. Lengkapi dari AniList (data
// nyata, judul harus cocok) dengan batas waktu ketat; gagal = tetap kosong
// jujur, tidak mengarang.
async function fetchAniListGenres(title: string): Promise<string[]> {
  try {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        query: `query ($search: String) { Media(search: $search, type: ANIME) { title { romaji english } synonyms genres } }`,
        variables: { search: title },
      }),
      signal: AbortSignal.timeout(1800),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: { Media?: { title?: { romaji?: string; english?: string }; synonyms?: string[]; genres?: string[] } };
    };
    const media = json.data?.Media;
    if (!media?.genres?.length) return [];
    const wanted = normalizeTitle(title);
    const names = [media.title?.romaji, media.title?.english, ...(media.synonyms ?? [])]
      .filter(Boolean) as string[];
    const match = names.some((n) => {
      const cand = normalizeTitle(n);
      return cand === wanted || cand.includes(wanted) || wanted.includes(cand);
    });
    if (!match) return [];
    return normalizeGenres(media.genres);
  } catch {
    return [];
  }
}

export async function getDetail(id: string, provider = "otakudesu"): Promise<AnimeDetail> {
  return d1Stale(
    `detail21:${id}`,
    60 * MIN,
    6 * 60 * MIN,
    () => getDetailFresh(id, provider),
    (v) => Boolean(v.title) && (v.episodes?.length ?? 0) > 0 && !/\.\.\.$|…$/.test((v.synopsis ?? "").trim()),
  );
}
async function getDetailFresh(id: string, _provider = "otakudesu"): Promise<AnimeDetail> {
  let parsed = parseId(id);
  let canonicalId = id;
  if (!parsed || parsed.kind !== "anime") {
    const replacement = await resolveLegacyAnimeId(id);
    parsed = replacement ? parseId(replacement) : null;
    if (!parsed || !replacement) throw new Error(`Anime ${id} tidak ditemukan di sumber mana pun`);
    canonicalId = replacement;
  }
  const { source: sourceId, slug } = parsed;

  const detailResult = await cached(`detail21:${canonicalId}`, 60 * MIN, async () => {
    // Batch dicari paralel sejak awal (judul tebakan dari slug), bukan
    // berurutan sesudah detail — dulu menambah sampai 4 dtk di ekor.
    const batchPromise = withTimeout(
      findBatchFor(slug.replace(/[-_]+/g, " ")),
      1800,
      "kusonime.find",
    ).catch(() => null);
    let detail: SourceDetail;
    try {
      detail = await withTimeout(
        getSource(sourceId).getDetail(slug),
        DETAIL_TIMEOUT_MS,
        `${sourceId}.detail`,
      );
    } catch (err) {
      // Cross-source fallback: search by extracted clean title across all providers
      const slugInfo = extractTitleAndEpisodeFromSlug(canonicalId);
      const cleanTitle = slugInfo.cleanTitle || slug.replace(/[-_]+/g, " ");
      const searchRes = await search(cleanTitle, 1);
      // Pengganti hanya bila judulnya benar-benar sama; dulu hasil
      // pencarian pertama bisa menampilkan anime lain sama sekali.
      const wantedTitle = normalizeTitle(cleanTitle);
      const candidate = searchRes.items.find(
        (item) =>
          item.id !== canonicalId &&
          item.id !== id &&
          normalizeTitle(item.title) === wantedTitle,
      );

      if (candidate && candidate.id !== canonicalId) {
        const altParsed = parseId(candidate.id);
        if (altParsed && altParsed.kind === "anime") {
          detail = await withTimeout(
            getSource(altParsed.source).getDetail(altParsed.slug),
            DETAIL_TIMEOUT_MS,
            `${altParsed.source}.detail`,
          );
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    // Daftar episode bolong di tengah (Digimon Beatbreak:
    // 1,2,4,6,7,19-49; Ep3,5,8-18 hilang padahal ada di sumber
    // lain) atau sangat sedikit (Spy x Family S3 hanya 1 di
    // Samehadaku): deteksi celah nomor apa pun dalam rentang
    // 1..tertinggi, lalu gabungkan (union per nomor) daftar dari
    // SEMUA sumber judul sama. Episode sumber utama menang untuk
    // nomor yang sudah ada; nomor yang hanya ada di sumber lain
    // ditambahkan apa adanya — tidak ada episode karangan.
    const episodeGaps = (eps: SourceDetail["episodes"]): number[] => {
      const nums = new Set((eps ?? []).map((e) => e.number).filter((n) => n > 0));
      if (nums.size === 0) return [];
      const max = Math.max(...nums);
      const missing: number[] = [];
      for (let n = 1; n <= max; n++) if (!nums.has(n)) missing.push(n);
      return missing;
    };
    const needsEpisodeUnion = () =>
      (detail.episodes?.length ?? 0) <= 2 || episodeGaps(detail.episodes).length > 0;
    if (needsEpisodeUnion()) {
      try {
        const unionDeadline = Date.now() + 3500;
        const coreOf = (t: string) =>
          stripSeasonWords(normalizeLoose(t.split(":")[0] ?? t));
        const sameTitle = (t: string) =>
          normalizeTitle(t) === normalizeTitle(detail.title) ||
          (coreOf(t) === coreOf(detail.title) &&
            (titleSeason(t) ?? 1) === (titleSeason(detail.title) ?? 1));
        // Semua sumber dicari paralel; Anoboy bukan katalog default
        // tetapi ikut melengkapi daftar episode.
        const searchSources: SourceId[] = [
          "nontonanime", "anoboy", "animasu", "samehadaku", "aniwatch",
        ];
        const foundPages = await Promise.all(
          searchSources
            .filter((sid) => sid !== sourceId)
            .map((sid) =>
              withTimeout(getSource(sid).search(detail.title, 1), 2500, `detail.episodes.${sid}`)
                .catch(() => null),
            ),
        );
        const seenCandidate = new Set<string>([canonicalId]);
        const candidates = foundPages
          .flatMap((page) => page?.items ?? [])
          .filter((item) => {
            if (seenCandidate.has(item.id) || !sameTitle(item.title)) return false;
            seenCandidate.add(item.id);
            return true;
          })
          .sort(
            (a, b) =>
              searchSources.indexOf(a.source) - searchSources.indexOf(b.source),
          );
        for (const candidate of candidates) {
          if (!needsEpisodeUnion() || Date.now() > unionDeadline) break;
          const alt = parseId(candidate.id);
          if (!alt || alt.kind !== "anime") continue;
          const altDetail = await withTimeout(
            getSource(alt.source).getDetail(alt.slug),
            Math.max(1000, Math.min(3000, unionDeadline - Date.now())),
            `${alt.source}.detail.episodes`,
          ).catch(() => null);
          if (!altDetail?.episodes?.length) continue;
          const byNumber = new Map<number, SourceDetail["episodes"][number]>();
          const specials: SourceDetail["episodes"] = [];
          for (const ep of detail.episodes ?? []) {
            if (ep.number > 0) {
              if (!byNumber.has(ep.number)) byNumber.set(ep.number, ep);
            } else if (!specials.some((x) => x.id === ep.id)) specials.push(ep);
          }
          const primaryMax = Math.max(0, ...byNumber.keys());
          for (const ep of altDetail.episodes) {
            // Jaga-jaga parser sumber lain menangkap episode sidebar
            // judul asing bernomor raksasa: di luar rentang wajar
            // daftar utama tidak ikut union.
            if ((detail.episodes?.length ?? 0) > 2 && ep.number > primaryMax + 60) continue;
            if (ep.number > 0 && !byNumber.has(ep.number)) byNumber.set(ep.number, ep);
          }
          detail = {
            ...detail,
            episodes: [
              ...[...byNumber.values()].sort((a, b) => a.number - b.number),
              ...specials,
            ],
          };
        }
      } catch { /* daftar sumber utama apa adanya, jujur */ }
    }

    // Batch dicari paralel dan boleh gagal tanpa mengganggu halaman detail
    let batch: AnimeDetail["batch"] = null;
    const hit = await batchPromise;
    if (hit) {
      // Batch musim lain / live action bukan batch judul ini.
      const hitSeason = titleSeason(hit.title);
      const detailSeason = titleSeason(detail.title) ?? 1;
      const liveActionMismatch = /live\s*action/i.test(hit.title) && !/live\s*action/i.test(detail.title);
      if (!liveActionMismatch && (hitSeason === null || hitSeason === detailSeason)) {
        batch = { title: hit.title, batchId: `ks_${hit.slug}` };
      }
    }

    const rawType = detail.type ?? "TV";
    const lowerTitle = (detail.title || "").toLowerCase();
    const episodeCount = detail.episodes ? detail.episodes.length : 0;
    const finalType = rawType;

    const detailGenres = normalizeGenres([
      ...(detail.genres ?? []),
      ...(seedGenresById.get(canonicalId) ?? []),
      ...(seedGenresByKey.get(normalizeTitle(detail.title)) ?? []),
    ]);
    // Sinopsis: bersihkan daftar episode/metadata, utamakan Bahasa
    // Indonesia. Inggris/kosong -> cari sinopsis Indo judul sama di
    // sumber Sub Indo lain -> terjemahan otomatis ter-cache.
    let synopsis = cleanSynopsis(detail.synopsis);
    let synopsisTranslated = false;
    // Sinopsis lemah = kosong, Inggris, ATAU terlalu pendek untuk
    // menjelaskan cerita ("Third season of Spy x Family." saja).
    // Yang lemah dilengkapi sinopsis penuh: Indo judul sama dari
    // sumber Sub Indo, Inggris penuh dari sumber lain/Kitsu lalu
    // diterjemahkan. Sinopsis Indo yang sudah panjang tidak disentuh.
    const synopsisTruncated = !!synopsis && /(\.\.\.|…)$/.test(synopsis.trim());
    const synopsisWeak =
      !synopsis || synopsis.length < 160 || synopsisTruncated || synopsisLanguage(synopsis) === "en";
    if (synopsisWeak) {
      // Terjemahan sinopsis Inggris asli dimulai SEKARANG, paralel
      // dengan pencarian sinopsis Indo: cara lama berurutan membuat
      // tenggat 25 dtk habis sebelum terjemahan sempat jalan, lalu
      // Inggris mentah tersaji (Spy x Family S3, 19 Des 2026).
      const earlyTranslation =
        synopsis && synopsisLanguage(synopsis) === "en"
          ? translateSynopsisToId(synopsis).catch(() => null)
          : Promise.resolve(null);
      const resolved = await withTimeout(
        (async () => {
          let bestId: string | null = null;
          let bestEn: string | null =
            synopsis && synopsisLanguage(synopsis) === "en" ? synopsis : null;
          const considerEn = (text: string | null) => {
            if (text && synopsisLanguage(text) === "en" && text.length > (bestEn?.length ?? 0))
              bestEn = text;
          };
          // Judul panjang: live-search sumber kosong untuk judul
          // penuh dan judul kandidat sering terpotong/beda spasi
          // ("Omou na" vs "Omouna...", Omae Gotoki 22 Des 2026).
          // Cari istilah pendek, cocokkan toleran spasi + prefix.
          const shortTerm = detail.title.replace(/["“”]/g, "").split(/\s+/).slice(0, 4).join(" ");
          const coreOf = (t: string) =>
            stripSeasonWords(normalizeLoose(t.split(":")[0] ?? t));
          const squash = (t: string) => normalizeTitle(t).replace(/\s+/g, "");
          const titleMatch = (t: string) => {
            const a = squash(t); const b = squash(detail.title);
            return a === b || coreOf(t) === coreOf(detail.title) ||
              (Math.min(a.length, b.length) >= 14 && (a.startsWith(b) || b.startsWith(a)));
          };
          const kitsuPromise = (async (): Promise<string | null> => {
            try {
              const res = await fetch(
                `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(shortTerm)}&page[limit]=5&fields[anime]=canonicalTitle,titles,synopsis`,
                { headers: { Accept: "application/vnd.api+json" }, signal: AbortSignal.timeout(2500) },
              );
              if (!res.ok) return null;
              const json = (await res.json()) as { data?: Array<{ attributes?: Record<string, unknown> }> };
              let best: string | null = null;
              for (const entry of json.data ?? []) {
                const a = entry.attributes ?? {};
                const titles = (a["titles"] ?? {}) as Record<string, string>;
                const names = [a["canonicalTitle"] as string, titles["en_jp"], titles["en"]]
                  .filter(Boolean).map((n) => n.replace(/[×✕]/g, " x "));
                if (names.some((n) => titleMatch(n))) {
                  const text = cleanSynopsis(a["synopsis"] as string);
                  if (text && text.length > (best?.length ?? 0)) best = text;
                }
              }
              return best;
            } catch { return null; }
          })();
          const [nnFound, abFound] = await Promise.all([
            withTimeout(getSource("nontonanime").search(shortTerm, 1), 2500, "synopsis.nn").catch(() => null),
            withTimeout(getSource("anoboy").search(shortTerm, 1), 2500, "synopsis.ab").catch(() => null),
          ]);
          const found = { items: [...(nnFound?.items ?? []), ...(abFound?.items ?? [])] };
          const candidates = (found?.items ?? []).filter(
            (item) => item.id !== canonicalId && titleMatch(item.title),
          );
          const altSynopses = await Promise.all(
            candidates.slice(0, 3).map(async (candidate) => {
              const alt = parseId(candidate.id);
              if (!alt || alt.kind !== "anime") return null;
              const altDetail = await withTimeout(
                getSource(alt.source).getDetail(alt.slug),
                2500,
                `${alt.source}.synopsis`,
              ).catch(() => null);
              return cleanSynopsis(altDetail?.synopsis);
            }),
          );
          for (const altSynopsis of altSynopses) {
            if (!altSynopsis) continue;
            if (synopsisLanguage(altSynopsis) === "id" && altSynopsis.length > (bestId?.length ?? 0)) {
              bestId = altSynopsis;
            }
            considerEn(altSynopsis);
          }
          // Kitsu jalan paralel sejak awal (kitsuPromise di atas).
          considerEn(await kitsuPromise);
          // Indo penuh menang; Indo terpotong ("...") kalah dari
          // terjemahan sinopsis penuh.
          if (bestId && bestId.length >= 160 && !bestId.endsWith("...")) {
            return { text: bestId, translated: false };
          }
          if (bestEn) {
            const translated =
              bestEn === synopsis
                ? await earlyTranslation
                : (await translateSynopsisToId(bestEn)) ?? (await earlyTranslation);
            if (translated && (translated.length > (bestId?.length ?? 0) || /\.\.\.$|…$/.test((bestId ?? "").trim()))) {
              return { text: translated, translated: true };
            }
          }
          return bestId ? { text: bestId, translated: false } : null;
        })(),
        4500,
        "synopsis-id",
      ).catch(() => null);
      if (resolved && (resolved.text.length > (synopsis?.length ?? 0) || (synopsisTruncated && !/\.\.\.$|…$/.test(resolved.text.trim())) ||
          (synopsis && synopsisLanguage(synopsis) === "en" && synopsisLanguage(resolved.text) !== "en"))) {
        synopsis = resolved.text;
        synopsisTranslated = resolved.translated;
      }
      // Pagar terakhir: sinopsis Inggris mentah TIDAK PERNAH tampil.
      // Coba terjemahan sekali lagi; bila semua jalur gagal sesaat,
      // kosong jujur (detail tidak ter-cache, kunjungan berikut
      // mencoba lagi) daripada menyajikan Inggris.
      if (synopsis && synopsisLanguage(synopsis) === "en") {
        const retry = await translateSynopsisToId(synopsis).catch(() => null);
        if (retry && synopsisLanguage(retry) !== "en") {
          synopsis = retry;
          synopsisTranslated = true;
        } else {
          synopsis = null;
          synopsisTranslated = false;
        }
      }
    }
    const result: AnimeDetail = {
      id: canonicalId,
      title: detail.title,
      poster: formatSafePoster(detail.poster, detail.title),
      cover: formatSafePoster(detail.cover || detail.poster, detail.title),
      score: detail.score,
      status: detail.status,
      type: finalType,
      genres: detailGenres.length
        ? detailGenres
        : await withTimeout(
            (async () => {
              return fetchAniListGenres(detail.title);
            })(),
            2500,
            "genre-enrich",
          ).catch(() => [] as string[]),
      synopsis,
      synopsisTranslated,
      year: detail.year,
      japanese: detail.japanese && /[\u0590-\u05FF\u0600-\u06FF]/.test(detail.japanese) ? null : detail.japanese,
      producers: detail.producers,
      duration: detail.duration,
      aired: formatReleaseDate(detail.aired) ?? detail.aired,
      studio: detail.studio,
      studios: detail.studio,
      episodeCount: detail.episodes ? detail.episodes.length : null,
      batch,
      episodes: (detail.episodes || []).map((e) => ({
        id: e.id,
        number: e.number,
        title: e.title,
        releaseDate: formatReleaseDate(e.date),
      })),
      recommended: (detail.recommended || []).map(toSummary),
    };
    return result;
  }, { staleMs: 6 * 60 * MIN, persistent: true,
       shouldCache: (v: AnimeDetail) => Boolean(v.title) && (v.episodes?.length ?? 0) > 0 && !/\.\.\.$|…$/.test((v.synopsis ?? "").trim()) });
  // Detail yang dibuka ikut terdaftar ke indeks genre, dan genre kosong
  // dilengkapi jalur katalog (Kitsu/detail/AniList) di luar cache detail.
  const seedGenres = knownGenresFor(detailResult as unknown as AnimeSummary);
  const genres = detailResult.genres?.length
    ? [...new Set([...detailResult.genres, ...seedGenres])]
    : seedGenres.length
      ? seedGenres
      : await Promise.race([
        lookupTitleGenres({
          id: detailResult.id,
          title: detailResult.title,
        } as AnimeSummary),
        new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 1500)),
      ]);
  const recommended = await enrichSummaries(detailResult.recommended ?? [], 0);
  const out = { ...detailResult, genres, recommended };
  registerGenreMembers([
    { ...out, genres } as unknown as AnimeSummary,
    ...recommended,
  ]);
  return out;
}

/* ========================================================================== */
/*                               STREAM AND SERVER                            */
/* ========================================================================== */

export async function extractDirectStreamUrl(embedUrl: string): Promise<string | null> {
  if (!embedUrl) return null;
  // Pixeldrain /api/file/<id> adalah berkas media langsung tanpa
  // ekstensi: putar native lewat stream-proxy, bukan iframe embed
  // (embed-proxy membalas 403 JSON untuknya — Kusuriya/Jingai Ep 1).
  if (/pixeldrain\.com\/api\/file\//i.test(embedUrl)) {
    return `/api/stream-proxy?url=${encodeURIComponent(embedUrl)}&pv=2`;
  }
  // Blogger: jangan pernah kembalikan URL googlevideo mentah
  // tangkapan pertama (bisa itag 18/360p di bawah label 1080p,
  // terikat IP Worker). Jalur pemutar resmi adalah blogger-proxy
  // dengan ekstraksi bersama probe=putar.
  if (/blogger\.com\/video\.g/i.test(embedUrl)) {
    return `/api/blogger-proxy?url=${encodeURIComponent(embedUrl)}&nhkb=2`;
  }
  if (embedUrl.startsWith("/api/nimegami-proxy")) return embedUrl;
  if (embedUrl.startsWith("/api/stream-proxy")) return embedUrl;
  if (embedUrl.includes("direct-stor.berkasdrive.com")) {
    return `/api/nimegami-proxy?url=${encodeURIComponent(embedUrl)}`;
  }
  if (
    embedUrl.includes("1024terabox.com") ||
    embedUrl.includes("terabox.com") ||
    embedUrl.includes("usersdrive.com") ||
    embedUrl.includes("acefile.co")
  ) {
    return null;
  }
  // YourUpload (Animasu): berkas vidcache 1280x720 terukur hanya
  // melayani Range dengan Referer yourupload.com. Berkas langsung
  // maupun hasil ekstraksi halaman embed wajib lewat stream-proxy
  // dengan ref itu, bukan iframe embed / berkas mentah.
  if (/vidcache\.net/i.test(embedUrl) && isDirectMediaUrl(embedUrl)) {
    return `/api/stream-proxy?url=${encodeURIComponent(embedUrl)}&ref=${encodeURIComponent("https://www.yourupload.com/")}&pv=2`;
  }
  if (/yourupload\.com/i.test(embedUrl)) {
    try {
      const target = assertPublicHttpUrl(embedUrl);
      const html = await fetchText(target.toString(), {
        source: "embed",
        headers: { Referer: "https://www.yourupload.com/", "User-Agent": BROWSER_UA },
        timeoutMs: 4000,
      });
      const unescaped = html.replace(/&amp;/g, "&").replace(/\\\//g, "/");
      const file =
        unescaped.match(/https?:\/\/[^\s"'<>]*vidcache\.net[^\s"'<>]*\.(?:mp4|m3u8)[^\s"'<>]*/i)?.[0] ??
        unescaped.match(/(?:file|source|src)\s*[:=]\s*["']([^"']+\.(?:mp4|m3u8)[^"']*)["']/i)?.[1] ??
        unescaped.match(/<(?:source|video)[^>]+src=["']([^"']+)["']/i)?.[1];
      if (file && isDirectMediaUrl(file)) {
        return `/api/stream-proxy?url=${encodeURIComponent(file)}&ref=${encodeURIComponent("https://www.yourupload.com/")}&pv=2`;
      }
    } catch {
      // Ekstraksi gagal: kembalikan null di bawah agar embed
      // mentah tetap bisa dicoba iframe/failover, bukan error.
    }
    return null;
  }
  // Abyss/Morencius: jangan diekstrak Worker (inisialisasi Abyss
  // hilang di embed-proxy, token Morencius terikat ASN browser);
  // URL embed mentah dimuat iframe langsung browser user.
  if (/abyssplayer|morencius/i.test(embedUrl)) return null;
  if (isDirectMediaUrl(embedUrl)) return embedUrl;
  // Embed yang menerbitkan token/Referer di dalamnya sendiri atau
  // menolak IP datacenter (embed sumber NontonAnime, kotakanimeid,
  // xtwap mirror Samehadaku): jangan diekstrak dari Worker — konteks
  // Referer embed hilang dan berkas raw-nya ditolak. Kembalikan
  // null agar URL embed mentah dimuat iframe langsung browser user.
  if (/kotakanimeid\.link|xtwap\.top|nontonanime\.id\/stream\/|yoredaze\.com\/stream\/|yoredesu\.blogspot\.com/i.test(embedUrl)) {
    return null;
  }
  try {
    const target = assertPublicHttpUrl(embedUrl);
    const referer =
      target.hostname.includes("berkasdrive.com") || target.hostname.includes("nimegami")
        ? "https://nimegami.id/"
        : `${target.origin}/`;

    const html = await fetchText(target.toString(), {
      source: "embed",
      headers: { Referer: referer, "User-Agent": BROWSER_UA },
      timeoutMs: 4000,
    });
    const matchVar = html.match(/videoURL\s*=\s*["']([^"']+)["']/i);
    if (matchVar?.[1] && isDirectMediaUrl(matchVar[1]) && !/googlevideo\.com/i.test(matchVar[1])) {
      const u = matchVar[1];
      return u.includes("berkasdrive.com") ? `/api/nimegami-proxy?url=${encodeURIComponent(u)}` : u;
    }
    const matchDataSrc = html.match(/data-(?:src|video|url)=["']([^"']+)["']/i);
    if (matchDataSrc?.[1] && isDirectMediaUrl(matchDataSrc[1]) && !/googlevideo\.com/i.test(matchDataSrc[1])) {
      const u = matchDataSrc[1];
      return u.includes("berkasdrive.com") || !u.includes("cors")
        ? `/api/nimegami-proxy?url=${encodeURIComponent(u)}`
        : u;
    }
    const matchSrc =
      html.match(/<(?:source|video)[^>]+src=["']([^"']+)["']/i) ||
      html.match(
        /src=["'](https?:\/\/[^"']*(?:videoplayback|googlevideo|\.mp4|\.m3u8)[^"']*)["']/i,
      );
    if (matchSrc?.[1]) {
      const u = matchSrc[1].replace(/&amp;/g, "&");
      // googlevideo mentah tangkapan pertama bisa itag 18 dan
      // terikat IP Worker: bukan berkas yang boleh diputar/labeli.
      if (isDirectMediaUrl(u) && !/googlevideo\.com/i.test(u)) {
        return u.includes("berkasdrive.com")
          ? `/api/nimegami-proxy?url=${encodeURIComponent(u)}`
          : u;
      }
    }
    const matchFile = html.match(/(?:file|source|src)\s*:\s*["']([^"']+\.(?:mp4|m3u8)[^"']*)["']/i);
    if (matchFile?.[1] && isDirectMediaUrl(matchFile[1]) && !/googlevideo\.com/i.test(matchFile[1])) {
      const u = matchFile[1].replace(/&amp;/g, "&");
      return u.includes("berkasdrive.com") ? `/api/nimegami-proxy?url=${encodeURIComponent(u)}` : u;
    }
    // If it's a vsys-srv embed page, route through nimegami-proxy
    if (
      target.hostname.includes("vsys-srv.berkasdrive.com") ||
      target.hostname.includes("berkasdrive.com") ||
      target.hostname.includes("desustream.net")
    ) {
      return `/api/nimegami-proxy?url=${encodeURIComponent(embedUrl)}`;
    }
    return null;
  } catch {
    if (
      embedUrl.includes("vsys-srv.berkasdrive.com") ||
      embedUrl.includes("berkasdrive.com") ||
      embedUrl.includes("desustream.net")
    ) {
      return `/api/nimegami-proxy?url=${encodeURIComponent(embedUrl)}`;
    }
    return null;
  }
}

function qualityWeight(q: string): number {
  if (q.includes("1080")) return 1080;
  if (q.includes("720")) return 720;
  if (q.includes("480")) return 480;
  if (q.includes("360")) return 360;
  if (/auto/i.test(q)) return 500;
  return 100;
}

// Label kualitas jujur: 1080p/720p (dan angka lain) hanya sah
// bila terukur (tkhd/manifest/itag). Embed/non-direct tanpa
// ukuran = Auto, termasuk label API Animasu/AnimeIn/Nimegami dan
// label slot NN Embed/Bypass. Sapuan audit: 15/29 server >=720p
// tidak terukur tetapi membentuk grup 1080/720 dan jadi default.
export function honestServerQuality(server: SourceServer): string {
  if (server.measured) return server.quality || "Auto";
  return "Auto";
}
// Embed langsung lintas-origin (kotakanimeid/Abyss/Morencius/
// xtwap/embed sumber) tidak bisa dikunci lantainya dari sini:
// grupnya wajib Auto walau cache lama menyimpan measured.
function isDirectEmbedClaimUrl(url: string): boolean {
  return /kotakanimeid\.link|abyssplayer|morencius|xtwap\.top|nontonanime\.id\/stream\/|yoredaze\.com\/stream\/|yoredesu\.blogspot\.com/i.test(
    url,
  );
}
export function honestServers(servers: SourceServer[]): SourceServer[] {
  return servers.map((srv) => {
    const directEmbed =
      srv.ref.kind === "url" && isDirectEmbedClaimUrl(srv.ref.url);
    const measured = Boolean(srv.measured) && !directEmbed;
    const quality = measured ? srv.quality || "Auto" : "Auto";
    const measuredHeight = measured
      ? Number(quality.match(/(\d{3,4})\s*p/i)?.[1] ?? 0)
      : 0;
    return {
      ...srv,
      quality,
      measured,
      name: stripQualityTokens(srv.name, measuredHeight),
    };
  });
}

export function honestDownloadQuality(raw: string): string {
  const text = String(raw || "").trim();
  if (!text) return "Auto";
  if (!/(\d{3,4})\s*p|\bFHD\b|\bHD\b/i.test(text)) return text;
  const stripped = stripQualityTokens(text);
  const base = stripped && stripped !== "Server" ? `${stripped} — ` : "";
  return `${base}Auto (klaim sumber, belum terukur)`;
}

function isServerSubIndo(server: SourceServer, streamId?: string): boolean {
  // Label bahasa eksplisit pada nama server menang atas tebakan dari
  // prefix sumber episode. Tanpa ini, server Aniwatch "[SUB ENG] ..."
  // yang digabung (cross-augment) ke episode Samehadaku (sh_) ikut
  // dilabeli "[SUB INDO] [SUB ENG] ..." dan diklaim Sub Indo di UI,
  // padahal isinya subtitle Inggris.
  const explicitName = (server.name || "").toLowerCase();
  if (
    explicitName.includes("[sub eng]") ||
    explicitName.includes("sub eng") ||
    explicitName.includes("subtitle english") ||
    /\bdub\b/.test(explicitName)
  ) {
    return false;
  }
  if (explicitName.includes("[sub indo]")) return true;
  if (streamId) {
    if (
      streamId.startsWith("ai_") ||
      streamId.startsWith("sh_") ||
      streamId.startsWith("gm_") ||
      streamId.startsWith("sn_") ||
      streamId.startsWith("na_") ||
      streamId.startsWith("nn_") ||
      streamId.startsWith("ab_") ||
      streamId.startsWith("am_") ||
      streamId.startsWith("ng_") ||
      streamId.startsWith("ot_")
    ) {
      return true;
    }
  }
  const name = (server.name || "").toLowerCase();
  if (
    name.includes("sub indo") ||
    name.includes("indonesia") ||
    name.includes("rapsodi") ||
    name.includes("nanimex") ||
    name.includes("samehadaku") ||
    name.includes("animein") ||
    name.includes("gomunime") ||
    name.includes("stucknime") ||
    name.includes("nontonanime") ||
    name.includes("animasu") ||
    name.includes("anoboy")
  ) {
    return true;
  }
  if (server.ref.kind === "samehadaku") return true;
  if (server.ref.kind === "url") {
    const url = (server.ref.url || "").toLowerCase();
    if (
      url.includes("animein") ||
      url.includes("blogger") ||
      url.includes("samehadaku") ||
      url.includes("gomunime") ||
      url.includes("stucknime") ||
      url.includes("nontonanime") ||
      url.includes("berkasdrive") ||
      url.includes("desustream") ||
      url.includes("desudrive") ||
      url.includes("nimegami")
    ) {
      return true;
    }
  }
  return false;
}

export function isDownloadLockerUrl(url: string): boolean {
  const u = (url || "").toLowerCase();
  return (
    u.includes("1024terabox.com") ||
    u.includes("terabox.com") ||
    u.includes("teraboxapp.com") ||
    u.includes("usersdrive.com") ||
    u.includes("akirabox.com") ||
    u.includes("mediafire.com") ||
    u.includes("racaty.com") ||
    u.includes("racaty.net") ||
    u.includes("krakenfiles.com") ||
    u.includes("mega4upload.com") ||
    u.includes("files.im") ||
    u.includes("letsupload.io") ||
    u.includes("hxfile.co") ||
    u.includes("zippyshare") ||
    u.includes("gofile.io") ||
    u.includes("letsupload.co") ||
    u.includes("vikingfile.com") ||
    u.includes("send.now") ||
    u.includes("acefile.co")
  );
}

export function isServerStreamable(server: SourceServer): boolean {
  if (server.ref.kind === "url") {
    return !isDownloadLockerUrl(server.ref.url);
  }
  return true;
}

// Host embed yang terbukti sering mati/tidak memutar: tidak boleh
// dihitung "terbukti", tidak boleh jadi default mengalahkan server
// Sub Eng yang benar-benar memutar, dan harus memicu cross-augment.
// Kotakanimeid BUKAN host rusak: ia menolak IP datacenter Worker
// (probe kita 404/"Server gagal") tetapi memutar dari browser user
// (bukti screenshot tab baru Aishiteru Ep 6, 720p), jadi ia
// disajikan iframe langsung dan dinilai dari browser user.
function isKnownBrokenEmbedUrl(url: string): boolean {
  const u = url.toLowerCase();
  return (
    u.includes("xtwap.top") ||
    u.includes("nimegami-proxy") ||
    u.includes("berkasdrive") ||
    u.includes("/hal/streaming/")
  );
}

// Host berkas penolak IP datacenter: disajikan langsung ke browser
// user (bisa di tab baru), tetapi Worker tidak pernah bisa
// membuktikan ia memutar. Ia tidak boleh dihitung "terbukti" untuk
// early-exit cross-source / tenggat augment, kalau tidak pencarian
// cadangan Sub Eng berhenti sebelum Aniwatch dicoba dan failover
// kehabisan server (Aishiteru Ep 6: yourdesu raw .mp4 dihitung
// terbukti, MegaPlay tidak pernah masuk daftar).
function isBrowserDirectUrl(url: string): boolean {
  return /yourdesu\.my\.id/i.test(url);
}

// Hasil cross-source hanya layak di-cache persisten bila memuat
// cadangan Sub Eng yang bisa diputar. Hasil tanpa cadangan
// (mis. Tokyo Revengers Santen Sensou-hen hanya 2 server Indo,
// Double Hard hanya Nimegami) yang ter-cache membekukan daftar
// tanpa MegaPlay selama 30 menit + stale 60 dan failover tidak
// punya tujuan bila Sub Indo gagal di browser user; hasil seperti
// itu dicari ulang tiap muat (terbatas deadline augment).
// Embed yang halamannya sendiri menyatakan file sedang diproses
// server (kotakanimeid: SweetAlert "Sedang Diproses Server!" +
// blank.mp4, terbukti Aishiteru Ep2-4/6/8/11 21 Des 2026; halaman
// sehat Hell Mode/Aishiteru Ep1 tidak memuat skrip itu). Iframe
// halaman proses tetap memicu onLoad sehingga failover tidak
// pernah jalan dan user menatap modal. Server seperti itu
// ditandai probe di bawah dan didemosi di bawah server memutar.
function isProcessingEmbedUrl(url: string): boolean {
  return url.toLowerCase().includes("nhprobe=processing");
}

// Embed yang header-nya melarang framing lintas-origin
// (X-Frame-Options SAMEORIGIN/DENY atau CSP frame-ancestors
// 'self'): iframe di situs kita ditolak browser ("refused to
// connect") walau URL-nya hidup di tab baru. Terbukti embed
// sumber nontonanime.id/stream (Aishiteru Ep6, 21 Des 2026:
// frame-ancestors 'self' + SAMEORIGIN). Ditandai probe di bawah
// dan didemosi di bawah server memutar, bukan default.
function isFrameBlockedEmbedUrl(url: string): boolean {
  return url.toLowerCase().includes("nhprobe=frameblocked");
}

// Embed langsung yang halaman embed-nya sendiri membalas
// 404/410 atau halaman error (terbukti Yozakura S2 Ep10,
// 21 Des 2026: embed sumber nontonanime.id/stream/v2 membalas
// 404 "Nyasar Bang?" tanpa header framing, jadi probe framing
// lolos dan bobot Embed Sumber mengalahkan Anoboy Blogger yang
// memutar; iframe halaman 404 tetap onLoad, failover tidak
// jalan). Ditandai probe isi di bawah, dilabeli jujur, dan
// didemosi di bawah Direct/Blogger Sub Indo terbukti.
function isEmbedErrorUrl(url: string): boolean {
  return url.toLowerCase().includes("nhprobe=embederror");
}

// URL bertanda probe rusak (embederror/processing/frameblocked)
// tidak pernah dihitung server terbukti, termasuk VidHide yang
// domainnya kedaluwarsa dan 404 permanen: ia tetap di daftar
// berlabel (Server Error) dan didemosi, tidak dihidupkan lagi.
function isNhProbeBrokenUrl(url: string): boolean {
  return (
    isEmbedErrorUrl(url) || isProcessingEmbedUrl(url) || isFrameBlockedEmbedUrl(url)
  );
}

// Jalur Sub Indo terbukti rusak di dalam situs: embed
// Nimegami/BerkasDrive (halaman streaming timeout dari Worker,
// embed 403, tes browser Ep6 gagal lalu failover ke MegaPlay).
// Bila Sub Indo hanya jalur ini (plus yourdesu token, embed
// terlarang framing, kotakanimeid halaman proses yang sudah
// didemosi di bawah), default langsung server terbukti memutar
// (MegaPlay Sub Eng) tanpa mencoba yang rusak dulu; pilihan
// manual Sub Indo tetap ada di daftar.
function isProvenBrokenPathUrl(url: string): boolean {
  const u = url.toLowerCase();
  return (
    u.includes("nimegami-proxy") ||
    u.includes("berkasdrive") ||
    u.includes("/hal/streaming/")
  );
}

function crossResultCacheable(servers: SourceServer[]): boolean {
  const hasSubEng = servers.some((srv) => {
    if (srv.ref.kind !== "url") return false;
    const u = srv.ref.url.toLowerCase();
    return srv.name.includes("[SUB ENG]") && !isKnownBrokenEmbedUrl(u);
  });
  if (!hasSubEng) return false;
  // Hasil yang Sub Indo-nya hanya embed belum terbukti (kotakanimeid
  // halaman proses) tidak boleh membeku di cache: pencarian Direct
  // Sub Indo harus diulang muat berikutnya (Aishiteru Ep8 live
  // hanya 9 server tanpa Direct, default modal proses). Judul yang
  // memang tidak punya Sub Indo sama sekali tetap layak cache.
  const subIndo = servers.filter((srv) => srv.name.includes("[SUB INDO]"));
  if (subIndo.length === 0) return true;
  return subIndo.some((srv) => {
    if (srv.ref.kind !== "url") return false;
    const u = srv.ref.url.toLowerCase();
    if (u.includes("kotakanimeid.link") || isNhProbeBrokenUrl(u)) return false;
    if (isBrowserDirectUrl(u) || u.includes("probe=slow")) return false;
    // VidHide mati permanen: tidak dihitung terbukti walau probe
    // belum sempat menandainya pada muatan ini.
    if (u.includes("vidhide")) return false;
    return (
      u.includes("/api/stream-proxy") ||
      u.includes("/api/embed-proxy") ||
      u.includes("blogger.com/video.g") ||
      u.includes("halahgan.com") ||
      /\.(mp4|m3u8)(\?|$)/i.test(u)
    );
  });
}

// URL berkas di balik wrapper proxy: stream-proxy membawa url=,
// embed-proxy NN stream/v2 membawa base64 berkas yang sama dengan
// server Direct-nya. Probe/seleksi harus menilai berkas aslinya,
// bukan wrapper-nya (Aishiteru Ep 6: Direct yourdesu timeout tetapi
// Bypass Embed berkas yang sama tetap jadi default "terbukti").
function underlyingMediaUrl(raw: string): string {
  try {
    const u = new URL(raw, "https://nimehub.my.id");
    if (raw.startsWith("/api/stream-proxy") || raw.startsWith("/api/embed-proxy")) {
      const inner = u.searchParams.get("url") || raw;
      return decodeStreamUrl(inner) || inner;
    }
  } catch { /* abaikan */ }
  return decodeStreamUrl(raw) || raw;
}

function serverPreferenceWeight(server: SourceServer, streamId?: string): number {
  const isSubIndo = isServerSubIndo(server, streamId);
  const subBonus = isSubIndo ? 10000 : 0;
  let bonus = 0;
  if (/halaman web/i.test(server.name || "")) {
    // Halaman situs utuh sebagai "server" (Stucknime) bukan player:
    // cadangan terakhir, tidak boleh mengalahkan embed sejati.
    bonus -= 20000;
  }
  if (server.ref.kind === "url") {
    const url = server.ref.url.toLowerCase();
    if (url.includes("/api/stream-proxy") || url.includes("storage.animekita.org")) {
      bonus += 15000;
    } else if (
      url.includes("/api/embed-proxy") &&
      decodeURIComponent(url).includes("aniwatch.cx/episode/")
    ) {
      // Bypass Embed Aniwatch hanya wrapper cadangan ke player yang sama;
      // ia tidak boleh mengalahkan server embed sejati (MegaPlay/VidNest).
      bonus += 1000;
    } else if (url.includes("/api/embed-proxy")) {
      bonus += 12000;
    }
    if (
      /(?:nontonanime\.id|yoredaze\.com)\/stream\//.test(url) ||
      url.includes("yoredesu.blogspot.com")
    ) {
      // Embed player sumber untuk berkas penolak datacenter
      // (yourdesu): request berkas di dalamnya membawa Referer
      // situs sumber dari browser user, jadi di atas berkas
      // Direct hasil decode yang ditolak di dalam situs
      // (Aishiteru Ep 6) — tetapi TIDAK di atas jalur terbukti
      // memutar seperti Blogger/stream-proxy: halaman embed
      // sumber bisa membalas 404 tanpa header framing
      // (Yozakura S2 Ep10) dan Worker tidak bisa membuktikan
      // ia memutar sebelum probe isi di bawah.
      bonus += 3000;
    } else if (url.includes("yourdesu.my.id")) {
      // Berkas Direct yourdesu hasil decode: tetap di daftar
      // (tab baru bisa), tetapi di bawah embed sumber.
      bonus -= 3000;
    }
    if (url.includes("megaplay.buzz") || url.includes("tryembed.us.cc")) {
      bonus += 9000;
    } else if (url.includes("vidnest.fun")) {
      // VidNest macet di loading dalam iframe tersandbox hasil proxy;
      // tetap cadangan di bawah MegaPlay/TryEmbed yang terbukti jalan.
      bonus += 8000;
    }
    if (
      url.includes("nimegami-proxy") ||
      url.includes("berkasdrive") ||
      url.includes("/hal/streaming/")
    ) {
      // Embed Nimegami/BerkasDrive belum terbukti memutar (halaman
      // streaming-nya timeout/403 dari Worker): cadangan paling bawah
      // di antara server streamable, tidak boleh jadi default selama
      // ada embed/Direct lain (kasus Aishen Qiaokeli-ing Ep 1: default
      // Nimegami 403 padahal Send/HiAnime tersedia).
      bonus -= 3000;
    }
    if (url.includes("kotakanimeid.link")) {
      // Embed mirror Samehadaku penolak IP datacenter: iframe
      // langsung browser user memutar Sub Indo (bukti tab baru
      // Aishiteru Ep 6), jadi default di atas berkas Direct
      // yourdesu token scrape. Worker tetap tidak bisa
      // membuktikannya, jadi pencarian cadangan Sub Eng jalan
      // terus dan failover mencapainya bila iframe gagal muat.
      bonus += 9000;
    }
    if (url.includes("pixeldrain.com")) {
      // Berkas Pixeldrain dari sumber ini terbukti kena takedown
      // 451 (Kusuriya/Jingai/Tougen Ep 1): cadangan bawah, bukan default.
      bonus -= 1000;
    }
    if (
      url.includes("vidhide") ||
      url.includes("halahgan.com") ||
      url.includes("desudrive.com")
    ) {
      bonus += 3000;
    }
    if (url.includes("probe=slow")) {
      // Direct yang probe Range-nya timeout/5xx: berkasnya mungkin
      // hidup tapi host-nya menggantung (Digimon Beatbreak,
      // Chainsaw Man Movie Reze-hen) — turunkan di bawah bypass/embed.
      bonus -= 8000;
    }
    if (url.includes("xtwap.top")) {
      // Embed mirror Samehadaku yang belum terbukti memutar bersih
      // (403 dari server); server Direct terbukti harus menang.
      bonus -= 2000;
    }
    if (
      url.includes("desudrive.com") ||
      url.includes("yourupload.com") ||
      url.includes("blogger.com")
    ) {
      bonus += 6000;
    }
    if (url.includes("mp4upload.com")) {
      bonus += 4000;
    }
    if (url.includes("mega.nz/embed")) {
      // MEGA memutar tapi lambat dan tanpa heartbeat failover:
      // di bawah embed/Direct yang lebih ringan.
      bonus += 500;
    }
    if (url.includes("acefile.co") || url.includes("send.now")) {
      // Halaman unduhan, bukan player tertanam.
      bonus -= 2000;
    }
    if (
      url.includes("storages.animein.net") ||
      url.includes("uservideo") ||
      url.includes("new.uservideo.xyz")
    ) {
      bonus -= 2000; // tanpa bukti mati: hanya tie-breaker bawah, bukan buang
    }
    if (isDownloadLockerUrl(url)) {
      bonus -= 40000;
    }
  }
  // Leksikografis: host terbukti mati paling bawah, lalu Sub Indo,
  // lalu tingkat kualitas, bonus host hanya tie-breaker. Dulu bonus
  // host (+15000) mengalahkan selisih resolusi maksimum (720) sehingga
  // default kadang 360p padahal 1080p Sub Indo tersedia.
  if (bonus <= -20000) return -1_000_000_000 + bonus;
  const q = honestServerQuality(server);
  const tier = q.includes("1080") ? 5 : q.includes("720") ? 4 : /auto/i.test(q) ? 3 : q.includes("480") ? 2 : q.includes("360") ? 1 : 0;
  const measuredBonus = server.measured ? 500 : 0;
  // Bonus host diskalakan ke +-4000: selisih maksimum antar-host
  // (8000 + measured 500) selalu di bawah langkah tier (10000),
  // jadi bonus host tidak pernah mengalahkan tingkat kualitas.
  const clamped = Math.max(-4000, Math.min(4000, Math.round(bonus / 4)));
  const rawUrl = server.ref.kind === "url" ? server.ref.url.toLowerCase() : "";
  // Server Sub Indo yang berkasnya terbukti lambat/mati (probe=slow)
  // atau host embed yang dikenal rusak tidak boleh mengalahkan
  // server Sub Eng yang benar-benar memutar hanya karena label
  // bahasa: turunkan di bawah semua server terbukti, tetap bisa
  // dipilih manual/failover terakhir.
  // Hanya probe=slow (5xx terbukti dari Worker) yang turun di bawah
  // Sub Eng. Host embed belum-terbukti-dari-Worker (xtwap,
  // BerkasDrive/Nimegami: 403/timeout hanya dari IP datacenter)
  // tetap di atas Sub Eng sebagai Sub Indo yang dimuat browser
  // user/proxy khusus, dengan cadangan Sub Eng selalu dicari dan
  // failover mencapainya — pola yang sama dengan kotakanimeid.
  if (rawUrl.includes("probe=slow")) {
    return -500_000 + tier * 1000 + clamped;
  }
  // Embed halaman error terbukti (404/410/halaman error sumber):
  // di bawah semua server memutar termasuk Sub Eng, tetap bisa
  // dipilih manual/tab baru bila sumber memperbaikinya.
  if (isEmbedErrorUrl(rawUrl)) {
    return -440_000 + tier * 1000 + clamped;
  }
  // Embed halaman proses terbukti (modal "Sedang Diproses Server"):
  // di bawah semua server memutar termasuk Sub Eng, tetap bisa
  // dipilih manual bila prosesnya selesai.
  if (isProcessingEmbedUrl(rawUrl)) {
    return -400_000 + tier * 1000 + clamped;
  }
  // Embed terlarang framing tidak akan pernah tampil di iframe
  // kita: paling bawah, di bawah halaman proses yang mungkin
  // selesai, tetap bisa dipilih manual untuk membuka tab baru.
  if (isFrameBlockedEmbedUrl(rawUrl)) {
    return -460_000 + tier * 1000 + clamped;
  }
  // Berkas yourdesu hasil decode membawa token scrape Worker dan
  // dimuat tanpa Referer embed sumber: terbukti ditolak di HP
  // user maupun browser datacenter (Aishiteru Ep6), dan jalur
  // embed sumbernya kini terlarang framing. Di bawah Sub Eng
  // yang memutar agar default jujur berakhir memutar; tetap di
  // daftar untuk dipilih manual/tab baru.
  if (isBrowserDirectUrl(rawUrl)) {
    return -350_000 + tier * 1000 + clamped;
  }
  // Nimegami Stream/BerkasDrive terbukti timeout/403: di bawah
  // Sub Eng terbukti memutar agar default langsung MegaPlay
  // bila Sub Indo hanya jalur rusak, tetap bisa dipilih manual.
  if (isProvenBrokenPathUrl(rawUrl)) {
    return -300_000 + tier * 1000 + clamped;
  }
  // Embed kotakanimeid Sub Indo adalah jalur tab-baru yang terbukti
  // memutar di browser user: jadikan default di atas embed sumber
  // NontonAnime dan Direct yourdesu token scrape, tetap di bawah
  // Direct 1080p terbukti. Cadangan Sub Eng tetap dicari/dicapai.
  if (isSubIndo && rawUrl.includes("kotakanimeid.link")) {
    return 1_000_000 + tier * 10000 + 8000 + measuredBonus;
  }
  // Direct Sub Indo terbukti (berkas lewat stream-proxy/storage,
  // probe Range tidak lambat/mati) di atas embed langsung tak
  // terbukti seperti kotakanimeid: embed yang memuat halaman error
  // tetap memicu onLoad iframe sehingga watchdog failover tidak
  // pernah jalan (Aishiteru Ep 7: s2.kotakanimeid 404, Direct
  // animekita 720p sehat tetapi bukan default). Kotakanimeid
  // tetap default bila tidak ada Direct terbukti (Ep 6/Ep 10).
  if (
    isSubIndo &&
    tier >= 4 &&
    (rawUrl.includes("/api/stream-proxy") || rawUrl.includes("storage.animekita.org")) &&
    !rawUrl.includes("yourdesu.my.id")
  ) {
    return 1_000_000 + tier * 10000 + 9000 + measuredBonus;
  }
  return (isSubIndo ? 1_000_000 : 0) + tier * 10000 + clamped + measuredBonus;
}

function groupServers(stream: SourceStream): QualityServerGroup[] {
  interface ServerOptionWithWeight {
    title: string;
    serverId: string;
    weight: number;
  }
  const groups = new Map<string, { quality: string; serverList: ServerOptionWithWeight[] }>();

  const seenRefs = new Set<string>();
  for (const server of stream.servers) {
    const refKey = encodeServerRef(server.ref);
    if (seenRefs.has(refKey)) continue;
    seenRefs.add(refKey);
    const isLockerGroup = !isServerStreamable(server);
    const rawQ = honestServerQuality(server);
    let quality = isLockerGroup
      ? "Unduhan"
      : rawQ.includes("1080")
      ? "1080p FHD"
      : rawQ.includes("720")
        ? "720p HD"
        : rawQ.includes("480")
          ? "480p"
          : rawQ.includes("360")
            ? "360p"
            : /auto/i.test(rawQ)
              ? "Auto"
              : rawQ;
    let group = groups.get(quality);
    if (!group) {
      group = { quality, serverList: [] };
      groups.set(quality, group);
    }
    // Beri penanda bahasa jelas: [SUB INDO], [SUB ENG], atau [UNDUHAN]
    // Satu tempat sanitasi nama: semua token kualitas dibuang
    // kecuali yang sama dengan hasil ukur server ini. Nama
    // "Blogger 1080p" di samping badge Auto adalah klaim palsu
    // yang sama dengan label 1080p tanpa ukur.
    const measuredHeight = server.measured
      ? Number(honestServerQuality(server).match(/(\d{3,4})\s*p/i)?.[1] ?? 0)
      : 0;
    let title = stripQualityTokens(
      server.name
        .replace(/(\[SUB INDO\]\s*)+/gi, "[SUB INDO] ")
        .replace(/(\[SUB ENG\]\s*)+/gi, "[SUB ENG] "),
      measuredHeight,
    );
    const isLocker = !isServerStreamable(server);
    const isSubIndo = isServerSubIndo(server, stream.id);

    if (isLocker) {
      if (!title.includes("[UNDUHAN]")) {
        title = `[UNDUHAN] ${title.replace(/\(Sub Indo [^)]+\)/i, "").trim()}`;
      }
    } else if (isSubIndo) {
      if (!title.includes("[SUB INDO]")) {
        title = `[SUB INDO] ${title.replace(/\(Sub Indo [^)]+\)/i, "").trim()}`;
      }
    } else {
      if (!title.includes("[SUB ENG]") && !title.includes("Dub")) {
        title = `[SUB ENG] ${title}`;
      }
    }

    const weight = serverPreferenceWeight(server, stream.id);
    group.serverList.push({ title, serverId: encodeServerRef(server.ref), weight });
  }

  // Di tiap group kualitas, server dengan weight tertinggi (Sub Indo aktif & streaming player) tampil di paling atas
  const result: QualityServerGroup[] = [];
  for (const group of groups.values()) {
    group.serverList.sort((a, b) => b.weight - a.weight);
    // Judul identik dalam satu grup diberi pembeda (2), (3) supaya
    // tombol server tidak kembar persis; URL beda tetap dipertahankan
    // sebagai cadangan failover.
    const titleCounts = new Map<string, number>();
    for (const srv of group.serverList) {
      const n = (titleCounts.get(srv.title) ?? 0) + 1;
      titleCounts.set(srv.title, n);
      if (n > 1) srv.title = `${srv.title} (${n})`;
    }
    result.push({
      quality: group.quality,
      serverList: group.serverList.map((s) => ({ title: s.title, serverId: s.serverId, weight: s.weight })),
    });
  }

  // Urutkan grup kualitas: grup yang punya server streamable tampil duluan sebelum grup yang hanya unduhan
  return result.sort((a, b) => {
    if (a.quality === "Unduhan" && b.quality !== "Unduhan") return 1;
    if (b.quality === "Unduhan" && a.quality !== "Unduhan") return -1;
    const aHasStreamable = a.serverList.some((s) => !s.title.includes("[UNDUHAN]"));
    const bHasStreamable = b.serverList.some((s) => !s.title.includes("[UNDUHAN]"));
    if (aHasStreamable && !bHasStreamable) return -1;
    if (!aHasStreamable && bHasStreamable) return 1;

    const aHasSubIndo = a.serverList.some(
      (s) => s.title.includes("[SUB INDO]") && !s.title.includes("[UNDUHAN]"),
    );
    const bHasSubIndo = b.serverList.some(
      (s) => s.title.includes("[SUB INDO]") && !s.title.includes("[UNDUHAN]"),
    );
    if (aHasSubIndo && !bHasSubIndo) return -1;
    if (!aHasSubIndo && bHasSubIndo) return 1;
    return qualityWeight(b.quality) - qualityWeight(a.quality);
  });
}

async function findCrossSourceAlternativeServers(
  rawTitle: string,
  episodeNumber: number,
  fallbackSlug?: string,
  // Hasil parsial yang sudah terkumpul: tenggat augment yang habis
  // tidak boleh membuang server yang sudah ditemukan (dulu race
  // mengembalikan [] sehingga MegaPlay yang sudah ketemu ikut hilang).
  partial?: SourceServer[],
): Promise<SourceServer[]> {
  try {
    const slugInfo = extractTitleAndEpisodeFromSlug(fallbackSlug || rawTitle);
    const cleanTitle = rawTitle
      .replace(/^watch\s+/i, "")
      .replace(/\s+(?:episode|eps)\s+\d+.*$/i, "")
      .replace(/\s+online.*$/i, "")
      .replace(/\s+sub(?:title)?\s+(?:indo|eng(?:lish)?).*$/i, "")
      .trim();
    const animeTitle = cleanTitle || slugInfo.cleanTitle;
    if (!animeTitle) return [];

    const targetNormalized = normalizeLoose(animeTitle);
    const targetCore = stripSeasonWords(targetNormalized);
    const aliasData = await Promise.race([
      resolveAnimeAliases(animeTitle).catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), 900)),
    ]);
    const shortTitle = animeTitle.split(":")[0].trim().split(/\s+/).slice(0, 3).join(" ");
    // Istilah 2 kata + judul sebelum kolon: live-search NN kosong
    // untuk "Hell Mode Yarikomi" tapi menemukan "Hell Mode".
    const twoWordTitle = animeTitle.split(/\s+/).slice(0, 2).join(" ");
    const beforeColon = animeTitle.split(":")[0].trim();
    const searchTerms = [
      twoWordTitle,
      beforeColon,
      shortTitle,
      animeTitle,
      targetCore,
      aliasData?.romaji?.replace(/[△▲★☆]/g, " ").trim(),
      aliasData?.english?.replace(/[△▲★☆]/g, " ").trim(),
      ...(aliasData?.synonyms || []).slice(0, 3),
    ].filter(Boolean) as string[];

    const dedupeTerms = Array.from(new Set(searchTerms.filter((t) => t.length >= 3)));
    const servers: SourceServer[] = [];
    const seenServerNames = new Set<string>();

    const addServer = (srv: SourceServer) => {
      const key = `${srv.name}-${srv.quality}`;
      if (!seenServerNames.has(key)) {
        seenServerNames.add(key);
        servers.push(srv);
        partial?.push(srv);
      }
    };

    const matchesTarget = (itemTitle: string) => {
      const norm = normalizeLoose(itemTitle);
      const isTargetMovie = targetNormalized.includes("movie");
      if (isTargetMovie && !norm.includes("movie")) return false;
      // Beda pemenggalan kata antar-sumber ("nanoni" vs "nano ni",
      // "uchuusenmochi" vs "uchuusen-mochi") tidak boleh menggagalkan
      // pencocokan: bandingkan juga tanpa spasi sama sekali.
      const compact = (v: string) => v.replace(/\s+/g, "");
      if (compact(norm) === compact(targetNormalized)) return true;
      if (compact(stripSeasonWords(norm)) === compact(targetCore)) return true;
      const targetTokens = new Set(targetCore.split(" ").filter((t) => t.length > 2));
      const normTokens = new Set(stripSeasonWords(norm).split(" ").filter((t) => t.length > 2));
      const overlap = [...targetTokens].filter((t) => normTokens.has(t)).length;
      if (
        targetTokens.size >= 4 &&
        overlap / targetTokens.size >= 0.6 &&
        [...targetTokens].slice(0, 2).every((t) => normTokens.has(t))
      ) return true;
      return (
        norm === targetNormalized ||
        stripSeasonWords(norm) === targetCore ||
        norm.includes(targetCore) ||
        targetCore.includes(norm) ||
        Boolean(aliasData?.english && norm.includes(normalizeLoose(aliasData.english))) ||
        Boolean(aliasData?.romaji && norm.includes(normalizeLoose(aliasData.romaji))) ||
        (aliasData?.synonyms ?? []).some((syn) => {
          const s = normalizeLoose(syn);
          return s.length >= 4 && (norm.includes(s) || compact(stripSeasonWords(norm)) === compact(stripSeasonWords(s)));
        })
      );
    };

    // Empat sumber dicari PARALEL: sekuensial worst-case-nya ~56 dtk
    // (14 istilah x timeout 4 dtk) dan itulah yang membuat streaming
    // menggantung >50 dtk saat sumber utama gagal.
    const crossJobs: Array<() => Promise<void>> = [];
    crossJobs.push(async () => {
    // 1. Coba cari di NontonAnime (Sub Indo: Direct MP4 & Bypass Embed)
    for (const term of dedupeTerms.slice(0, 3)) {
      try {
        const res = await withTimeout(
          getSource("nontonanime").search(term, 1),
          4000,
          "nontonanime.subIndoCheck",
        );
        if (res && res.items.length > 0) {
          const candidate =
            res.items.find((item) => normalizeLoose(item.title) === targetNormalized) ||
            res.items.find((item) => stripSeasonWords(normalizeLoose(item.title)) === targetCore) ||
            res.items.find((item) => matchesTarget(item.title));

          if (candidate) {
            const cleanSlug = candidate.id.replace(/^nn_/, "");
            const detail = await withTimeout(
              getSource("nontonanime").getDetail(cleanSlug),
              4500,
              "nontonanime.subIndoDetail",
            );
            const targetEp =
              detail.episodes.find((e) => e.number === episodeNumber) ||
              detail.episodes.find((e) => {
                const match =
                  e.title.match(/(?:episode|eps|ep)\s*(\d+)/i) || e.title.match(/\b(\d+)\b/);
                return match ? parseInt(match[1], 10) === episodeNumber : false;
              }) ||
              (detail.episodes.length === 1 ? detail.episodes[0] : null);

            if (targetEp) {
              const epSlug = targetEp.id.replace(/^nn_ep_/, "");
              const epStream = await withTimeout(
                getSource("nontonanime").getStream(epSlug),
                4000,
                "nontonanime.subIndoStream",
              );
              if (epStream && epStream.servers.length > 0) {
                for (const s of epStream.servers) {
                  addServer({
                    name: `[SUB INDO] ${s.name}`,
                    quality: s.quality || "Auto",
                    ref: s.ref,
                    measured: s.measured,
                  });
                }
                break;
              }
            }
          }
        }
      } catch {
        // continue
      }
    }

    });
    crossJobs.push(async () => {
    // 2. Coba cari di AnimeIn (Sub Indo: Rapsodi, Nanimex)
    for (const term of dedupeTerms.slice(0, 3)) {
      try {
        const res = await withTimeout(getSource("animein").search(term, 1), 4000, "animein.subIndoCheck");
        if (res && res.items.length > 0) {
          const candidate =
            res.items.find((item) => normalizeLoose(item.title) === targetNormalized) ||
            res.items.find((item) => stripSeasonWords(normalizeLoose(item.title)) === targetCore) ||
            res.items.find((item) => matchesTarget(item.title));

          if (candidate) {
            const cleanSlug = candidate.id.replace(/^ai_/, "");
            const detail = await withTimeout(
              getSource("animein").getDetail(cleanSlug),
              4500,
              "animein.subIndoDetail",
            );
            const targetEp =
              detail.episodes.find((e) => e.number === episodeNumber) ||
              detail.episodes.find((e) => {
                const match =
                  e.title.match(/(?:episode|eps|ep)\s*(\d+)/i) || e.title.match(/\b(\d+)\b/);
                return match ? parseInt(match[1], 10) === episodeNumber : false;
              });

            if (targetEp) {
              const epSlug = targetEp.id.replace(/^ai_ep_/, "");
              const epStream = await withTimeout(
                getSource("animein").getStream(epSlug),
                4000,
                "animein.subIndoStream",
              );
              if (epStream && epStream.servers.length > 0) {
                for (const s of epStream.servers) {
                  addServer({
                    name: `[SUB INDO] ${s.name}`,
                    // Label API AnimeIn tidak terukur: Auto sampai
                    // probe tkhd/manifest/itag membuktikan.
                    quality: s.measured ? s.quality : "Auto",
                    ref: s.ref,
                    measured: s.measured,
                  });
                }
                break;
              }
            }
          }
        }
      } catch {
        // continue
      }
    }

    });
    crossJobs.push(async () => {
    // 3. Coba cari di Samehadaku (Sub Indo: Blogger, Google Drive)
    for (const term of dedupeTerms.slice(0, 3)) {
      try {
        const res = await withTimeout(getSource("samehadaku").search(term, 1), 4000, "samehadaku.subIndoCheck");
        if (res && res.items.length > 0) {
          const candidate =
            res.items.find((item) => normalizeLoose(item.title) === targetNormalized) ||
            res.items.find((item) => stripSeasonWords(normalizeLoose(item.title)) === targetCore) ||
            res.items.find((item) => matchesTarget(item.title));

          if (candidate) {
            const cleanSlug = candidate.id.replace(/^sh_/, "");
            const detail = await withTimeout(
              getSource("samehadaku").getDetail(cleanSlug),
              4500,
              "samehadaku.subIndoDetail",
            );
            const targetEp =
              detail.episodes.find((e) => e.number === episodeNumber) ||
              detail.episodes.find((e) => {
                const match =
                  e.title.match(/(?:episode|eps|ep)\s*(\d+)/i) || e.title.match(/\b(\d+)\b/);
                return match ? parseInt(match[1], 10) === episodeNumber : false;
              });

            if (targetEp) {
              const epSlug = targetEp.id.replace(/^sh_ep_/, "");
              const epStream = await withTimeout(
                getSource("samehadaku").getStream(epSlug),
                4000,
                "samehadaku.subIndoStream",
              );
              if (epStream && epStream.servers.length > 0) {
                for (const s of epStream.servers) {
                  addServer({
                    name: `[SUB INDO] ${s.name || "Samehadaku"}`,
                    quality: s.quality || "Auto",
                    ref: s.ref,
                    measured: s.measured,
                  });
                }
                break;
              }
            }
          }
        }
      } catch {
        // continue
      }
    }

    });
    crossJobs.push(async () => {
    // 4. Coba cari di Aniwatch (Sub English: MegaPlay, VidNest, TryEmbed)
    // Judul Inggris kadang hanya ada sebagai sinonim Kitsu
    // (abbreviatedTitles: Shinja Zero -> "Full Clearing Another
    // World under a Goddess with Zero Believers"), bukan titles.en.
    // Tanpa sinonim di istilah Aniwatch, cadangan Sub Eng tidak
    // pernah ketemu walau Aniwatch punya judulnya.
    const englishTerms = [
      aliasData?.english,
      ...(aliasData?.synonyms ?? []),
      animeTitle,
      targetCore,
      aliasData?.romaji,
      twoWordTitle,
    ].filter(Boolean) as string[];

    for (const term of Array.from(new Set(englishTerms)).slice(0, 4)) {
      try {
        const res = await withTimeout(getSource("aniwatch").search(term, 1), 4000, "aniwatch.subEngCheck");
        if (res && res.items.length > 0) {
          const candidate =
            res.items.find((item) => normalizeLoose(item.title) === targetNormalized) ||
            res.items.find((item) => stripSeasonWords(normalizeLoose(item.title)) === targetCore) ||
            res.items.find((item) => matchesTarget(item.title));

          if (candidate) {
            const cleanSlug = candidate.id.replace(/^aw_/, "");
            const detail = await withTimeout(
              getSource("aniwatch").getDetail(cleanSlug),
              4500,
              "aniwatch.subEngDetail",
            );
            const targetEp =
              detail.episodes.find((e) => e.number === episodeNumber) ||
              detail.episodes.find((e) => {
                const match =
                  e.title.match(/(?:episode|eps|ep)\s*(\d+)/i) || e.title.match(/\b(\d+)\b/);
                return match ? parseInt(match[1], 10) === episodeNumber : false;
              }) ||
              (detail.episodes.length === 1 ? detail.episodes[0] : null);

            if (targetEp) {
              const epSlug = targetEp.id.replace(/^aw_ep_/, "");
              const epStream = await withTimeout(
                getSource("aniwatch").getStream(epSlug),
                4000,
                "aniwatch.subEngStream",
              );
              if (epStream && epStream.servers.length > 0) {
                for (const s of epStream.servers) {
                  addServer({
                    name: `[SUB ENG] ${s.name}`,
                    quality: s.quality || "Auto",
                    ref: s.ref,
                    measured: s.measured,
                  });
                }
                break;
              }
            }
          }
        }
      } catch {
        // continue
      }
    }

    });

    // Sumber Sub Indo lain (Gomunime/Nimegami/NontonAnimeID/Stucknime)
    // juga dicoba: dulu cross-source hanya 4 sumber sehingga judul
    // yang server utamanya mati (Aishiteru Ep 6 yourdesu+kota) tidak
    // pernah menemukan pengganti dari sumber lain yang sebenarnya ada.
    for (const sourceId of ["anoboy", "animasu", "gomunime", "nimegami", "nontonanimeid", "stucknime"] as const) {
      crossJobs.push(async () => {
        const source = getSource(sourceId);
        for (const term of dedupeTerms.slice(0, 3)) {
          try {
            const res = await withTimeout(source.search(term, 1), 4000, `${sourceId}.crossSearch`);
            const candidate =
              res?.items.find((item) => normalizeLoose(item.title) === targetNormalized) ||
              res?.items.find((item) => stripSeasonWords(normalizeLoose(item.title)) === targetCore) ||
              res?.items.find((item) => matchesTarget(item.title));
            if (!candidate) continue;
            const detail = await withTimeout(
              source.getDetail(candidate.id.replace(/^[a-z]+_/, "")),
              4500,
              `${sourceId}.crossDetail`,
            );
            const targetEp =
              detail.episodes.find((e) => e.number === episodeNumber) ||
              detail.episodes.find((e) => {
                const match = e.title.match(/(?:episode|eps|ep)\s*(\d+)/i) || e.title.match(/\b(\d+)\b/);
                return match ? parseInt(match[1], 10) === episodeNumber : false;
              });
            if (!targetEp) continue;
            const epStream = await withTimeout(
              source.getStream(targetEp.id.replace(/^[a-z]+_ep_/, "")),
              4000,
              `${sourceId}.crossStream`,
            );
            if (epStream?.servers.length) {
              for (const srv of epStream.servers) {
                addServer({ name: `[SUB INDO] ${srv.name}`, quality: srv.quality || "Auto", ref: srv.ref, measured: srv.measured });
              }
              break;
            }
          } catch { /* lanjut istilah/sumber berikutnya */ }
        }
      });
    }
    // Sekuensial + early-exit: empat sumber paralel masing-masing
    // search+detail+stream membakar subrequest/CPU Worker sampai
    // error 1102 saat beberapa penonton membuka episode bersamaan
    // (terbukti sapuan katalog 18 Des 2026). Berhenti begitu ada
    // server Sub Indo terbukti (Direct/proxy/embed ringan).
    const hasProvenSubIndo = () =>
      servers.some((srv) => {
        if (srv.ref.kind !== "url") return false;
        const u = srv.ref.url.toLowerCase();
        if (u.includes("probe=slow") || isKnownBrokenEmbedUrl(u)) return false;
        if (isNhProbeBrokenUrl(u) || u.includes("kotakanimeid.link")) return false;
        if (u.includes("vidhide")) return false;
        // Berkas browser-direct (yourdesu) tidak terbukti dari Worker:
        // browser datacenter bisa ditolak, jadi ia tidak boleh
        // menghentikan pencarian cadangan Sub Eng.
        if (isBrowserDirectUrl(u)) return false;
        return (
          srv.name.includes("[SUB INDO]") &&
          (u.includes("/api/stream-proxy") ||
            u.includes("/api/embed-proxy") ||
            u.includes("blogger.com/video.g") ||
            u.includes("halahgan.com") ||
            /\.(mp4|m3u8)(\?|$)/i.test(u))
        );
      });
    const hasSubEngBackup = () =>
      servers.some(
        (srv) =>
          srv.name.includes("[SUB ENG]") &&
          srv.ref.kind === "url" &&
          !isKnownBrokenEmbedUrl(srv.ref.url.toLowerCase()),
      );
    // Aniwatch (cadangan Sub Eng MegaPlay/TryEmbed) dicoba kedua,
    // bukan keempat: urutan lama NN -> AnimeIn -> Samehadaku ->
    // Aniwatch membuat tenggat augment habis / early-exit berhenti
    // sebelum MegaPlay sempat masuk daftar failover.
    // Anoboy (extra pertama) dicoba ketiga: embed Blogger-nya
    // framing diizinkan dan memutar Sub Indo di dalam situs,
    // jadi judul yang jalur Sub Indo utamanya rusak tidak boleh
    // kehabisan tenggat augment sebelum Anoboy sempat dicoba.
    // Anoboy dicoba kedua, sebelum Aniwatch: job Aniwatch
    // (search+detail+stream+probe) bisa menghabiskan tenggat
    // augment 12 detik sehingga Anoboy tidak pernah masuk daftar
    // (Aishiteru Ep12 lokal: 10 server tanpa Anoboy). Anoboy
    // cepat dan Sub Indo; cadangan Sub Eng Aniwatch sesudahnya
    // tetap di dalam tenggat yang sama.
    // AnimeIn dicoba sebelum Aniwatch/early-exit: ia sumber label
    // 1080p Sub Indo, urutan lama berhenti sebelum AnimeIn sempat
    // dicoba sehingga 1080p tidak pernah masuk daftar.
    // Animasu (API Nexadev, extra kedua) dicoba sesudah Anoboy,
    // sebelum AnimeIn/Aniwatch: server Sub Indo Blogger/VidHide/
    // MEGA/Desustream/Abyss-nya harus masuk daftar semua server,
    // bukan terpotong early-exit (permintaan user 24 Des 2026).
    // Aniwatch TIDAK antre di belakang rantai Sub Indo: Animasu
    // (API ~2-3 dtk per panggilan search+detail+stream) plus
    // Anoboy/AnimeIn sekuensial menghabiskan tenggat augment
    // 12 dtk sebelum Aniwatch sempat mulai, sehingga MegaPlay/
    // TryEmbed Sub Eng hilang dari daftar (Aishiteru Ep12:
    // Semua Server hanya 8, Animasu 6 masuk, Sub Eng lenyap).
    // Job Sub Eng jalan PARALEL dengan rantai Sub Indo (dua
    // rantai, bukan empat paralel yang dulu memicu 1102), jadi
    // cadangan Sub Eng dan server Animasu sama-sama masuk
    // sebelum tenggat, bukan saling mengorbankan.
    const orderedJobs = [
      crossJobs[0],
      crossJobs[4],
      crossJobs[5],
      crossJobs[1],
      crossJobs[2],
      ...crossJobs.slice(6),
    ].filter(Boolean);
    let aniwatchTried = false;
    let anoboyTried = false;
    let animasuTried = false;
    let animeinTried = false;
    // Probe+merge aman konkurensi: server yang ditambahkan rantai
    // paralel selama probe berjalan tidak boleh tertimpa splice.
    const pruneAndMerge = async () => {
      const snapshot = [...servers];
      const pruned = await pruneDeadDirectServers(snapshot);
      const addedDuring = servers.filter((srv) => !snapshot.includes(srv));
      const merged = [...pruned];
      for (const srv of addedDuring) {
        if (!merged.some((m) => m.name === srv.name && m.quality === srv.quality)) merged.push(srv);
      }
      servers.splice(0, servers.length, ...merged);
      if (partial) partial.splice(0, partial.length, ...merged);
    };
    const aniwatchJob = crossJobs[3];
    const aniwatchPromise = (async () => {
      try {
        if (aniwatchJob) await aniwatchJob();
      } catch {
        // Aniwatch gagal: cadangan memang tidak ada dari jalur ini
      } finally {
        aniwatchTried = true;
      }
    })();
    for (let jobIndex = 0; jobIndex < orderedJobs.length; jobIndex++) {
      // Berhenti hanya bila Sub Indo terbukti DAN cadangan Sub Eng
      // sudah ada (atau Aniwatch sudah dicoba dan memang tidak ada)
      // DAN Anoboy sudah dicoba: daftar server harus menampilkan
      // semua server yang tersedia, termasuk cadangan Sub Indo
      // Anoboy Blogger, bukan berhenti di Direct+MegaPlay saja
      // (Aishiteru Ep9: Direct gagal di HP user, failover jatuh
      // ke Sub Eng padahal Anoboy punya Sub Indo-nya).
      // Sub Eng tidak lagi syarat break di sini: job Aniwatch
      // paralel ditunggu sesudah loop, jadi rantai Sub Indo tidak
      // perlu lanjut ke sumber ekstra hanya untuk menunggu dia.
      if (hasProvenSubIndo() && anoboyTried && animasuTried && animeinTried) break;
      // Sub Indo embed belum terbukti saja (kotakanimeid halaman
      // proses dari Samehadaku) TIDAK menghentikan pencarian:
      // dulu break di sini membuat Direct Sub Indo dari sumber
      // berikutnya tidak pernah dicari dan hasil parsial ter-cache
      // (Aishiteru Ep8: 9 server, default modal proses). Lanjut
      // sampai Sub Indo terbukti atau semua sumber dicoba.
      try {
        await orderedJobs[jobIndex]();
        if (jobIndex === 1) anoboyTried = true;
        if (jobIndex === 2) animasuTried = true;
        if (jobIndex === 3) animeinTried = true;
        // Probe server yang baru ditemukan sebelum early-exit:
        // sumber pertama bisa mengembalikan berkas lambat/mati yang
        // sama (Aishiteru Ep 6 yourdesu) dan tanpa probe ia dihitung
        // terbukti sehingga cadangan tidak pernah dicoba.
        await pruneAndMerge();
      } catch {
        if (jobIndex === 1) anoboyTried = true;
        if (jobIndex === 2) animasuTried = true;
        if (jobIndex === 3) animeinTried = true;
        // sumber gagal: lanjut sumber berikutnya
      }
    }
    // Rantai Sub Indo selesai/early-exit: tunggu job Sub Eng
    // paralelnya juga, kalau tidak MegaPlay/TryEmbed yang sedang
    // dalam perjalanan ikut terbuang dari daftar akhir/cache.
    // Tenggat augment di pemanggil tetap membatasi waktu tunggu
    // user dan memakai hasil parsial; penyelesaian di latar
    // mengisi cache daftar lengkap untuk muatan berikutnya.
    await aniwatchPromise;
    await pruneAndMerge().catch(() => {});
    return servers;
  } catch {
    return [];
  }
}

/**
 * Buang server Direct MP4 yang berkasnya terbukti mati (404/410).
 * Kasus Jujutsu Kaisen Ep 1: satu-satunya server adalah embed blogspot
 * multi berisi MP4 mystorageindo yang keduanya 404; karena berlabel
 * Sub Indo + embed-proxy, ia dianggap "terbukti" sehingga cross-source
 * tidak pernah jalan dan player berhenti di server mati. Probe Range
 * kecil paralel; status lain (403/timeout/429) TIDAK dibuang karena bisa
 * hanya blokir vantage Worker. Setelah dibuang, keputusan augment di
 * bawah melihat keadaan sebenarnya dan mencari server lintas sumber.
 */
// Mirror kotakanimeid berpindah host tanpa pemberitahuan: s1/s2
// membalas 404 untuk semua vid sementara s3 melayani player yang
// sama (terbukti Aishiteru Ep5-11 + Hell Mode Ep1, 20 Des 2026),
// dan Samehadaku masih menanam host lama yang mati. Iframe halaman
// 404 tetap memicu onLoad sehingga failover tidak pernah jalan.
// Probe host kandidat dari Worker (s3 menjawab 200 bahkan dari IP
// datacenter) dan tulis ulang embed ke host yang hidup; hasil
// probe di-cache sebentar per isolate agar tidak membakar
// subrequest tiap episode.
let kotaAliveHost: { host: string; at: number } | null = null;
async function normalizeKotakanimeidHosts(servers: SourceServer[]): Promise<SourceServer[]> {
  const hasKota = servers.some(
    (s) => s.ref.kind === "url" && /s\d+\.kotakanimeid\.link\/video-embed/i.test(s.ref.url),
  );
  if (!hasKota) return servers;
  const sample = servers.find(
    (s) => s.ref.kind === "url" && /s\d+\.kotakanimeid\.link\/video-embed/i.test(s.ref.url),
  );
  if (!sample || sample.ref.kind !== "url") return servers;
  // Sudah di host hidup terakhir: tidak perlu probe host lagi,
  // tetapi isi halaman tetap harus diperiksa (halaman proses).
  if (/s3\.kotakanimeid\.link/i.test(sample.ref.url)) {
    return probeKotakanimeidProcessing(servers);
  }
  let alive = kotaAliveHost && Date.now() - kotaAliveHost.at < 10 * 60_000 ? kotaAliveHost.host : null;
  if (!alive) {
    for (const host of ["s3.kotakanimeid.link", "s4.kotakanimeid.link", "s2.kotakanimeid.link", "s1.kotakanimeid.link"]) {
      try {
        const probeUrl = sample.ref.url.replace(/s\d+\.kotakanimeid\.link/i, host);
        const res = await fetch(probeUrl, {
          method: "HEAD",
          headers: { "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(4000),
          redirect: "follow",
        });
        if (res.ok) {
          alive = host;
          break;
        }
      } catch {
        // host kandidat tidak menjawab: coba berikutnya
      }
    }
    if (alive) kotaAliveHost = { host: alive, at: Date.now() };
  }
  const rewritten = !alive
    ? servers
    : servers.map((s) =>
        s.ref.kind === "url" && /s\d+\.kotakanimeid\.link\/video-embed/i.test(s.ref.url)
          ? { ...s, ref: { kind: "url" as const, url: s.ref.url.replace(/s\d+\.kotakanimeid\.link/i, alive!) } }
          : s,
      );
  return probeKotakanimeidProcessing(rewritten);
}

// Periksa isi halaman embed kotakanimeid: file yang belum siap
// dilayani halaman 200 berisi SweetAlert "Sedang Diproses
// Server!" (blank.mp4), bukan player. Probe GET singkat, hasil
// per vid di-cache 5 menit per isolate. Terbukti halaman proses
// -> tandai URL + label jujur agar bobot/failover mendemosinya
// di bawah server memutar; probe gagal/timeout tidak menandai
// apa pun (vantage Worker tidak tahu).
const kotaProcessingCache = new Map<string, { processing: boolean; at: number }>();
async function probeKotakanimeidProcessing(servers: SourceServer[]): Promise<SourceServer[]> {
  const targets = servers.filter(
    (s) =>
      s.ref.kind === "url" &&
      /kotakanimeid\.link\/video-embed/i.test(s.ref.url) &&
      !isProcessingEmbedUrl(s.ref.url),
  );
  if (targets.length === 0) return servers;
  const processingUrls = new Set<string>();
  await Promise.all(
    targets.slice(0, 3).map(async (s) => {
      if (s.ref.kind !== "url") return;
      const url = s.ref.url;
      const cachedProbe = kotaProcessingCache.get(url);
      if (cachedProbe && Date.now() - cachedProbe.at < 5 * 60_000) {
        if (cachedProbe.processing) processingUrls.add(url);
        return;
      }
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(4000),
          redirect: "follow",
        });
        if (!res.ok) return;
        const body = await res.text();
        const processing = /Sedang Diproses Server/i.test(body);
        kotaProcessingCache.set(url, { processing, at: Date.now() });
        if (processing) processingUrls.add(url);
      } catch {
        // probe gagal: jangan tandai, browser user mungkin bisa
      }
    }),
  );
  if (processingUrls.size === 0) return servers;
  return servers.map((s) => {
    if (s.ref.kind !== "url" || !processingUrls.has(s.ref.url)) return s;
    const url = `${s.ref.url}${s.ref.url.includes("?") ? "&" : "?"}nhprobe=processing`;
    const name = /diproses/i.test(s.name) ? s.name : `${s.name} (Sedang Diproses)`;
    return { ...s, name, ref: { kind: "url" as const, url } };
  });
}

// Probe header framing embed yang dimuat iframe langsung dari
// browser user (embed sumber, kotakanimeid, xtwap): bila host
// melarang framing lintas-origin, iframe kita ditolak browser
// dan halaman error-nya tetap memicu onLoad sehingga failover
// tidak jalan. Kebijakan framing adalah per host, jadi hasil
// di-cache 10 menit per host agar tidak membakar subrequest.
// Probe gagal/timeout tidak menandai apa pun.
const framePolicyCache = new Map<string, { blocked: boolean; at: number }>();
// URL embed asli di balik wrapper /api/embed-proxy?url=... :
// probe menilai embed-nya, bukan wrapper kita.
function embedProbeUrl(raw: string): string {
  try {
    const u = new URL(raw, "https://nimehub.my.id");
    if (u.pathname === "/api/embed-proxy" || u.pathname === "/api/blogger-proxy") {
      return u.searchParams.get("url") || raw;
    }
  } catch { /* abaikan */ }
  return raw;
}
function isDirectIframeEmbedUrl(url: string): boolean {
  return /kotakanimeid\.link\/video-embed|xtwap\.top|(?:nontonanime\.id|yoredaze\.com)\/stream\/|yoredesu\.blogspot\.com/i.test(url);
}
async function probeDirectEmbedFraming(servers: SourceServer[]): Promise<SourceServer[]> {
  const targets = servers.filter(
    (s) => s.ref.kind === "url" && isDirectIframeEmbedUrl(embedProbeUrl(s.ref.url)) && !isFrameBlockedEmbedUrl(s.ref.url),
  );
  if (targets.length === 0) return servers;
  const blockedUrls = new Set<string>();
  const hosts = new Map<string, string>();
  for (const s of targets) {
    if (s.ref.kind !== "url") continue;
    try {
      const probeUrl = embedProbeUrl(s.ref.url);
      const host = new URL(probeUrl).hostname.toLowerCase();
      if (!hosts.has(host)) hosts.set(host, probeUrl);
    } catch { /* abaikan */ }
  }
  await Promise.all(
    [...hosts.entries()].slice(0, 3).map(async ([host, sampleUrl]) => {
      const cachedPolicy = framePolicyCache.get(host);
      if (cachedPolicy && Date.now() - cachedPolicy.at < 10 * 60_000) {
        if (cachedPolicy.blocked) {
          for (const s of targets) {
            if (s.ref.kind === "url" && new URL(embedProbeUrl(s.ref.url)).hostname.toLowerCase() === host) blockedUrls.add(s.ref.url);
          }
        }
        return;
      }
      try {
        let res = await fetch(sampleUrl, {
          method: "HEAD",
          headers: { "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(4000),
          redirect: "follow",
        });
        if (res.status === 405 || res.status === 501) {
          res = await fetch(sampleUrl, {
            headers: { "User-Agent": BROWSER_UA },
            signal: AbortSignal.timeout(4000),
            redirect: "follow",
          });
          await res.body?.cancel().catch(() => {});
        }
        const xfo = (res.headers.get("x-frame-options") || "").toLowerCase();
        const csp = (res.headers.get("content-security-policy") || "").toLowerCase();
        const ancestors = csp.match(/frame-ancestors([^;,]*)/)?.[1] ?? "";
        const ancestorsAllowUs =
          ancestors.includes("*") || ancestors.includes("nimehub.my.id") || /(^|\s)https:(\s|$)/.test(ancestors);
        const blocked =
          xfo.includes("deny") ||
          xfo.includes("sameorigin") ||
          (ancestors.trim().length > 0 && !ancestorsAllowUs);
        framePolicyCache.set(host, { blocked, at: Date.now() });
        if (blocked) {
          for (const s of targets) {
            if (s.ref.kind === "url" && new URL(embedProbeUrl(s.ref.url)).hostname.toLowerCase() === host) blockedUrls.add(s.ref.url);
          }
        }
      } catch {
        framePolicyCache.set(host, { blocked: false, at: Date.now() - 10 * 60_000 + 90_000 });
      }
    }),
  );
  if (blockedUrls.size === 0) return servers;
  return servers.map((s) => {
    if (s.ref.kind !== "url" || !blockedUrls.has(s.ref.url)) return s;
    const url = `${s.ref.url}${s.ref.url.includes("?") ? "&" : "?"}nhprobe=frameblocked`;
    const name = /tidak bisa ditampilkan/i.test(s.name) ? s.name : `${s.name} (Tidak Bisa Ditampilkan)`;
    return { ...s, name, ref: { kind: "url" as const, url } };
  });
}

// Probe isi/status halaman embed yang dimuat iframe langsung
// (embed sumber nontonanime/yoredaze, yoredesu blogspot, xtwap):
// peringkat terbukti tidak boleh diberikan hanya dari label
// "Embed Sumber". Halaman yang membalas 404/410, atau 200 berisi
// halaman error sumber (judul 404/"Nyasar", tanpa <video>),
// ditandai nhprobe=embederror + label "(Server Error)" dan
// didemosi di bawah Direct/Blogger terbukti. Status 403/451/429/
// 5xx/timeout dari IP datacenter TIDAK menandai apa pun: host
// bisa menolak Worker tetapi melayani browser user. Hasil per
// URL di-cache 5 menit per isolate; maks 6 target terprioritas agar tidak
// membakar subrequest Worker (error 1102).
const embedContentCache = new Map<string, { error: boolean; at: number }>();
async function probeDirectEmbedContent(servers: SourceServer[]): Promise<SourceServer[]> {
  // Prioritas target: host yang terbukti bisa mati permanen /
  // error per berkas (VidHide, Abyss, Morencius, Desustream)
  // diprobe lebih dulu agar tidak lolos hanya karena urutan
  // daftar; batas dinaikkan 3 -> 6 target paralel (cache per
  // URL 5 menit menjaga subrequest Worker).
  const probePriority = (url: string) =>
    /vidhide/i.test(url) ? 0 : /abyssplayer|morencius/i.test(url) ? 1 : /desustream/i.test(url) ? 2 : 3;
  const targets = servers
    .filter(
      (s) =>
        s.ref.kind === "url" &&
        (isDirectIframeEmbedUrl(embedProbeUrl(s.ref.url)) ||
          /vidhide|desustream|abyssplayer|morencius/i.test(embedProbeUrl(s.ref.url))) &&
        !/kotakanimeid\.link/i.test(embedProbeUrl(s.ref.url)) &&
        !isEmbedErrorUrl(s.ref.url) &&
        !isFrameBlockedEmbedUrl(s.ref.url),
    )
    .sort((a, b) =>
      a.ref.kind === "url" && b.ref.kind === "url"
        ? probePriority(embedProbeUrl(a.ref.url)) - probePriority(embedProbeUrl(b.ref.url))
        : 0,
    );
  if (targets.length === 0) return servers;
  const errorUrls = new Set<string>();
  await Promise.all(
    targets.slice(0, 6).map(async (s) => {
      if (s.ref.kind !== "url") return;
      const url = embedProbeUrl(s.ref.url);
      const cachedProbe = embedContentCache.get(url);
      if (cachedProbe && Date.now() - cachedProbe.at < 5 * 60_000) {
        if (cachedProbe.error) errorUrls.add(s.ref.url);
        return;
      }
      try {
        let res = await fetch(url, {
          headers: { "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(4000),
          redirect: "follow",
        });
        // xtwap 404 bisa sesaat (mirror berpindah): retry sekali
        // sebelum dilabeli Server Error.
        if (/xtwap\.top/i.test(url) && (res.status === 404 || res.status === 410)) {
          await res.body?.cancel().catch(() => {});
          res = await fetch(url, {
            headers: { "User-Agent": BROWSER_UA },
            signal: AbortSignal.timeout(4000),
            redirect: "follow",
          });
        }
        let error = res.status === 404 || res.status === 410;
        if (!error && res.ok) {
          // Baca terbatas: halaman error sumber bisa ~90 KB,
          // player sehat tidak perlu dibaca utuh.
          const reader = res.body?.getReader();
          let body = "";
          if (reader) {
            const decoder = new TextDecoder();
            while (body.length < 262_144) {
              const { done, value } = await reader.read();
              if (done) break;
              body += decoder.decode(value, { stream: true });
            }
            await reader.cancel().catch(() => {});
          }
          const title = body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "";
          error =
            // Teks error berkas Morencius/host sejenis tegas
            // walau halaman masih memuat tag video kosong.
            /file is no longer available|expired or has been deleted/i.test(body) ||
            (!/<video[\s>]/i.test(body) &&
              (/\b404\b/.test(title) ||
                /nyasar/i.test(title) ||
                /sedang diproses server/i.test(body) ||
                /server gagal/i.test(body)));
        } else {
          await res.body?.cancel().catch(() => {});
        }
        // Hanya hasil tegas yang di-cache: 403/timeout/5xx
        // vantage Worker tidak membuktikan apa pun.
        if (error || res.ok) embedContentCache.set(url, { error, at: Date.now() });
        else embedContentCache.set(url, { error: false, at: Date.now() - 5 * 60_000 + 90_000 });
        if (error) errorUrls.add(s.ref.url);
      } catch {
        embedContentCache.set(url, { error: false, at: Date.now() - 5 * 60_000 + 90_000 });
      }
    }),
  );
  if (errorUrls.size === 0) return servers;
  return servers.map((s) => {
    if (s.ref.kind !== "url" || !errorUrls.has(s.ref.url)) return s;
    const url = `${s.ref.url}${s.ref.url.includes("?") ? "&" : "?"}nhprobe=embederror`;
    const name = /server error/i.test(s.name) ? s.name : `${s.name} (Server Error)`;
    return { ...s, name, ref: { kind: "url" as const, url } };
  });
}


// Kualitas Blogger dari ekstraksi bersama probe=putar
// (blogger-media.server): label adalah itag tertinggi yang URL-nya
// terverifikasi melayani Range dari Worker DAN dipilih pemutar.
// Halaman sehat tanpa format terverifikasi mencabut measured lama;
// timeout/403 vantage tidak membuktikan apa pun.
async function probeBloggerQuality(servers: SourceServer[]): Promise<SourceServer[]> {
  const targets = servers
    .filter(
      (s) => s.ref.kind === "url" && /blogger\.com\/video\.g/i.test(s.ref.url),
    )
    // Cap probe diprioritaskan ke server streamable Sub Indo sehat.
    .sort(
      (a, b) =>
        Number(isServerStreamable(b)) - Number(isServerStreamable(a)) ||
        Number(isServerSubIndo(b)) - Number(isServerSubIndo(a)) ||
        qualityWeight(b.quality || "Auto") - qualityWeight(a.quality || "Auto"),
    );
  if (targets.length === 0) return servers;
  const qualityByUrl = new Map<string, string>();
  const revokedUrls = new Set<string>();
  const seen = new Set<string>();
  await Promise.all(
    targets
      .filter((s) => {
        if (s.ref.kind !== "url" || seen.has(s.ref.url)) return false;
        seen.add(s.ref.url);
        return true;
      })
      .slice(0, 6)
      .map(async (s) => {
        if (s.ref.kind !== "url") return;
        const url = s.ref.url;
        try {
          const { media, definiteEmpty } = await extractBloggerMedia(url);
          if (media?.verified) qualityByUrl.set(url, media.quality);
          else if (definiteEmpty) revokedUrls.add(url);
        } catch {
          // tidak membuktikan apa pun
        }
      }),
  );
  if (qualityByUrl.size === 0 && revokedUrls.size === 0) return servers;
  return servers.map((s) => {
    if (s.ref.kind !== "url") return s;
    if (qualityByUrl.has(s.ref.url)) {
      return { ...s, quality: qualityByUrl.get(s.ref.url)!, measured: true };
    }
    if (revokedUrls.has(s.ref.url)) return { ...s, quality: "Auto", measured: false };
    return s;
  });
}

// Kualitas Direct dari dimensi/format ASLI, bukan label sumber:
// label "720p HD" terbukti menipu (Kusuriya Ep1/13/24, One Piece
// Ep1, Bleach Ep184/366, Dandadan Ep13, Chainsaw Man Ep12 semua
// 848x480), dan manifest HLS berlabel 720p ternyata memuat varian
// 1920x1080 (Black Clover Ep170, One Piece Ep1180). Semua Direct
// MP4/HLS diukur (tkhd moov / RESOLUTION manifest), label ditimpa
// hasil ukur, cache 20 menit per URL, maks 6 target terprioritas agar
// tidak membakar subrequest. Probe gagal: label apa adanya.
const directQualityCache = new Map<string, { quality: string; at: number }>();
function heightQuality(height: number): string {
  if (height >= 1000) return "1080p";
  if (height >= 680) return "720p";
  if (height >= 440) return "480p";
  return "360p";
}
function tkhdHeightAt(buf: Uint8Array, boxStart: number, boxSize: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (boxSize < 32 || boxStart + boxSize > buf.length) return 0;
  const width = view.getUint32(boxStart + boxSize - 8) / 65536;
  const height = view.getUint32(boxStart + boxSize - 4) / 65536;
  if (width < 160 || height < 90 || width > 7680 || height > 4320) return 0;
  return height;
}
// Parse box MP4 terstruktur (moov > trak > tkhd, termasuk largesize)
// lebih dulu; scan mentah hanya cadangan untuk berkas yang struktur
// box-nya tidak terbaca dari potongan Range yang diambil.
function tkhdQuality(buf: Uint8Array): string | null {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const typeAt = (i: number) =>
    String.fromCharCode(buf[i], buf[i + 1], buf[i + 2], buf[i + 3]);
  const boxSizeAt = (i: number): { size: number; header: number } => {
    if (i + 8 > buf.length) return { size: 0, header: 8 };
    const size32 = view.getUint32(i);
    if (size32 === 1) {
      if (i + 16 > buf.length) return { size: 0, header: 16 };
      const large = Number(view.getBigUint64(i + 8));
      return { size: large, header: 16 };
    }
    if (size32 === 0) return { size: buf.length - i, header: 8 };
    return { size: size32, header: 8 };
  };
  let bestHeight = 0;
  const walk = (start: number, end: number, depth: number) => {
    let i = start;
    while (i + 8 <= Math.min(end, buf.length) && depth < 4) {
      const { size, header } = boxSizeAt(i);
      if (size < header) break;
      const type = typeAt(i + 4);
      if (type === "tkhd") {
        bestHeight = Math.max(bestHeight, tkhdHeightAt(buf, i, Math.min(size, buf.length - i)));
      } else if (type === "moov" || type === "trak" || type === "mdia") {
        walk(i + header, Math.min(i + size, buf.length), depth + 1);
      }
      i += size;
    }
  };
  walk(0, buf.length, 0);
  if (bestHeight) return heightQuality(bestHeight);
  for (let i = 4; i + 8 < buf.length; i++) {
    if (buf[i] !== 0x74 || buf[i + 1] !== 0x6b || buf[i + 2] !== 0x68 || buf[i + 3] !== 0x64) continue;
    const size = view.getUint32(i - 4);
    bestHeight = Math.max(bestHeight, tkhdHeightAt(buf, i - 4, size));
  }
  return bestHeight ? heightQuality(bestHeight) : null;
}
async function probeDirectMp4Quality(servers: SourceServer[]): Promise<SourceServer[]> {
  const seenTargets = new Set<string>();
  // Cap probe diprioritaskan: streamable Sub Indo sehat dulu,
  // lalu HLS (manifest bisa memuat 1080p di balik label 720p),
  // YourUpload, lalu MP4 berlabel tertinggi. Paralel + cache
  // 20 menit per URL agar kecepatan tidak dikorbankan.
  const targetPriority = (s: SourceServer): number => {
    if (s.ref.kind !== "url") return 9;
    const target = underlyingMediaUrl(s.ref.url);
    if (/\.m3u8(\?|$)/i.test(target)) return 0;
    if (/yourupload\.com/i.test(s.ref.url)) return 1;
    return 2;
  };
  const healthy = (s: SourceServer) =>
    s.ref.kind === "url" && !isNhProbeBrokenUrl(s.ref.url) && !s.ref.url.includes("probe=slow");
  const targets = servers
    .filter((s) => {
      if (s.ref.kind !== "url" || /yourdesu\.my\.id/i.test(s.ref.url)) return false;
      if (/yourupload\.com/i.test(s.ref.url)) {
        if (seenTargets.has(s.ref.url)) return false;
        seenTargets.add(s.ref.url);
        return true;
      }
      const target = underlyingMediaUrl(s.ref.url);
      if (!/\.(mp4|m3u8)(\?|$)/i.test(target) || seenTargets.has(target)) return false;
      seenTargets.add(target);
      return true;
    })
    .sort(
      (a, b) =>
        Number(isServerStreamable(b) && healthy(b)) - Number(isServerStreamable(a) && healthy(a)) ||
        Number(isServerSubIndo(b)) - Number(isServerSubIndo(a)) ||
        targetPriority(a) - targetPriority(b) ||
        qualityWeight(b.quality || "Auto") - qualityWeight(a.quality || "Auto"),
    )
    .slice(0, 8);
  if (targets.length === 0) return servers;
  const qualityByUrl = new Map<string, string>();
  const revokedTargets = new Set<string>();
  await Promise.all(
    targets.map(async (s) => {
      if (s.ref.kind !== "url") return;
      let target = underlyingMediaUrl(s.ref.url);
      if (/yourupload\.com/i.test(s.ref.url)) {
        const extracted = await extractDirectStreamUrl(s.ref.url).catch(() => null);
        if (!extracted) return;
        target = underlyingMediaUrl(extracted);
      }
      const hit = directQualityCache.get(target);
      if (hit && Date.now() - hit.at < 20 * 60_000) {
        if (hit.quality) qualityByUrl.set(s.ref.url, hit.quality);
        return;
      }
      let referer = /vidcache\.net/i.test(target)
        ? "https://www.yourupload.com/"
        : "https://nontonanime.id/";
      try {
        referer = new URL(s.ref.url, "https://nimehub.my.id").searchParams.get("ref") || referer;
      } catch { /* abaikan */ }
      try {
        assertPublicHttpUrl(target);
        let quality: string | null = null;
        let definiteFail = false;
        if (/\.m3u8(\?|$)/i.test(target)) {
          const res = await fetch(target, {
            headers: { Referer: referer, "User-Agent": BROWSER_UA },
            signal: AbortSignal.timeout(4000),
            redirect: "follow",
          });
          if (res.ok) {
            const manifest = (await res.text()).slice(0, 262_144);
            // Label HLS hanya dari varian playlist terverifikasi:
            // RESOLUTION pada EXT-X-STREAM-INF (path ".../1080p/..."
            // bukan bukti dan tidak dipakai lagi), lalu playlist
            // varian tertinggi benar-benar diambil. Varian yang
            // tegas 404/410/kosong turun ke varian berikutnya;
            // 403/429/timeout vantage Worker tidak membatalkan
            // RESOLUTION yang manifest nyatakan.
            const lines = manifest.split(/\r?\n/);
            const variants: Array<{ height: number; bandwidth: number; uri: string }> = [];
            for (let i = 0; i < lines.length; i++) {
              if (!lines[i].startsWith("#EXT-X-STREAM-INF")) continue;
              const height = Number(lines[i].match(/RESOLUTION=\d+x(\d+)/i)?.[1] ?? 0);
              const bandwidth = Number(lines[i].match(/BANDWIDTH=(\d+)/i)?.[1] ?? 0);
              const uri = (lines[i + 1] || "").trim();
              if (height > 0 && uri && !uri.startsWith("#")) {
                variants.push({ height, bandwidth, uri });
              }
            }
            variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
            if (variants.length === 0) {
              // Manifest sehat tanpa RESOLUTION: tidak ada bukti
              // angka kualitas, measured lama dicabut.
              definiteFail = manifest.includes("#EXTM3U");
            }
            for (const variant of variants) {
              let variantUrl: string;
              try {
                variantUrl = new URL(variant.uri, target).toString();
                assertPublicHttpUrl(variantUrl);
              } catch {
                continue;
              }
              try {
                const vres = await fetch(variantUrl, {
                  headers: { Referer: referer, "User-Agent": BROWSER_UA },
                  signal: AbortSignal.timeout(3000),
                  redirect: "follow",
                });
                if (vres.ok) {
                  const vtext = (await vres.text()).slice(0, 65_536);
                  if (vtext.includes("#EXTM3U") && /#EXTINF|\.ts|\.m4s/i.test(vtext)) {
                    quality = heightQuality(variant.height);
                    break;
                  }
                  continue;
                }
                await vres.body?.cancel().catch(() => {});
                if (vres.status === 404 || vres.status === 410) continue;
                quality = heightQuality(variant.height);
                break;
              } catch {
                quality = heightQuality(variant.height);
                break;
              }
            }
            if (!quality && variants.length > 0) definiteFail = true;
          } else {
            await res.body?.cancel().catch(() => {});
            if (res.status === 404 || res.status === 410) definiteFail = true;
          }
        } else {
          const head = await fetch(target, {
            headers: { Range: "bytes=0-262143", Referer: referer, "User-Agent": BROWSER_UA },
            signal: AbortSignal.timeout(4000),
            redirect: "follow",
          });
          if (!head.ok && head.status !== 206) {
            if (head.status === 404 || head.status === 410) revokedTargets.add(target);
            return;
          }
          const total = Number(head.headers.get("content-range")?.match(/\/(\d+)$/)?.[1] ?? 0);
          quality = tkhdQuality(new Uint8Array(await head.arrayBuffer()));
          if (!quality && total > 262_144) {
            const tail = await fetch(target, {
              headers: {
                Range: `bytes=${Math.max(0, total - 2_097_152)}-${total - 1}`,
                Referer: referer,
                "User-Agent": BROWSER_UA,
              },
              signal: AbortSignal.timeout(6000),
              redirect: "follow",
            });
            if (tail.ok || tail.status === 206) {
              quality = tkhdQuality(new Uint8Array(await tail.arrayBuffer()));
            }
          }
        }
        if (quality) {
          directQualityCache.set(target, { quality, at: Date.now() });
          qualityByUrl.set(s.ref.url, quality);
        } else {
          directQualityCache.set(target, { quality: "", at: Date.now() - 18 * 60_000 });
          if (definiteFail) revokedTargets.add(target);
        }
      } catch {
        directQualityCache.set(target, { quality: "", at: Date.now() - 18 * 60_000 });
      }
    }),
  );
  if (qualityByUrl.size === 0 && revokedTargets.size === 0) return servers;
  const qualityByTarget = new Map<string, string>();
  for (const [url, quality] of qualityByUrl) {
    qualityByTarget.set(underlyingMediaUrl(url), quality);
  }
  return servers.map((s) => {
    if (s.ref.kind !== "url") return s;
    const quality =
      qualityByUrl.get(s.ref.url) ?? qualityByTarget.get(underlyingMediaUrl(s.ref.url));
    if (quality) return { ...s, quality, measured: true };
    if (revokedTargets.has(underlyingMediaUrl(s.ref.url))) {
      return { ...s, quality: "Auto", measured: false };
    }
    return s;
  });
}

const rangeProbeCache = new Map<
  string,
  { dead: boolean; slow: boolean; matroska: boolean; at: number }
>();
async function pruneDeadDirectServers(serversIn: SourceServer[]): Promise<SourceServer[]> {
  const normalized = await normalizeKotakanimeidHosts(serversIn).catch(() => serversIn);
  const framed = await probeDirectEmbedFraming(normalized).catch(() => normalized);
  const contentProbed = await probeDirectEmbedContent(framed).catch(() => framed);
  const bloggerProbed = await probeBloggerQuality(contentProbed).catch(() => contentProbed);
  const servers = await probeDirectMp4Quality(bloggerProbed).catch(() => bloggerProbed);
  const targets = servers
    .map((server, index) => ({ server, index }))
    .filter(({ server }) => {
      if (server.ref.kind !== "url") return false;
      const raw = server.ref.url;
      const target = underlyingMediaUrl(raw);
      return /\.mp4(\?|$)/i.test(target);
    })
    .slice(0, 6);
  if (targets.length === 0) return servers;
  const dead = new Set<number>();
  const matroska = new Set<number>();
  const slow = new Set<number>();
  await Promise.all(
    targets.map(async ({ server, index }) => {
      if (server.ref.kind !== "url") return;
      let referer = "https://nontonanime.id/";
      try {
        const u = new URL(server.ref.url, "https://nimehub.my.id");
        referer = u.searchParams.get("ref") || referer;
      } catch { /* abaikan */ }
      const target = underlyingMediaUrl(server.ref.url);
      const memo = rangeProbeCache.get(target);
      if (memo && Date.now() - memo.at < 90_000) {
        if (memo.dead) dead.add(index);
        if (memo.slow) slow.add(index);
        if (memo.matroska) matroska.add(index);
        return;
      }
      try {
        assertPublicHttpUrl(target);
        const res = await fetch(target, {
          headers: { Range: "bytes=0-3", Referer: referer, "User-Agent": BROWSER_UA },
          signal: AbortSignal.timeout(2500),
          redirect: "follow",
        });
        // Sebagian berkas ".mp4" sebenarnya Matroska (magic EBML
        // 1A45DFA3, mis. Jujutsu Kaisen Ep 1 dari mystorageindo:
        // H.264+AAC di kontainer MKV). Disajikan sebagai video/mp4
        // player menolaknya; tandai fmt=matroska agar proxy+player
        // menyajikannya sebagai video/webm yang bisa diputar Chrome.
        try {
          const reader = res.body?.getReader();
          if (reader) {
            const first = await reader.read();
            const b = first.value;
            if (
              b &&
              b.length >= 4 &&
              b[0] === 0x1a &&
              b[1] === 0x45 &&
              b[2] === 0xdf &&
              b[3] === 0xa3
            ) {
              matroska.add(index);
            }
            await reader.cancel();
          }
        } catch {
          // abaikan
        }
        if (res.status === 404 || res.status === 410) dead.add(index);
        // 403/451/429 dari probe Worker bisa hanya blokir vantage
        // datacenter (pola yourdesu/kotakanimeid): bukan bukti
        // lambat/mati, jangan demosi di bawah Sub Eng.
        else if (res.status >= 500) slow.add(index);
        rangeProbeCache.set(target, {
          dead: dead.has(index),
          slow: slow.has(index),
          matroska: matroska.has(index),
          at: Date.now(),
        });
      } catch {
        // Probe Range timeout dari Worker: vantage tidak tahu
        // (host bisa menolak IP datacenter tapi hidup dari browser
        // user). Jangan demosi; negative-cache 90 dtk agar probe
        // yang sama tidak diulang tiap tahap.
        rangeProbeCache.set(target, { dead: false, slow: false, matroska: false, at: Date.now() });
      }
    }),
  );
  if (dead.size === 0 && matroska.size === 0 && slow.size === 0) return servers;
  return servers.flatMap((server, index) => {
    if (dead.has(index)) return [];
    if (server.ref.kind !== "url") return [server];
    let url = server.ref.url;
    if (matroska.has(index) && url.startsWith("/api/stream-proxy") && !url.includes("fmt=matroska")) {
      url = `${url}${url.includes("?") ? "&" : "?"}fmt=matroska`;
    }
    if (slow.has(index) && (url.startsWith("/api/stream-proxy") || url.startsWith("/api/embed-proxy")) && !url.includes("probe=slow")) {
      // Host berkas penolak IP datacenter (yourdesu.my.id: probe Worker
      // 403 "token basi" tetapi browser user memutarnya seperti tab
      // baru): jangan tandai lambat dan jangan lewat proxy — sajikan
      // berkas aslinya agar browser user yang memuat di dalam player.
      const rawTarget = underlyingMediaUrl(url);
      if (/yourdesu\.my\.id/i.test(rawTarget)) {
        url = rawTarget;
      } else {
        url = `${url}${url.includes("?") ? "&" : "?"}probe=slow`;
      }
    }
    return url === server.ref.url ? [server] : [{ ...server, ref: { kind: "url" as const, url } }];
  });
}


// Cross-source persisten D1: hasil lengkap segar 10 mnt, stale
// disajikan sambil refresh latar; hasil tanpa Sub Eng (parsial)
// negative-cache 3 mnt supaya tidak dicari ulang tiap muat,
// tetapi tidak membeku 30 mnt seperti cache lama.
const crossRefreshInFlight = new Map<string, Promise<SourceServer[]>>();
// Hasil parsial tidak boleh menimpa hasil lengkap yang masih muda:
// skor kelengkapan = cacheable (Sub Eng + Sub Indo terbukti) dan
// jumlah server. stored_at D1 menentukan umur yang dilindungi.
async function writeCrossCache(key: string, value: SourceServer[]): Promise<void> {
  const existing = await readD1Cache<SourceServer[]>(`xsrc:${key}`).catch(() => null);
  if (
    existing &&
    Array.isArray(existing.value) &&
    Date.now() - existing.storedAt < 30 * MIN &&
    crossResultCacheable(existing.value) &&
    (!crossResultCacheable(value) || value.length < existing.value.length)
  ) {
    return;
  }
  await writeD1Cache(
    `xsrc:${key}`,
    honestServers(value),
    crossResultCacheable(value) ? 10 * MIN : 3 * MIN,
  );
}
async function crossCached(
  key: string,
  loader: () => Promise<SourceServer[]>,
): Promise<SourceServer[]> {
  const d1 = await readD1Cache<SourceServer[]>(`xsrc:${key}`).catch(() => null);
  const now = Date.now();
  if (d1 && Array.isArray(d1.value)) {
    // Validasi/honest ulang saat baca: measured lama dari cache
    // tidak disajikan mentah (nama disanitasi, embed langsung Auto).
    const honest = honestServers(cloneCacheValue(d1.value));
    if (d1.expiresAt > now) return honest;
    if (now - d1.expiresAt < 30 * MIN && d1.value.length > 0) {
      if (!crossRefreshInFlight.has(key)) {
        const refresh = loader()
          .then(async (value) => {
            await writeCrossCache(key, value);
            return value;
          })
          .catch(() => d1.value)
          .finally(() => crossRefreshInFlight.delete(key));
        crossRefreshInFlight.set(key, refresh);
        backgroundRefresh(refresh);
      }
      return honest;
    }
  }
  const value = await cached(key, 30 * MIN, loader, {
    staleMs: 60 * MIN,
    persistent: true,
    shouldCache: ((v: SourceServer[]) => crossResultCacheable(v)) as never,
  });
  backgroundRefresh(writeCrossCache(key, value));
  return honestServers(cloneCacheValue(value));
}

async function buildStreamResult(
  stream: SourceStream,
  episodeId: string,
): Promise<StreamResult> {
  const sortedServers = [...stream.servers].sort(
    (a, b) => serverPreferenceWeight(b, stream.id) - serverPreferenceWeight(a, stream.id),
  );
  const preferredServer = sortedServers.find(isServerStreamable);
  const embedUrl =
    preferredServer && preferredServer.ref.kind === "url" ? preferredServer.ref.url : null;
  const directUrl = embedUrl
    ? await Promise.race([
        extractDirectStreamUrl(embedUrl).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), 1500)),
      ])
    : null;
  return {
    title: stream.title,
    animeId: stream.animeId,
    episodeId,
    releaseTime: formatReleaseDate(stream.releaseTime),
    defaultStreamingUrl: directUrl || embedUrl,
    defaultServerId: preferredServer ? encodeServerRef(preferredServer.ref) : null,
    directUrl,
    embedUrl,
    hasPrevEpisode: Boolean(stream.prevEpisodeId),
    prevEpisodeId: stream.prevEpisodeId,
    hasNextEpisode: Boolean(stream.nextEpisodeId),
    nextEpisodeId: stream.nextEpisodeId,
    servers: { qualities: groupServers({ ...stream, servers: honestServers(stream.servers) }) },
    info: {
      genreList: (seedGenresById.get(stream.animeId ?? "") ??
        seedGenresByKey.get(normalizeTitle(stream.title.replace(/\s*(?:episode|ep)\s*\d+.*$/i, ""))) ?? [])
        .map((g) => ({ title: g, genreId: g.toLowerCase().replace(/\s+/g, "-") })),
      episodeList: [],
    },
    downloads: (stream.downloads || []).map((dl) => ({
      // Label unduhan sumber belum terukur: jangan tampilkan
      // angka kualitasnya sebagai fakta.
      quality: honestDownloadQuality(dl.quality),
      size: dl.size || null,
      urls: dl.urls || (dl as unknown as { serverList: typeof dl.urls }).serverList || [],
    })),
  };
}

async function getStreamFresh(episodeId: string): Promise<StreamResult> {
  let parsed = parseId(episodeId);
  if (!parsed || parsed.kind !== "episode") {
    if (parsed) {
      parsed = { ...parsed, kind: "episode" };
    } else {
      parsed = { source: "nimegami", slug: episodeId, kind: "episode" };
    }
  }

  let stream: SourceStream | null = null;
  try {
    stream = await cached(`stream2:${episodeId}`, 3 * MIN, async () => {
      const primary = await withTimeout(
        getSource(parsed.source).getStream(parsed.slug),
        12000,
        `${parsed.source}.stream`,
      );
      // Stream tanpa server TIDAK boleh masuk cache 3 menit: dulu hasil
      // kosong (parser mirror) ter-cache dan pemutar spinner selamanya
      // tanpa tombol Play. Lempar agar jalur cross-source mengambil alih.
      if (!primary.servers || primary.servers.length === 0) {
        throw new Error(`Server streaming kosong dari ${parsed.source}`);
      }
      return primary;
    }, { staleMs: 10 * MIN, persistent: true });
  } catch (err) {
    // If the provider fails or 404s, resolve via cross-provider search
    const slugInfo = extractTitleAndEpisodeFromSlug(parsed.slug);
    const epNumMatch =
      parsed.slug.match(/(?:-episode-|-ep-|-)(\d+)(?:-[a-z0-9]+)?$/i) ??
      parsed.slug.match(/-(\d+)-/) ??
      parsed.slug.match(/-(\d+)$/);
    const epNumber = epNumMatch ? parseInt(epNumMatch[1], 10) : slugInfo.episodeNumber || 1;
    const cleanTitle = slugInfo.cleanTitle || parsed.slug.replace(/[-_]+/g, " ");

    const altPartial: SourceServer[] = [];
    const altServers = await Promise.race([
      crossCached(`xsrc16:${normalizeTitle(cleanTitle)}:${epNumber}`, () =>
        findCrossSourceAlternativeServers(cleanTitle, epNumber, parsed.slug, altPartial),
      ),
      new Promise<SourceServer[]>((r) => setTimeout(() => r([...altPartial]), 10000)),
    ]);
    if (altServers.length > 0) {
      stream = {
        id: episodeId,
        animeId: `aw_${parsed.slug.replace(/-(?:episode|eps?)-?\d+.*$/i, "").replace(/-[a-z0-9]+$/i, "")}`,
        title: `${cleanTitle.toUpperCase()} Episode ${epNumber}`,
        releaseTime: null,
        servers: altServers,
        downloads: [],
        prevEpisodeId:
          epNumber > 1 ? `${parsed.slug.replace(/-\d+.*$/, "")}-${epNumber - 1}` : null,
        nextEpisodeId: `${parsed.slug.replace(/-\d+.*$/, "")}-${epNumber + 1}`,
      };
    } else {
      throw err;
    }
  }

  stream = cloneCacheValue(stream);
  // Buang dulu server Direct yang berkasnya terbukti mati, supaya
  // keputusan augment di bawah tidak tertipu label Sub Indo server mati.
  try {
    const pruned = await pruneDeadDirectServers(stream.servers);
    if (pruned !== stream.servers) {
      stream = { ...stream, servers: pruned };
    }
  } catch {
    // probe gagal total: lanjut dengan daftar apa adanya
  }

  // Cross-augment: if stream is missing either Sub Indo or Sub Eng, fetch and merge!
  try {
    const slugInfo = extractTitleAndEpisodeFromSlug(parsed.slug);
    const epMatch =
      stream.title.match(/(?:episode|eps|ep)\s*(\d+)/i) ??
      parsed.slug.match(/(?:-episode-|-ep-|-)(\d+)/i);
    const epNumber = epMatch ? parseInt(epMatch[1], 10) : slugInfo.episodeNumber || 1;

    const hasStreamableSubIndo = stream.servers.some(
      (s) => isServerStreamable(s) && isServerSubIndo(s, stream!.id),
    );
    const hasStreamableSubEng = stream.servers.some(
      (s) => isServerStreamable(s) && !isServerSubIndo(s, stream!.id),
    );
    const hasAnyStreamable = stream.servers.some(isServerStreamable);
    const hasProvenServer = stream.servers.some((srv) => {
      if (srv.ref.kind !== "url") return true;
      const u = srv.ref.url.toLowerCase();
      // BerkasDrive/Nimegami-proxy embed TIDAK dihitung terbukti:
      // halaman streaming Nimegami timeout dari Worker dan embed
      // BerkasDrive membalas 403, jadi judul yang hanya punya server
      // itu harus memicu cross-augment mencari Direct yang memutar
      // (kasus Kusuriya Ep 1: spinner tanpa augment).
      if (u.includes("probe=slow") || isKnownBrokenEmbedUrl(u)) return false;
      if (isNhProbeBrokenUrl(u) || u.includes("vidhide")) return false;
      // yourdesu browser-direct tidak terbukti dari Worker (bisa
      // ditolak IP datacenter): augment harus diberi waktu penuh
      // mencari cadangan, bukan tenggat pendek server terbukti.
      if (isBrowserDirectUrl(u)) return false;
      return (
        u.includes("/api/stream-proxy") ||
        u.includes("/api/embed-proxy") ||
        u.includes("megaplay.buzz") ||
        u.includes("tryembed") ||
        u.includes("blogger.com/video.g") ||
        u.includes("halahgan.com") ||
        isDirectMediaUrl(srv.ref.url)
      );
    });

    // Cadangan Sub Eng WAJIB dicari juga bila Sub Indo sudah ada:
    // server Sub Indo berkas langsung (yourdesu) bisa menolak IP
    // browser datacenter, dan tanpa MegaPlay/TryEmbed di daftar
    // failover rantai berhenti di panel "semua server gagal"
    // (Aishiteru Ep6). Hasil di-cache 30 mnt; tenggat di bawah
    // membatasi penahanan frame pertama.
    const has1080SubIndo = stream.servers.some(
      (s) =>
        isServerStreamable(s) &&
        isServerSubIndo(s, stream!.id) &&
        s.measured &&
        /1080/.test(s.quality || ""),
    );
    if (!hasAnyStreamable || !hasStreamableSubIndo || !hasStreamableSubEng || !hasProvenServer || !has1080SubIndo) {
      const augmentPartial: SourceServer[] = [];
      const augmentPromise = crossCached(
        `xsrc16:${normalizeTitle(stream.title)}:${epNumber}`,
        () =>
          findCrossSourceAlternativeServers(
            stream.title,
            epNumber,
            stream!.animeId || parsed.slug,
            augmentPartial,
          ),
      );
      // Parsial dulu: Sub Indo terbukti sudah ada -> latar depan
      // maks 2,8 dtk, augment selesai di latar (waitUntil) dan
      // mengisi cache final D1 untuk muatan berikutnya. 12 dtk
      // hanya bila belum ada server terbukti sama sekali.
      const hasProvenSubIndo = hasProvenServer && hasStreamableSubIndo;
      const capMs = hasProvenSubIndo ? 2800 : 12000;
      let augmentTimedOut = false;
      const extraServers = await Promise.race([
        augmentPromise,
        new Promise<SourceServer[]>((r) =>
          setTimeout(() => {
            augmentTimedOut = true;
            r([...augmentPartial]);
          }, capMs),
        ),
      ]);
      const mergeExtras = (base: SourceStream, extras: SourceServer[]): SourceStream => {
        const existingRefs = new Set(
          base.servers.map((s) => (s.ref.kind === "url" ? s.ref.url : s.name)),
        );
        const indo: SourceServer[] = [];
        const eng: SourceServer[] = [];
        for (const extra of extras) {
          const key = extra.ref.kind === "url" ? extra.ref.url : extra.name;
          if (existingRefs.has(key)) continue;
          existingRefs.add(key);
          (isServerSubIndo(extra, base.id) ? indo : eng).push(extra);
        }
        return { ...base, servers: [...indo, ...base.servers, ...eng] };
      };
      const baseStream = stream;
      stream = mergeExtras(baseStream, extraServers);
      if (augmentTimedOut) {
        backgroundRefresh(
          augmentPromise
            .then(async (fullExtras) => {
              const merged = mergeExtras(cloneCacheValue(baseStream), fullExtras);
              const pruned = await pruneDeadDirectServers(merged.servers).catch(
                () => merged.servers,
              );
              const result = await buildStreamResult(
                { ...merged, servers: pruned },
                episodeId,
              );
              await writeStreamFinal(`stream-final3:${episodeId}`, result, 90 * 1000);
            })
            .catch(() => undefined),
        );
      }
    }
  } catch {
    // ignore cross-source sub indo/eng augmentation error
  }

  // Server hasil cross-augment juga di-probe: berkas lambat/mati dari
  // sumber lain tidak boleh jadi default hanya karena belum diuji.
  try {
    const pruned2 = await pruneDeadDirectServers(stream.servers);
    if (pruned2 !== stream.servers && pruned2.length > 0) {
      stream = { ...stream, servers: pruned2 };
    }
  } catch { /* abaikan */ }

  return buildStreamResult(stream, episodeId);
}

// Skor kelengkapan hasil final: server sehat unik + Sub Indo/Eng +
// kualitas terukur tertinggi. Hasil parsial (tenggat augment) tidak
// boleh menimpa hasil lengkap yang lebih muda dari 10 menit.
function streamResultScore(result: StreamResult): number {
  const servers = result.servers.qualities.flatMap((q) =>
    q.serverList.map((srv) => ({ ...srv, quality: q.quality })),
  );
  const healthy = servers.filter(
    (srv) =>
      !srv.title.includes("[UNDUHAN]") &&
      !/server error|diproses|tidak bisa ditampilkan/i.test(srv.title),
  );
  const hasIndo = healthy.some((srv) => srv.title.includes("[SUB INDO]"));
  const hasEng = healthy.some((srv) => srv.title.includes("[SUB ENG]"));
  const maxQuality = Math.max(
    0,
    ...healthy.map((srv) => Number(srv.quality.match(/(\d{3,4})/)?.[1] ?? 0)),
  );
  return healthy.length * 10 + (hasIndo ? 100 : 0) + (hasEng ? 100 : 0) + maxQuality / 10;
}
// Validasi/honest ulang hasil D1 saat dibaca: token kualitas di
// nama server dibuang kecuali sama dengan grupnya, unduhan
// dilabeli belum terukur, server dobel dibuang, default harus
// benar-benar ada di daftar.
export function rehonestStreamResult(result: StreamResult): StreamResult {
  const seen = new Set<string>();
  const qualities = (result.servers?.qualities ?? [])
    .map((group) => {
      const groupHeight = Number(group.quality.match(/(\d{3,4})\s*p/i)?.[1] ?? 0);
      const serverList = (group.serverList ?? []).filter((srv) => {
        if (seen.has(srv.serverId)) return false;
        seen.add(srv.serverId);
        return true;
      }).map((srv) => ({
        ...srv,
        title: stripQualityTokens(srv.title, groupHeight),
      }));
      return { ...group, serverList };
    })
    .filter((group) => group.serverList.length > 0);
  const all = qualities.flatMap((q) => q.serverList);
  const defaultServerId =
    result.defaultServerId && all.some((srv) => srv.serverId === result.defaultServerId)
      ? result.defaultServerId
      : (all
          .filter((srv) => !srv.title.includes("[UNDUHAN]"))
          .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))[0]?.serverId ?? null);
  return {
    ...result,
    defaultServerId,
    servers: { qualities },
    downloads: (result.downloads ?? []).map((dl) => ({
      ...dl,
      quality: honestDownloadQuality(dl.quality),
    })),
  };
}
async function writeStreamFinal(
  key: string,
  result: StreamResult,
  ttlMs: number,
): Promise<void> {
  const score = streamResultScore(result);
  const existing = await readD1Cache<{ result?: StreamResult; score?: number }>(key).catch(
    () => null,
  );
  if (
    existing?.value?.result &&
    Date.now() - existing.storedAt < 10 * MIN &&
    (existing.value.score ?? streamResultScore(existing.value.result)) > score
  ) {
    return;
  }
  await writeD1Cache(key, { result, score, storedAt: Date.now() }, ttlMs);
}

// Hasil final ter-probe persisten D1: segar 90 dtk, stale sampai
// 10 mnt disajikan sambil refresh latar. Kosong/gagal negative-
// cache 2 mnt. Token URL berumur pendek, jadi TTL memang pendek.
export async function getStream(
  episodeId: string,
  _provider = "otakudesu",
): Promise<StreamResult> {
  const key = `stream-final3:${episodeId}`;
  const d1 = await readD1Cache<{ result?: StreamResult; error?: string; score?: number }>(
    key,
  ).catch(() => null);
  const now = Date.now();
  if (d1?.value?.result) {
    const honest = rehonestStreamResult(cloneCacheValue(d1.value.result));
    if (d1.expiresAt > now) return honest;
    if (now - d1.expiresAt < 10 * MIN) {
      backgroundRefresh(
        getStreamFresh(episodeId)
          .then((result) => writeStreamFinal(key, result, 90 * 1000))
          .catch(() => undefined),
      );
      return honest;
    }
  }
  if (d1?.value?.error && d1.expiresAt > now) {
    throw new Error(d1.value.error);
  }
  try {
    const result = rehonestStreamResult(await getStreamFresh(episodeId));
    const hasStreamable = result.servers.qualities.some((q) =>
      q.serverList.some((srv) => !srv.title.includes("[UNDUHAN]")),
    );
    backgroundRefresh(
      writeStreamFinal(key, result, hasStreamable ? 90 * 1000 : 3 * MIN),
    );
    return result;
  } catch (error) {
    backgroundRefresh(
      writeD1Cache(
        key,
        { error: error instanceof Error ? error.message : "Stream kosong" },
        2 * MIN,
      ),
    );
    throw error;
  }
}

export async function resolveServer(
  serverId: string,
  _provider = "otakudesu",
): Promise<{ url: string; quality?: string; measured?: boolean }> {
  // Kunci cache kuat (SHA-256 serverId penuh): hash 31-bit lama
  // bisa bertabrakan antar-server dan menyajikan URL/kualitas
  // server lain.
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(serverId),
  );
  const key =
    "resolve2:" +
    [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return cached(key, 5 * MIN, async () => {
    try {
      const ref = decodeServerRef(serverId);
      if (!ref) return { url: "" };

      let rawUrl = "";
      if (ref.kind === "url") {
        rawUrl = ref.url.startsWith("/api/")
          ? ref.url
          : assertPublicHttpUrl(ref.url).toString();
      } else if (ref.kind === "samehadaku") {
        rawUrl = await withTimeout(resolveSamehadakuPlayer(ref), 4000, "resolve.samehadaku");
      } else {
        rawUrl = await withTimeout(resolveNontonAnimeIdPlayer(ref), 4000, "resolve.nontonanimeid");
      }
      if (!rawUrl) return { url: "" };

      const direct = rawUrl.startsWith("/api/")
        ? null
        : await Promise.race([
            extractDirectStreamUrl(rawUrl).catch(() => null),
            new Promise<null>((r) => setTimeout(() => r(null), 4000)),
          ]);
      const url = direct || rawUrl;

      // Ukur ulang URL final yang benar-benar akan dimuat dan
      // kembalikan kualitas terukurnya: label daftar bisa basi
      // (token/itag berubah), UI memperbarui label aktif dari sini.
      const measureTarget = /blogger\.com\/video\.g/i.test(url)
        ? url
        : /blogger-proxy/i.test(url)
          ? (() => {
              try {
                return new URL(url, "https://nimehub.my.id").searchParams.get("url") || url;
              } catch {
                return url;
              }
            })()
          : url;
      let quality: string | undefined;
      if (/blogger\.com\/video\.g/i.test(measureTarget)) {
        const { media } = await Promise.race([
          extractBloggerMedia(measureTarget).catch(() => ({
            media: null,
            definiteEmpty: false,
          })),
          new Promise<{ media: null; definiteEmpty: boolean }>((r) =>
            setTimeout(() => r({ media: null, definiteEmpty: false }), 5000),
          ),
        ]);
        if (media?.verified) quality = media.quality;
      } else if (/\.(mp4|m3u8)(\?|$)/i.test(underlyingMediaUrl(url))) {
        const probed = await Promise.race([
          probeDirectMp4Quality([
            { name: "resolve", quality: "Auto", ref: { kind: "url" as const, url } },
          ]).catch(() => [] as SourceServer[]),
          new Promise<SourceServer[]>((r) => setTimeout(() => r([]), 6000)),
        ]);
        if (probed[0]?.measured) quality = probed[0].quality;
      }
      return quality ? { url, quality, measured: true } : { url };
    } catch (error) {
      console.error("Error resolving server:", error);
      return { url: "" };
    }
  }, {
    shouldCache: ((v: { url: string }) => Boolean(v.url)) as never,
  });
}

/* ========================================================================== */
/*                                   BATCH                                    */
/* ========================================================================== */

export async function getBatch(
  batchId: string,
  _provider = "otakudesu",
): Promise<BatchDetail | null> {
  if (!batchId.startsWith("ks_")) return null;
  try {
    return await cached(`batch:${batchId}`, 30 * MIN, async () => {
      const detail = await getBatchDetail(batchId.slice(3));
      if (!detail) throw new Error("Batch tidak ditemukan");
      return detail;
    });
  } catch (error) {
    console.error(`Error in getBatch for ${batchId}:`, error);
    return null;
  }
}

// Dropdown pencarian ramping: sumber tercepat saja, tanpa enrich/
// varian/batch, cache hasil kecil 60 dtk, deadline keras ~1,1 dtk.
export async function searchDropdown(keyword: string): Promise<ListResult> {
  const term = keyword.trim();
  if (term.length < 2) return { items: [], page: 1, hasNext: false };
  return cached(
    `search-dropdown:${term.toLowerCase()}`,
    60 * 1000,
    async () => {
      const fast = new Set<SourceId>(["samehadaku", "anoboy", "animasu", "aniwatch"]);
      const { results } = await fromSources<SourcePage>(
        "search",
        (src) => (fast.has(src.id) ? src.search(term, 1) : undefined),
        {
          softDeadlineMs: 700,
          hardDeadlineMs: 1100,
          minResults: 99,
          isEnough: (pages) =>
            pages.reduce((n, pg) => n + (pg.items?.length ?? 0), 0) >= 4,
        },
      );
      const merged = mergePages(results, 1);
      return { items: merged.items.slice(0, 8), page: 1, hasNext: false };
    },
    { shouldCache: ((v: ListResult) => v.items.length > 0) as never },
  );
}
