import { useState, useEffect, memo, lazy, Suspense } from "react";
import { Link } from "@tanstack/react-router";
import type { AnimeSummary } from "@/lib/anime-types";
import { cn } from "@/lib/utils";
import { CheckCircle2, Layers, Play, Star, Info, Check } from "lucide-react";
import { WatchlistButton } from "./WatchlistButton";
// Modal pratinjau hanya dimuat saat tombolnya ditekan, bukan di
// bundle awal beranda (dipakai tiap kartu).
const AnimeQuickPreviewModal = lazy(() =>
  import("./AnimeQuickPreviewModal").then((m) => ({
    default: m.AnimeQuickPreviewModal,
  })),
);
import { readHistory, type HistoryItem } from "@/lib/history";
import { PosterImage } from "./PosterImage";

export const AnimeCard = memo(function AnimeCard({
  anime,
  featured = false,
}: {
  anime: AnimeSummary;
  featured?: boolean;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [historyItem, setHistoryItem] = useState<HistoryItem | null>(null);

  const currentYear = new Date().getFullYear();
  const yearNum = anime.year ? parseInt(anime.year, 10) : null;
  const isPastYear = yearNum !== null && yearNum > 1900 && yearNum < currentYear;

  const isCompleted =
    /tamat|complete|finish|selesai|ended/i.test(anime.status ?? "") ||
    (isPastYear && !/ongoing|tayang/i.test(anime.status ?? ""));

  const isOngoing =
    !isCompleted &&
    (/ongoing|tayang/i.test(anime.status ?? "") || (Boolean(anime.releaseDay) && !isPastYear));

  useEffect(() => {
    const list = readHistory();
    const found = list.find((h) => h.animeId === anime.id);
    setHistoryItem(found ?? null);
  }, [anime.id]);

  const episodeLabel = anime.episodeCount
    ? `${anime.episodeCount} Eps`
    : isOngoing
      ? "Ongoing"
      : null;

  const subtitle = [
    anime.type || "Anime",
    anime.releaseDay || anime.day || anime.latestReleaseDate || (isCompleted ? "Tamat" : null),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <div className="group relative flex h-full flex-col justify-between overflow-hidden rounded-xl border border-border/80 dark:border-white/10 bg-card shadow-xs transition-all duration-300 hover:border-primary/50 dark:hover:border-white/25 hover:shadow-xl noir-interactive isolate">
        {/* Main Clickable Poster & Link */}
        <div className="relative aspect-[2/3] w-full overflow-hidden bg-black/40">
        <Link
          to="/anime/$animeId"
          params={{ animeId: anime.id }}
          className="block h-full w-full"
          aria-label={anime.title}
        >
          <PosterImage
            poster={anime.poster}
            title={anime.title}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          />

          {/* Cinematic gradient overlay */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-80 transition-opacity duration-300 group-hover:opacity-95" />

          {/* Hover quick play icon */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-all duration-300 group-hover:opacity-100 group-hover:scale-105">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-black/60">
              <Play className="h-4 w-4 fill-current ml-0.5" />
            </div>
          </div>

        </Link>
          {/* Top Badges and Action Row (di luar link: button tidak boleh bersarang di dalam link) */}
          <div className="absolute top-2 inset-x-2 flex items-start justify-between gap-1.5 z-10 pointer-events-none">
            {/* Status badge */}
            <div className="flex flex-col gap-1 items-start">
              {isOngoing ? (
                <span className="inline-flex items-center rounded-sm bg-black/75 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-emerald-400 border border-emerald-500/30 backdrop-blur-md">
                  ONGOING
                </span>
              ) : isCompleted ? (
                <span className="inline-flex items-center gap-1 rounded-sm bg-black/75 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-ink-dim border border-white/15 backdrop-blur-md">
                  TAMAT
                </span>
              ) : null}

              {(anime.genres ?? []).some((g) => g.toLowerCase() === "hentai") ? (
                <span className="inline-flex items-center rounded-sm bg-red-600 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-white border border-red-400/50 backdrop-blur-md">
                  18+
                </span>
              ) : null}
            </div>

            {/* Right: Score + Spring Watchlist Toggle Button */}
            <div className="flex items-center gap-1 pointer-events-auto">
              {anime.score ? (
                <span className="inline-flex items-center gap-1 rounded-sm bg-black/80 px-1.5 py-0.5 text-[10px] font-mono font-bold text-amber-300 border border-white/10 backdrop-blur-md pointer-events-none">
                  <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                  {anime.score}
                </span>
              ) : null}

              <WatchlistButton
                animeId={anime.id}
                title={anime.title}
                poster={anime.poster}
                variant="card-overlay"
                size="sm"
              />
            </div>
          </div>

          {/* Bottom episode pill & Watched Progress indicator */}
          <div className="absolute bottom-2 inset-x-2 flex items-end justify-between gap-1 pointer-events-none z-10">
            {episodeLabel ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white/95 backdrop-blur-md">
                <Layers className="h-2.5 w-2.5 text-primary" />
                {episodeLabel}
              </span>
            ) : (
              <span />
            )}

            {/* If watched in history, show badge */}
            {historyItem ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-primary/90 px-1.5 py-0.5 text-[9px] font-bold text-primary-foreground backdrop-blur-md shadow-xs">
                <Check className="h-2.5 w-2.5 stroke-[3]" />
                Ditonton
              </span>
            ) : null}
          </div>

          {/* Red Progress Bar at bottom edge if watched */}
          {historyItem ? (
            <div className="absolute bottom-0 inset-x-0 h-1 bg-muted/40">
              <div className="h-full w-full bg-primary" />
            </div>
          ) : null}
        </div>

        {/* Card Info & Quick Preview Action */}
        <div className="flex flex-1 flex-col justify-between p-2.5 sm:p-3 bg-card">
          <div className="space-y-1">
            <Link to="/anime/$animeId" params={{ animeId: anime.id }} className="block group/title">
              <h3
                className={cn(
                  "line-clamp-2 font-display text-xs font-bold leading-snug text-card-foreground transition-colors group-hover/title:text-primary sm:text-sm min-h-[2.25rem] sm:min-h-[2.5rem]",
                  featured && "text-sm sm:text-base min-h-[2.5rem]",
                )}
                title={anime.title}
              >
                {anime.title}
              </h3>
            </Link>

            <p className="truncate text-[11px] font-medium text-muted-foreground">
              {subtitle || "Anime Sub Indo"}
            </p>
          </div>

          {/* Bottom quick preview trigger row */}
          <div className="mt-2.5 pt-2 border-t border-border/40 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setPreviewOpen(true);
              }}
              title="Pratinjau Cepat Anime"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-primary transition-colors cursor-pointer"
            >
              <Info className="h-3 w-3" />
              <span>Pratinjau</span>
            </button>

            <Link
              to="/anime/$animeId"
              params={{ animeId: anime.id }}
              className="text-[11px] font-semibold text-primary hover:underline"
            >
              Detail
            </Link>
          </div>
        </div>
      </div>

      {/* Quick Preview Modal (lazy, hanya setelah dibuka) */}
      {previewOpen ? (
        <Suspense fallback={null}>
          <AnimeQuickPreviewModal anime={anime} open={previewOpen} onOpenChange={setPreviewOpen} />
        </Suspense>
      ) : null}
    </>
  );
});
