import type { SourceId, SourceItem } from "./types";

function cleanText(text: string | null | undefined): string {
  if (!text) return "";
  return text.trim().replace(/\s+/g, " ");
}

export const SOURCE_PREFIX: Record<SourceId, string> = {
  animein: "ai",
  nontonanimeid: "na",
  nontonanime: "nn",
  gomunime: "gm",
  aniwatch: "aw",
  stucknime: "stk",
  samehadaku: "sh",
  nimegami: "ng",
  anoboy: "ab",
  animasu: "am",
};

const PREFIX_TO_SOURCE: Record<string, SourceId> = {
  ai: "animein",
  na: "nontonanimeid",
  nn: "nontonanime",
  gm: "gomunime",
  aw: "aniwatch",
  stk: "stucknime",
  sh: "samehadaku",
  ng: "nimegami",
  ab: "anoboy",
  am: "animasu",
};

export function toAnimeId(source: SourceId, slug: string): string {
  return `${SOURCE_PREFIX[source]}_${slug}`;
}

export function toEpisodeId(source: SourceId, slug: string): string {
  return `${SOURCE_PREFIX[source]}_ep_${slug}`;
}

export interface ParsedId {
  source: SourceId;
  slug: string;
  kind: "anime" | "episode";
}

export function parseId(id: string): ParsedId | null {
  if (!id) return null;
  const cleanInput = decodeURIComponent(id.trim());

  // 1. Direct Aniwatch episode URL or path (e.g. https://aniwatch.cx/episode/yuruyuri-nachuyachumi-1-c5d95)
  if (cleanInput.includes("/episode/")) {
    const slug = cleanInput.split("/episode/")[1]?.split(/[/?#]/)[0];
    if (slug) return { source: "aniwatch", slug, kind: "episode" };
  }
  // 2. Direct Aniwatch anime URL or path (e.g. https://aniwatch.cx/anime/c5d95-yuruyuri-nachuyachumi)
  if (cleanInput.includes("/anime/")) {
    const slug = cleanInput.split("/anime/")[1]?.split(/[/?#]/)[0];
    if (slug) return { source: "aniwatch", slug, kind: "anime" };
  }
  // 3. Direct Nimegami URL (e.g. https://nimegami.id/yuru-camp-sub-indo/)
  if (cleanInput.includes("nimegami.id/")) {
    const cleanSlug = cleanInput
      .replace(/^https?:\/\/[^/]+\//i, "")
      .split(/[?#]/)[0]
      .replace(/^\/|\/$/g, "");
    if (cleanSlug && !cleanSlug.startsWith("api") && !cleanSlug.startsWith("category")) {
      const isEp = /-(?:ep|episode)-\d+/i.test(cleanSlug);
      return { source: "nimegami", slug: cleanSlug, kind: isEp ? "episode" : "anime" };
    }
  }

  // 4. Standard prefixed ID (ai_*, aw_ep_*, sh_*, ng_*, nn_*, etc.)
  const match = cleanInput.match(/^(ai|na|nn|gm|aw|stk|sh|ng|ab|am)_(ep_)?(.+)$/);
  if (match) {
    const source = PREFIX_TO_SOURCE[match[1] ?? ""];
    const slug = match[3];
    if (source && slug) return { source, slug, kind: match[2] ? "episode" : "anime" };
  }

  // 4. Bare Aniwatch episode slug (has episode indicator, e.g. "yuruyuri-nachuyachumi-1-c5d95" or "sekai-saikyou-no-majo-hajimemashita-2-episode-1-msaexfb")
  if (
    cleanInput.includes("-") &&
    (/-(\d+)-[a-z0-9]{4,10}$/i.test(cleanInput) ||
      /-(?:ep|episode)-?\d+(?:-[a-z0-9]{4,10})?$/i.test(cleanInput) ||
      /-(?:ep|episode)-?\d+/i.test(cleanInput) ||
      /-\d+$/.test(cleanInput))
  ) {
    return { source: "aniwatch", slug: cleanInput, kind: "episode" };
  }

  // 5. Bare Aniwatch anime slug (e.g. "c5d95-yuruyuri-nachuyachumi" or "yuruyuri-nachuyachumi-c5d95")
  if (
    cleanInput.includes("-") &&
    (/^[a-z0-9]{4,10}-[a-z0-9_-]+/i.test(cleanInput) || /-[a-z0-9]{4,10}$/i.test(cleanInput))
  ) {
    return { source: "aniwatch", slug: cleanInput, kind: "anime" };
  }

  return null;
}

export interface ExtractedSlugInfo {
  cleanTitle: string;
  episodeNumber: number;
  hash: string | null;
  seasonNumber: number | null;
}

export function extractTitleAndEpisodeFromSlug(slug: string): ExtractedSlugInfo {
  let s = decodeURIComponent(slug).trim();
  // Strip URL prefixes
  s = s.replace(/^https?:\/\/[^/]+\/(?:episode|anime|watch)\//i, "");
  // Strip source prefixes e.g. aw_ep_, ai_, sh_ep_, ng_
  s = s.replace(/^(?:ai|na|nn|gm|aw|stk|sh|ks|ng|ab|am)_(?:ep_)?/i, "");

  let hash: string | null = null;
  // Match trailing hash (4 to 10 alphanumeric characters, e.g. -msaexfb, -c5d95, -d8229)
  const hashMatch = s.match(/-([a-z0-9]{4,10})$/i);
  if (hashMatch && /\d/.test(hashMatch[1])) {
    hash = hashMatch[1];
    s = s.slice(0, hashMatch.index);
  }

  let episodeNumber = 1;
  const epMatch =
    s.match(/-(?:episode|eps?)-?(\d+)$/i) ||
    s.match(/-(\d+)$/) ||
    s.match(/-(?:episode|eps?)-?(\d+)-/i);
  if (epMatch) {
    episodeNumber = parseInt(epMatch[1], 10) || 1;
    s = s.replace(/-(?:episode|eps?)-?\d+.*$/i, "").replace(/-\d+$/, "");
  }

  // Check if there is another trailing hash exposed after removing episode
  const secondHashMatch = s.match(/-([a-z0-9]*\d[a-z0-9]*)$/i);
  if (secondHashMatch && !hash) {
    hash = secondHashMatch[1];
    s = s.slice(0, secondHashMatch.index);
  }

  // Clean hyphens and underscores to space
  const cleanTitle = s.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();

  // Detect season number if at the end e.g. "sekai saikyou no majo hajimemashita 2"
  let seasonNumber: number | null = null;
  const seasonMatch = cleanTitle.match(/\s+(\d{1,2})$/);
  if (seasonMatch) {
    const num = parseInt(seasonMatch[1], 10);
    if (num >= 2 && num <= 20) {
      seasonNumber = num;
    }
  }

  return { cleanTitle, episodeNumber, hash, seasonNumber };
}

export function formatScore(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : parseFloat(String(value).replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return null;
  return typeof value === "number" ? String(Math.round(num * 100) / 100) : String(num);
}

export interface ItemInit {
  title: string;
  poster?: string | null | undefined;
  cover?: string | null | undefined;
  type?: string | null | undefined;
  status?: string | null | undefined;
  score?: string | number | null | undefined;
  year?: string | number | null | undefined;
  genres?: string[] | undefined;
  synopsis?: string | null | undefined;
  episodeLabel?: string | null | undefined;
  day?: string | null | undefined;
  views?: number | null | undefined;
}

export function makeItem(source: SourceId, slug: string, init: ItemInit): SourceItem {
  const poster = init.poster || init.cover || null;
  return {
    id: toAnimeId(source, slug),
    source,
    title: cleanText(init.title),
    poster,
    cover: init.cover || poster,
    type: init.type || null,
    status: init.status || null,
    score: formatScore(init.score),
    year: init.year !== null && init.year !== undefined ? String(init.year) : null,
    genres: init.genres ?? [],
    synopsis: init.synopsis || null,
    episodeLabel: init.episodeLabel || null,
    day: init.day || null,
    views: init.views ?? null,
  };
}

// Judul dinormalkan supaya anime yang sama dari beberapa sumber bisa
// digabung. Varian antar-sumber yang harus menyatu: "Black Clover 2nd
// Season" = "Black Clover Season 2" = "Black Clover S2", akhiran
// "Episode 11 Subtitle Indonesia", tahun "(2024)", dan label batch/BD.
// Season berbeda tetap berbeda ("season2" vs "season3"), begitu pula
// Movie vs TV (kata movie tidak dibuang).
export function normalizeTitle(title: string): string {
  const roman: Record<string, string> = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6" };
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(?:episode|eps?)\s*\d+.*$/i, " ")
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, " ")
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\s*(?:season|musim)\b/g, " season$1 ")
    .replace(/\b(?:season|musim)\s*(\d{1,2})\b/g, " season$1 ")
    .replace(/\b(?:season|musim)\s*(ii|iii|iv|v|vi)\b/g, (_m, r: string) => ` season${roman[r]} `)
    .replace(/\bs(\d{1,2})\b/g, " season$1 ")
    .replace(
      /\b(sub(?:title)?\s*(?:indo(?:nesia)?|eng(?:lish)?|id|en)|nonton|streaming|download|batch|bd|bluray|blu-ray|lengkap|tamat|ongoing)\b/g,
      " ",
    )
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
