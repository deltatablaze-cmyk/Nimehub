import { fetchText, cleanText } from "./http.server";
import { toAnimeId, toEpisodeId } from "./ids";
import type { AnimeSource, SourceDetail, SourceItem, SourcePage, SourceStream } from "./types";

// Anoboy (anoboy.be): sumber Sub Indo yang embed episodenya Blogger
// video.g — framing diizinkan (tanpa X-Frame-Options/frame-ancestors,
// terbukti 21 Des 2026) sehingga memutar di dalam player kita.
// Dipakai sebagai sumber cross-source Sub Indo tambahan: judul yang
// jalur Sub Indo utamanya terbukti rusak (kotakanimeid halaman proses,
// embed sumber terlarang framing, yourdesu token — Aishiteru Ep6)
// masih bisa berakhir Sub Indo, bukan default Sub Eng.
const BASE_URL = "https://anoboy.be";

function item(slug: string, title: string, poster: string | null): SourceItem {
  return {
    id: toAnimeId("anoboy", slug),
    source: "anoboy",
    title,
    poster,
    cover: poster,
    type: null,
    status: null,
    score: null,
    year: null,
    genres: [],
    synopsis: null,
    episodeLabel: null,
    day: null,
    views: null,
  };
}

export const anoboy: AnimeSource = {
  id: "anoboy",
  label: "Anoboy",

  async search(keyword: string): Promise<SourcePage> {
    const html = await fetchText(`${BASE_URL}/?s=${encodeURIComponent(keyword)}`, {
      source: "anoboy",
      timeoutMs: 8000,
    });
    const items: SourceItem[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(
      /href="https:\/\/anoboy\.be\/anime\/([^"/]+)\/"[^>]*title="([^"]+)"/g,
    )) {
      const slug = m[1] ?? "";
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      items.push(item(slug, cleanText(m[2]), null));
    }
    return { items, hasNext: false };
  },

  async getDetail(slug: string): Promise<SourceDetail> {
    const html = await fetchText(`${BASE_URL}/anime/${slug}/`, {
      source: "anoboy",
      timeoutMs: 8000,
    });
    const title =
      cleanText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, " ")) || slug;
    const episodes = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(
      /href="https:\/\/anoboy\.be\/([^"/]*episode-(\d+)[^"/]*)\/"/g,
    )) {
      const epSlug = m[1] ?? "";
      const number = parseInt(m[2] ?? "0", 10);
      // Halaman detail memuat link episode judul lain di sidebar
      // (One Piece Ep1180 dsb): hanya episode milik slug ini.
      if (!epSlug || !number || seen.has(epSlug) || !epSlug.startsWith(slug)) continue;
      seen.add(epSlug);
      episodes.push({
        id: toEpisodeId("anoboy", epSlug),
        number,
        title: `Episode ${number}`,
        date: null,
      });
    }
    episodes.sort((a, b) => a.number - b.number);
    return {
      id: toAnimeId("anoboy", slug),
      source: "anoboy",
      title,
      japanese: null,
      poster: null,
      cover: null,
      synopsis: null,
      status: null,
      type: null,
      score: null,
      genres: [],
      studio: null,
      producers: null,
      duration: null,
      aired: null,
      year: null,
      episodes,
      recommended: [],
    };
  },

  async getStream(slug: string): Promise<SourceStream> {
    const html = await fetchText(`${BASE_URL}/${slug}/`, {
      source: "anoboy",
      timeoutMs: 8000,
    });
    const title =
      cleanText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, " ")) || slug;
    const servers: SourceStream["servers"] = [];
    const seen = new Set<string>();
    const addIframe = (src: string) => {
      const url = src.replace(/&amp;/g, "&").trim();
      if (!url || seen.has(url)) return;
      seen.add(url);
      const isBlogger = /blogger\.com\/video\.g/i.test(url);
      servers.push({
        name: isBlogger ? "Anoboy (Blogger)" : "Anoboy (Embed)",
        quality: "Auto",
        ref: { kind: "url", url },
      });
    };
    // Mirror select: value base64 berisi HTML iframe server.
    for (const m of html.matchAll(/<option[^>]*value="([A-Za-z0-9+/=]{20,})"/g)) {
      try {
        const decoded = atob(m[1] ?? "");
        for (const f of decoded.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)) {
          addIframe(f[1] ?? "");
        }
      } catch {
        // bukan base64: abaikan
      }
    }
    for (const m of html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)) {
      addIframe(m[1] ?? "");
    }
    return {
      id: toEpisodeId("anoboy", slug),
      animeId: toAnimeId("anoboy", slug.replace(/-episode-\d+.*$/, "")),
      title,
      releaseTime: null,
      servers,
      downloads: [],
      prevEpisodeId: null,
      nextEpisodeId: null,
    };
  },
};
