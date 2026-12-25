import { animein } from "./animein.server";
import { anoboy } from "./anoboy.server";
import { animasu } from "./animasu.server";
import { aniwatch } from "./aniwatch.server";
import { gomunime } from "./gomunime.server";
import { nimegami } from "./nimegami.server";
import { nontonanime } from "./nontonanime.server";
import { nontonanimeid } from "./nontonanimeid.server";
import { samehadaku } from "./samehadaku.server";
import { stucknime } from "./stucknime.server";
import type { AnimeSource, SourceDetail, SourceId, SourcePage } from "./types";
import { cached } from "./cache.server";

// Urutan di sini menentukan prioritas saat judul yang sama muncul dari beberapa sumber
const ALL_SOURCES: Record<SourceId, AnimeSource> = {
  animein,
  samehadaku,
  nimegami,
  nontonanimeid,
  nontonanime,
  gomunime,
  aniwatch,
  stucknime,
  anoboy,
  animasu,
};

export const DEFAULT_SOURCE_IDS: SourceId[] = [
  "animein",
  "samehadaku",
  "nimegami",
  "aniwatch",
  "gomunime",
  "stucknime",
  "nontonanimeid",
  "nontonanime",
];

export function enabledSourceIds(): SourceId[] {
  return DEFAULT_SOURCE_IDS;
}

// Search/detail per sumber di-cache: cross-source mencari judul
// yang sama dengan beberapa istilah dan detail yang sama dibuka
// berulang antar-episode; tanpa cache tiap istilah = scrape ulang.
const wrapped = new Map<SourceId, AnimeSource>();
function wrapSource(source: AnimeSource): AnimeSource {
  const hit = wrapped.get(source.id);
  if (hit) return hit;
  const out: AnimeSource = {
    ...source,
    search: (keyword: string, page: number) =>
      cached(
        `src-search:${source.id}:${keyword.trim().toLowerCase()}:${page}`,
        5 * 60 * 1000,
        () => source.search(keyword, page),
        {
          staleMs: 10 * 60 * 1000,
          shouldCache: ((v: SourcePage) => (v.items?.length ?? 0) > 0) as never,
        },
      ),
    getDetail: (slug: string) =>
      cached(
        `src-detail:${source.id}:${slug}`,
        15 * 60 * 1000,
        () => source.getDetail(slug),
        {
          staleMs: 30 * 60 * 1000,
          shouldCache: ((v: SourceDetail) => Boolean(v.title)) as never,
        },
      ),
  };
  wrapped.set(source.id, out);
  return out;
}

export function enabledSources(): AnimeSource[] {
  return enabledSourceIds().map((id) => wrapSource(ALL_SOURCES[id]));
}

export function getSource(id: SourceId): AnimeSource {
  return wrapSource(ALL_SOURCES[id]);
}
