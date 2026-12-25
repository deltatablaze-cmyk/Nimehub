import type { DownloadQualityGroup } from "../anime-types";

export type SourceId =
  | "animein"
  | "nontonanimeid"
  | "nontonanime"
  | "gomunime"
  | "aniwatch"
  | "stucknime"
  | "samehadaku"
  | "nimegami"
  | "anoboy"
  | "animasu";

export interface SourceItem {
  id: string;
  source: SourceId;
  title: string;
  poster: string | null;
  cover: string | null;
  type: string | null;
  status: string | null;
  score: string | null;
  year: string | null;
  genres: string[];
  synopsis: string | null;
  episodeLabel: string | null;
  day: string | null;
  views: number | null;
}

export interface SourcePage {
  items: SourceItem[];
  hasNext: boolean;
}

export interface SourceGenre {
  id: string;
  name: string;
  image: string | null;
}

export interface SourceEpisode {
  id: string;
  number: number;
  title: string;
  date: string | null;
}

export interface SourceDetail {
  id: string;
  source: SourceId;
  title: string;
  japanese: string | null;
  poster: string | null;
  cover: string | null;
  synopsis: string | null;
  status: string | null;
  type: string | null;
  score: string | null;
  genres: string[];
  studio: string | null;
  producers: string | null;
  duration: string | null;
  aired: string | null;
  year: string | null;
  episodes: SourceEpisode[];
  recommended: SourceItem[];
}

export type ServerRef =
  | { kind: "url"; url: string }
  | {
      kind: "nontonanimeid";
      post: string;
      nume: string;
      name: string;
      nonce: string;
      ajax: string;
      ref: string;
    }
  | {
      kind: "samehadaku";
      post: string;
      nume: string;
      type: string;
      ref: string;
    };

/**
 * Buang token kualitas dari nama server. Angka 1080p/720p/FHD/HD di
 * nama tombol adalah klaim kualitas yang sama kuatnya dengan badge;
 * ia hanya sah bila sama dengan hasil ukur (measuredHeight). Tanpa
 * hasil ukur semua token dibuang, badge jujur yang bicara (Auto).
 * "HD-1" adalah nama slot sumber, dinetralkan jadi "Server-1".
 */
export function stripQualityTokens(name: string, measuredHeight = 0): string {
  let out = String(name || "");
  out = out.replace(/\bHD(?=-\d)/gi, "Server");
  out = out.replace(/\((\d{3,4})p\)/gi, (m, h) =>
    Number(h) === measuredHeight ? m : " ",
  );
  out = out.replace(/\b(\d{3,4})\s*p\b/gi, (m, h) =>
    Number(h) === measuredHeight ? `${h}p` : " ",
  );
  out = out.replace(/\b(?:FHD|Full\s*HD|UHD|4K)\b/gi, measuredHeight >= 1080 ? "FHD" : " ");
  out = out.replace(/\bHD\b/gi, measuredHeight >= 720 ? "HD" : " ");
  out = out.replace(/\bSD\b/gi, " ");
  out = out.replace(/\(\s*\)/g, " ").replace(/\s{2,}/g, " ").replace(/\s+([)\]])/g, "$1").trim();
  out = out.replace(/[-–—·|]\s*$/, "").trim();
  return out || "Server";
}

export interface SourceServer {
  name: string;
  quality: string;
  ref: ServerRef;
  // true hanya bila quality hasil pengukuran nyata (tkhd MP4,
  // RESOLUTION manifest HLS, itag Blogger). Label API/slot embed
  // tanpa pengukuran tidak boleh tampil 1080p/720p.
  measured?: boolean;
}

export interface SourceStream {
  id: string;
  animeId: string;
  title: string;
  releaseTime: string | null;
  servers: SourceServer[];
  downloads: DownloadQualityGroup[];
  prevEpisodeId: string | null;
  nextEpisodeId: string | null;
}

export interface HomeFeed {
  slider?: SourceItem[];
  today?: SourceItem[];
  hot?: SourceItem[];
  popular?: SourceItem[];
  latest?: SourceItem[];
  waiting?: SourceItem[];
  movies?: SourceItem[];
}

export interface AnimeSource {
  readonly id: SourceId;
  readonly label: string;
  readonly homeUsesDay?: boolean;
  getHome?(day: string | null): Promise<HomeFeed>;
  getLatest?(page: number): Promise<SourcePage>;
  getPopular?(page: number): Promise<SourcePage>;
  search(keyword: string, page: number): Promise<SourcePage>;
  getGenres?(): Promise<SourceGenre[]>;
  getByGenre?(genre: string, page: number): Promise<SourcePage>;
  getSchedule?(): Promise<Record<string, SourceItem[]>>;
  getDetail(slug: string): Promise<SourceDetail>;
  getStream(slug: string): Promise<SourceStream>;
}
