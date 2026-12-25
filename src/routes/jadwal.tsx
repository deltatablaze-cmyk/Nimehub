import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CalendarDays, Clapperboard, Play, ChevronRight, Sparkles } from "lucide-react";
import { ErrorState, LoadingState, SectionTitle } from "@/components/anime/StateViews";
import { SCHEDULE_DAYS } from "@/lib/anime-types";
import { scheduleQuery, currentDayName } from "@/lib/queries";
import { PosterImage } from "@/components/anime/PosterImage";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/jadwal")({
  loader: async ({ context }) => {
    try {
      await Promise.race([
        context.queryClient.ensureQueryData(scheduleQuery()),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
    } catch { /* client fallback */ }
  },
  head: () => ({
    links: [{ rel: "canonical", href: "https://nimehub.my.id/jadwal" }],
    meta: [
      { title: "Jadwal Rilis Anime Mingguan : NimeHub" },
      {
        name: "description",
        content:
          "Jadwal rilis anime episode baru subtitle Indonesia setiap hari dari Senin sampai Minggu.",
      },
      { property: "og:title", content: "Jadwal Rilis Anime Mingguan : NimeHub" },
      { property: "og:description", content: "Jadwal rilis anime mingguan subtitle Indonesia." },
    ],
  }),
  component: SchedulePage,
});

function titleCase(day: string) {
  return day.charAt(0).toUpperCase() + day.slice(1).toLowerCase();
}

function SchedulePage() {
  const { data, isPending, error, refetch } = useQuery(scheduleQuery());
  const currentDay = currentDayName();
  const [selectedDay, setSelectedDay] = useState<string>("ALL");

  const isTodayDay = (day: string) => day.toLowerCase() === currentDay.toLowerCase();
  // Urutan kronologis bergulir mulai hari ini: Sabtu/Minggu yang
  // sedang berjalan tidak lagi terlempar ke ujung kanan.
  const todayIdx = Math.max(
    0,
    SCHEDULE_DAYS.findIndex((d) => d.toLowerCase() === currentDay.toLowerCase()),
  );
  const orderedDays = [...SCHEDULE_DAYS.slice(todayIdx), ...SCHEDULE_DAYS.slice(0, todayIdx)];

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <SectionTitle title="Jadwal Rilis Mingguan" icon={CalendarDays} />
        <button
          onClick={() => setSelectedDay(currentDay)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary bg-primary/10 hover:bg-primary/20 px-3.5 py-1.5 rounded-full self-start sm:self-auto transition cursor-pointer"
        >
          <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
          Hari ini: {titleCase(currentDay)}
          <Sparkles className="h-3 w-3 ml-0.5 text-primary" />
        </button>
      </div>

      {/* Day Filter Pills */}
      <div className="edge-fade no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
        <button
          onClick={() => setSelectedDay("ALL")}
          className={cn(
            "press-soft rounded-full px-4 py-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer",
            selectedDay === "ALL"
              ? "bg-primary text-primary-foreground shadow-xs"
              : "bg-card border border-border/80 text-foreground hover:bg-accent",
          )}
        >
          Semua Hari
        </button>
        {orderedDays.map((day) => {
          const isToday = isTodayDay(day);
          const isSelected = selectedDay.toLowerCase() === day.toLowerCase();
          return (
            <button
              key={day}
              onClick={() => setSelectedDay(day)}
              className={cn(
                "press-soft relative inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer",
                isSelected
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : isToday
                    ? "border border-primary/50 bg-primary/10 text-primary hover:bg-primary/20"
                    : "border border-border/80 bg-card text-foreground hover:bg-accent",
              )}
            >
              {titleCase(day)}
              {isToday ? (
                <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
              ) : null}
            </button>
          );
        })}
      </div>

      {isPending ? <LoadingState label="Memuat jadwal rilis mingguan..." /> : null}
      {error ? <ErrorState error={error} onRetry={() => refetch()} /> : null}

      {data ? (
        <div className="space-y-8">
          {orderedDays.filter(
            (day) => selectedDay === "ALL" || selectedDay.toLowerCase() === day.toLowerCase(),
          ).map((day) => {
            const items =
              data[day] ??
              data[titleCase(day)] ??
              data[day.toUpperCase()] ??
              data[day.toLowerCase()] ??
              [];
            const isToday = isTodayDay(day);
            return (
              <section key={day} className="space-y-3">
                <div className="flex items-baseline justify-between border-b border-border/60 pb-2">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-lg font-bold tracking-tight text-foreground">
                      {titleCase(day)}
                    </h3>
                    {isToday ? (
                      <span className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-extrabold text-primary-foreground">
                        HARI INI
                      </span>
                    ) : null}
                  </div>
                  <span className="text-xs font-semibold text-muted-foreground">
                    {items.length} Anime
                  </span>
                </div>

                {items.length === 0 ? (
                  <div className="rounded-2xl border border-border/60 bg-card/40 p-6 text-center text-xs text-muted-foreground space-y-2">
                    <p>Belum ada jadwal anime untuk hari {titleCase(day)}.</p>
                    {selectedDay !== "ALL" && (
                      <button
                        type="button"
                        onClick={() => setSelectedDay("ALL")}
                        className="inline-block text-xs font-semibold text-primary hover:underline cursor-pointer pt-1"
                      >
                        Tampilkan Semua Hari
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((anime) => {
                      const isExternal = anime.id.startsWith("ext_");
                      return (
                        <Link
                          key={anime.id}
                          {...(isExternal
                            ? { to: "/cari" as const, search: { q: anime.title, page: 1, genre: "", status: "all" } }
                            : { to: "/anime/$animeId" as const, params: { animeId: anime.id } })}
                          className="press-soft group flex items-center gap-3 rounded-2xl border border-border/80 bg-card p-2.5 shadow-2xs transition hover:border-primary/50 hover:bg-accent"
                        >
                          <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-xl border border-border/60 bg-muted">
                            <PosterImage
                              poster={anime.poster}
                              title={anime.title}
                              className="h-full w-full object-cover transition-transform group-hover:scale-105"
                              sizes="48px"
                              widths={[96, 144]}
                            />
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <h4 className="line-clamp-2 text-xs font-bold text-foreground group-hover:text-primary transition-colors">
                              {anime.title}
                            </h4>
                            <div className="flex items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                                <Play className="h-2.5 w-2.5 text-primary fill-current" />
                                {isExternal ? "Cari Judul" : "Lihat Episode"}
                              </span>
                              {anime.latestReleaseDate ? (
                                <span className="text-[11px] font-semibold text-primary">
                                  {anime.latestReleaseDate}
                                </span>
                              ) : null}
                              {anime.type ? (
                                <span className="rounded bg-muted px-1 py-0.2 text-[9px] font-semibold text-muted-foreground">
                                  {anime.type}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-transform group-hover:translate-x-0.5 mr-1" />
                        </Link>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
