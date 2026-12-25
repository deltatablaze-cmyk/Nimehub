export interface AnimeSummary {
  id: string;
  title: string;
  poster: string | null;
  score?: string | number | null;
  episodeCount?: number | null;
  status?: string | null;
  type?: string | null;
  releaseDay?: string | null;
  latestReleaseDate?: string | null;
  genres?: string[];
  synopsis?: string | null;
  year?: string | number | null;
  views?: number | null;
  day?: string | null;
  cover?: string | null;
  studios?: string | null;
  englishTitle?: string | null;
  romajiTitle?: string | null;
}

export interface EpisodeSummary {
  id: string;
  number: number;
  title: string;
  releaseDate?: string | null;
}

export interface BatchInfo {
  title: string;
  batchId: string;
  href?: string;
  otakudesuUrl?: string;
}

export interface AnimeDetail extends AnimeSummary {
  synopsisTranslated?: boolean;
  japanese?: string | null;
  producers?: string | null;
  duration?: string | null;
  aired?: string | null;
  studio?: string | null;
  batch?: BatchInfo | null;
  episodes: EpisodeSummary[];
  recommended?: AnimeSummary[];
}

export interface ServerQualityOption {
  title: string;
  serverId: string;
  href?: string;
  // Bobot preferensi server (terbukti memutar tertinggi, jalur
  // rusak negatif) agar urutan failover klien sama dengan default.
  weight?: number;
}

export interface QualityServerGroup {
  quality: string;
  serverList: ServerQualityOption[];
}

export interface DownloadUrlItem {
  title: string;
  url: string;
}

export interface DownloadQualityGroup {
  quality: string;
  size: string | null;
  urls: DownloadUrlItem[];
}

export interface StreamResult {
  title: string;
  animeId: string;
  episodeId: string;
  releaseTime?: string | null;
  defaultStreamingUrl: string | null;
  defaultServerId?: string | null;
  directUrl?: string | null;
  embedUrl?: string | null;
  hasPrevEpisode: boolean;
  prevEpisodeId?: string | null;
  hasNextEpisode: boolean;
  nextEpisodeId?: string | null;
  servers: {
    qualities: QualityServerGroup[];
  };
  downloads: DownloadQualityGroup[];
  info?: {
    credit?: string;
    encoder?: string;
    duration?: string;
    type?: string;
    genreList?: { title: string; genreId: string }[];
    episodeList?: { title: string; eps: number; episodeId: string }[];
  };
}

export interface HomeSections {
  slider: AnimeSummary[];
  trending: AnimeSummary[];
  today: AnimeSummary[];
  hot: AnimeSummary[];
  popular: AnimeSummary[];
  new: AnimeSummary[];
  waiting: AnimeSummary[];
}

export interface GenreItem {
  id: string;
  name: string;
  group?: string | null;
  image?: string | null;
  count?: number;
}

export interface ListPagination {
  currentPage: number;
  hasPrevPage: boolean;
  prevPage: number | null;
  hasNextPage: boolean;
  nextPage: number | null;
  totalPages: number;
}

export interface ListResult {
  items: AnimeSummary[];
  page: number;
  hasNext: boolean;
  totalPages?: number;
  pagination?: ListPagination | null;
}

export type ScheduleMap = Record<string, AnimeSummary[]>;

export interface BatchDetail {
  title: string;
  animeId: string;
  poster: string | null;
  downloadUrl: {
    formats: {
      title: string;
      qualities: {
        title: string;
        size: string;
        urls: { title: string; url: string }[];
      }[];
    }[];
  };
}

export interface DirectoryGroup {
  startWith: string;
  animeList: {
    title: string;
    animeId: string;
    href?: string;
  }[];
}

export const SCHEDULE_DAYS = [
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
  "Minggu",
] as const;

export type ScheduleDay = (typeof SCHEDULE_DAYS)[number];

export interface GenreOption {
  id: string;
  name: string;
  count?: number;
}

export const ALL_GENRE_OPTIONS: GenreOption[] = [
  { id: "action", name: "Action" },
  { id: "slice-of-life", name: "Slice of Life" },
  { id: "fantasy", name: "Fantasy" },
  { id: "isekai", name: "Isekai" },
  { id: "romance", name: "Romance" },
  { id: "comedy", name: "Comedy" },
  { id: "adventure", name: "Adventure" },
  { id: "shounen", name: "Shounen" },
  { id: "supernatural", name: "Supernatural" },
  { id: "sci-fi", name: "Sci-Fi" },
  { id: "mystery", name: "Mystery" },
  { id: "drama", name: "Drama" },
  { id: "school", name: "School" },
  { id: "sports", name: "Sports" },
  { id: "psychological", name: "Psychological" },
  { id: "horror", name: "Horror" },
  { id: "mecha", name: "Mecha" },
  { id: "historical", name: "Historical" },
  { id: "magic", name: "Magic" },
  { id: "military", name: "Military" },
  { id: "music", name: "Music" },
  { id: "ecchi", name: "Ecchi" },
  { id: "hentai", name: "Hentai" },
  // Sisa genre kanonis (total 44, sama dengan registry server dan
  // halaman /genre). Dulu daftar ini hanya 23 sehingga filter beranda
  // terasa setengah: genre seperti Seinen, Shoujo, Josei tidak ada.
  { id: "avant-garde", name: "Avant Garde" },
  { id: "boys-love", name: "Boys Love" },
  { id: "demons", name: "Demons" },
  { id: "erotica", name: "Erotica" },
  { id: "game", name: "Game" },
  { id: "girls-love", name: "Girls Love" },
  { id: "gourmet", name: "Gourmet" },
  { id: "harem", name: "Harem" },
  { id: "josei", name: "Josei" },
  { id: "kids", name: "Kids" },
  { id: "martial-arts", name: "Martial Arts" },
  { id: "parody", name: "Parody" },
  { id: "police", name: "Police" },
  { id: "samurai", name: "Samurai" },
  { id: "seinen", name: "Seinen" },
  { id: "shoujo", name: "Shoujo" },
  { id: "space", name: "Space" },
  { id: "super-power", name: "Super Power" },
  { id: "suspense", name: "Suspense" },
  { id: "thriller", name: "Thriller" },
  { id: "vampire", name: "Vampire" },
];
