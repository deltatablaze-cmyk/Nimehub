import { fetchJson, cleanText, lastSegment } from "./http.server";
import { toAnimeId, toEpisodeId } from "./ids";
import type {
  AnimeSource,
  SourceDetail,
  SourceItem,
  SourcePage,
  SourceStream,
} from "./types";

// Animasu lewat API Nexadev (https://api.nexadev.my.id/animasu/):
// sumber Sub Indo tambahan yang diminta user 24 Des 2026. API
// membalas JSON search/details/stream/recent/ongoing/popular/
// completed/schedule, ~2-3 detik per panggilan dari VM. Server
// episodenya Blogger video.g (label API "480p" tidak dipercaya:
// kualitas diukur dari itag asli oleh probeBloggerQuality),
// VidHide 720p/1080p (terbukti 404 dari VM untuk Aishiteru Ep12,
// didemosi probe isi embed), MEGA, Desustream, dan Abyss
// (label "720p&1080p" belum terbukti: Auto). Dipakai cross-source
// seperti Anoboy, bukan katalog default, agar beranda/pencarian
// tidak menanggung latensi API di tiap muatan.
const API_BASE = "https://api.nexadev.my.id/animasu/?";
const SITE_BASE = "https://v21.animasu.dog";

interface ApiItem {
  title?: string;
  link?: string;
  image?: string | null;
  latestEpisode?: string | null;
  type?: string | null;
  rating?: number | string | null;
}
interface ApiList {
  success?: boolean;
  data?: { results?: ApiItem[]; animeList?: ApiItem[]; total?: number };
}
interface ApiDetail {
  success?: boolean;
  data?: {
    title?: string;
    image?: string | null;
    info?: Record<string, string>;
    genres?: string[];
    sinopsis?: string | null;
    rating?: number | string | null;
    episodes?: Array<{
      title?: string;
      episodeUrl?: string;
      date?: string | null;
      episode?: string | number;
    }>;
  };
}
interface ApiStream {
  success?: boolean;
  data?: {
    streamUrl?: string | null;
    alternativeLinks?: Array<{ server?: string; url?: string }>;
    episodeInfo?: { title?: string; heading?: string };
  };
}

// Genre API berbahasa Indonesia; registry genre situs kanonis
// berbahasa Inggris, jadi petakan yang dikenal, sisanya apa adanya.
const GENRE_ID_TO_EN: Record<string, string> = {
  aksi: "Action",
  petualangan: "Adventure",
  komedi: "Comedy",
  drama: "Drama",
  fantasi: "Fantasy",
  romansa: "Romance",
  sekolah: "School",
  "slice of life": "Slice of Life",
  supernatural: "Supernatural",
  misteri: "Mystery",
  horor: "Horror",
  thriller: "Thriller",
  psikologis: "Psychological",
  sejarah: "Historical",
  militer: "Military",
  musik: "Music",
  olahraga: "Sports",
  mecha: "Mecha",
  "sci-fi": "Sci-Fi",
  "science fiction": "Sci-Fi",
  shounen: "Shounen",
  shoujo: "Shoujo",
  seinen: "Seinen",
  josei: "Josei",
  ecchi: "Ecchi",
  harem: "Harem",
  isekai: "Isekai",
  sihir: "Magic",
  "seni bela diri": "Martial Arts",
  vampir: "Vampire",
  permainan: "Game",
  parodi: "Parody",
  samurai: "Samurai",
  luar: "Space",
  polisi: "Police",
  mobil: "Cars",
  anak: "Kids",
  iblis: "Demons",
};

function mapGenres(genres: string[] | undefined): string[] {
  return (genres ?? []).map((g) => GENRE_ID_TO_EN[cleanText(g).toLowerCase()] ?? cleanText(g));
}

function toItem(raw: ApiItem): SourceItem | null {
  const slug = lastSegment(raw.link ?? "");
  const title = cleanText(raw.title);
  if (!slug || !title) return null;
  return {
    id: toAnimeId("animasu", slug),
    source: "animasu",
    title,
    poster: raw.image || null,
    cover: raw.image || null,
    type: raw.type || null,
    status: null,
    score: raw.rating !== null && raw.rating !== undefined ? String(raw.rating) : null,
    year: null,
    genres: [],
    synopsis: null,
    episodeLabel: raw.latestEpisode || null,
    day: null,
    views: null,
  };
}

async function apiList(query: string): Promise<SourcePage> {
  const res = await fetchJson<ApiList>(`${API_BASE}${query}`, {
    source: "animasu",
    timeoutMs: 7000,
  });
  const rows = res.data?.results ?? res.data?.animeList ?? [];
  const items = rows.map(toItem).filter((i): i is SourceItem => Boolean(i));
  return { items, hasNext: items.length >= 10 };
}

function serverName(url: string): string {
  if (/blogger\.com\/video\.g/i.test(url)) return "Animasu (Blogger)";
  if (/vidhide/i.test(url)) return "Animasu VidHide";
  if (/mega\.nz\/embed/i.test(url)) return "Animasu MEGA";
  if (/desustream/i.test(url)) return "Animasu Desustream";
  if (/abyssplayer/i.test(url)) return "Animasu Abyss";
  if (/yourupload/i.test(url)) return "Animasu YourUpload";
  if (/morencius/i.test(url)) return "Animasu Morencius";
  return "Animasu (Embed)";
}

function serverQuality(label: string | undefined, url: string): string {
  // Label Blogger API ("480p [1]") terbukti tidak sama dengan
  // format asli halaman video.g; probe itag yang menentukan.
  if (/blogger\.com\/video\.g/i.test(url)) return "Auto";
  // Abyss/Morencius/MEGA/VidHide: label tunggal API tidak
  // dipercaya ("720p&1080p" Abyss, VidHide mati permanen) ->
  // Auto sampai terukur. YourUpload juga Auto di sini: 720p
  // hanya bila probe tkhd berkas vidcache membuktikannya
  // (probeDirectMp4Quality), bukan dari label API saja.
  if (/abyssplayer|morencius|mega\.nz|vidhide|yourupload/i.test(url)) return "Auto";
  const heights = [...(label ?? "").matchAll(/(\d{3,4})p/g)].map((m) => Number(m[1]));
  if (heights.length !== 1) return "Auto";
  return `${heights[0]}p`;
}

export const animasu: AnimeSource = {
  id: "animasu",
  label: "Animasu",

  async search(keyword: string): Promise<SourcePage> {
    return apiList(`search=${encodeURIComponent(keyword)}`);
  },

  async getLatest(page: number): Promise<SourcePage> {
    return apiList(`recent=1&page=${page}`);
  },

  async getPopular(page: number): Promise<SourcePage> {
    return apiList(`popular=1&page=${page}`);
  },

  async getDetail(slug: string): Promise<SourceDetail> {
    const link = `${SITE_BASE}/anime/${slug}/`;
    const res = await fetchJson<ApiDetail>(
      `${API_BASE}details=${encodeURIComponent(link)}`,
      { source: "animasu", timeoutMs: 7000 },
    );
    const data = res.data ?? {};
    const info = data.info ?? {};
    const episodes = (data.episodes ?? [])
      .map((ep) => {
        const epSlug = lastSegment(ep.episodeUrl ?? "");
        const number =
          Number(ep.episode) ||
          Number(epSlug.match(/episode-(\d+)/i)?.[1] ?? 0) ||
          Number((ep.title ?? "").match(/(\d+)/)?.[1] ?? 0);
        if (!epSlug || !number) return null;
        return {
          id: toEpisodeId("animasu", epSlug),
          number,
          title: cleanText(ep.title) || `Episode ${number}`,
          date: ep.date || null,
        };
      })
      .filter((e): e is NonNullable<typeof e> => Boolean(e))
      .sort((a, b) => a.number - b.number);
    const statusRaw = cleanText(info["Status"]);
    return {
      id: toAnimeId("animasu", slug),
      source: "animasu",
      title: cleanText(data.title) || slug,
      japanese: null,
      poster: data.image || null,
      cover: data.image || null,
      synopsis: data.sinopsis || null,
      status: /selesai|tamat|completed/i.test(statusRaw)
        ? "Completed"
        : statusRaw
          ? "Ongoing"
          : null,
      type: cleanText(info["Tipe"]).replace(/^Serial\s+/i, "") || null,
      score:
        data.rating !== null && data.rating !== undefined ? String(data.rating) : null,
      genres: mapGenres(data.genres),
      studio: cleanText(info["Studio"]) || null,
      producers:
        cleanText(info["Producers"]) && cleanText(info["Producers"]) !== "Unknown"
          ? cleanText(info["Producers"])
          : null,
      duration:
        cleanText(info["Durasi"]) && cleanText(info["Durasi"]) !== "Unknown"
          ? cleanText(info["Durasi"])
          : null,
      aired: cleanText(info["Dirilis"]) || null,
      year: cleanText(info["Dirilis"]).match(/(\d{4})/)?.[1] ?? null,
      episodes,
      recommended: [],
    };
  },

  async getStream(slug: string): Promise<SourceStream> {
    const episodeUrl = `${SITE_BASE}/${slug}/`;
    const res = await fetchJson<ApiStream>(
      `${API_BASE}stream=${encodeURIComponent(episodeUrl)}`,
      { source: "animasu", timeoutMs: 7000 },
    );
    const data = res.data ?? {};
    const servers: SourceStream["servers"] = [];
    const seen = new Set<string>();
    const add = (url: string | null | undefined, label?: string) => {
      const clean = (url ?? "").trim();
      if (!/^https?:\/\//i.test(clean) || seen.has(clean)) return;
      seen.add(clean);
      servers.push({
        name: serverName(clean),
        quality: serverQuality(label, clean),
        ref: { kind: "url", url: clean },
      });
    };
    for (const alt of data.alternativeLinks ?? []) add(alt.url, alt.server);
    add(data.streamUrl);
    const epNumber = Number(slug.match(/episode-(\d+)/i)?.[1] ?? 0);
    const animeSlug = slug
      .replace(/^nonton-/, "")
      .replace(/-episode-\d+.*$/, "");
    return {
      id: toEpisodeId("animasu", slug),
      animeId: toAnimeId("animasu", animeSlug),
      title:
        cleanText(data.episodeInfo?.heading) ||
        cleanText(data.episodeInfo?.title) ||
        slug,
      releaseTime: null,
      servers,
      downloads: [],
      prevEpisodeId:
        epNumber > 1
          ? toEpisodeId("animasu", slug.replace(/episode-\d+/, `episode-${epNumber - 1}`))
          : null,
      nextEpisodeId: epNumber
        ? toEpisodeId("animasu", slug.replace(/episode-\d+/, `episode-${epNumber + 1}`))
        : null,
    };
  },
};
