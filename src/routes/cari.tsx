import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState, useEffect, useMemo } from "react";
import { Search, SlidersHorizontal, Filter, X, Film, ShieldAlert } from "lucide-react";
import { AnimeListRow } from "@/components/anime/AnimeListRow";
import { Pagination } from "@/components/anime/Pagination";
import { ErrorState, GridSkeleton, SectionTitle } from "@/components/anime/StateViews";
import { searchQuery, genreAnimeQuery } from "@/lib/queries";
import { parseId, toAnimeId, toEpisodeId } from "@/lib/sources/ids";
import { GenreFilterBar, ALL_GENRE_OPTIONS } from "@/components/anime/GenreFilterBar";
import { SearchFilterPanel } from "@/components/anime/SearchFilterPanel";
import { cn } from "@/lib/utils";
import { TopSearchChips } from "@/components/anime/TopSearchChips";
import { addRecentSearch } from "@/lib/recent-searches";
import { RecentSearchesBar } from "@/components/anime/RecentSearchesBar";

export const Route = createFileRoute("/cari")({
  validateSearch: (search: Record<string, unknown>) => ({
    q: search["q"] ? String(search["q"]) : undefined,
    page: search["page"] ? Math.min(999, Math.max(1, Math.floor(Number(search["page"]) || 1))) : undefined,
    genre: search["genre"] ? String(search["genre"]) : undefined,
    status: search["status"] ? String(search["status"]) : undefined,
    year: search["year"] ? String(search["year"]) : undefined,
  }),
  loader: async ({ context, location }) => {
    const sp = new URLSearchParams(location.searchStr);
    const q = (sp.get("q") ?? "").trim();
    const genre = (sp.get("genre") ?? "").trim();
    const page = Number(sp.get("page") ?? 1) || 1;
    if (["hentai", "erotica"].includes(genre.toLowerCase())) return;
    try {
      if (q) await context.queryClient.ensureQueryData(searchQuery(q, page));
      else if (genre) await context.queryClient.ensureQueryData(genreAnimeQuery(genre, page));
    } catch { /* client fallback */ }
  },
  head: () => ({
    links: [{ rel: "canonical", href: "https://nimehub.my.id/cari" }],
    meta: [
      { title: "Cari & Filter Anime : NimeHub" },
      {
        name: "description",
        content:
          "Cari judul anime subtitle Indonesia dan filter berdasarkan genre seperti Action, Slice of Life, atau Fantasy.",
      },
      { property: "og:title", content: "Cari & Filter Anime : NimeHub" },
      {
        property: "og:description",
        content:
          "Cari judul anime subtitle Indonesia dan filter berdasarkan genre seperti Action, Slice of Life, atau Fantasy.",
      },
    ],
  }),
  component: SearchPage,
});

function SearchPage() {
  const searchParams = Route.useSearch();
  const q = searchParams.q ?? "";
  const page = searchParams.page ?? 1;
  const genre = searchParams.genre ?? "";
  const status = searchParams.status ?? "all";
  const year = searchParams.year ?? "";
  const navigate = useNavigate();
  const [term, setTerm] = useState(q);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isAdultGenre = ["hentai","erotica"].includes(genre.trim().toLowerCase());
  const [adultConfirmed, setAdultConfirmed] = useState(false);

  useEffect(() => {
    if (!isAdultGenre) return;
    try {
      setAdultConfirmed(localStorage.getItem("nimehub-adult-ok") === "1");
    } catch {
      setAdultConfirmed(false);
    }
  }, [isAdultGenre]);

  const confirmAdult = () => {
    try {
      localStorage.setItem("nimehub-adult-ok", "1");
    } catch {
      // abaikan, konfirmasi tetap berlaku untuk sesi ini
    }
    setAdultConfirmed(true);
  };

  // If query is present, search by term. If query is empty but genre is selected, query by genre
  const activeTerm = q.trim();
  const activeGenre = genre.trim();

  const {
    data: searchData,
    isPending: isSearchPending,
    error: searchError,
    refetch: refetchSearch,
  } = useQuery({
    ...searchQuery(activeTerm, page),
    enabled: Boolean(activeTerm && (!isAdultGenre || adultConfirmed)),
  });

  const {
    data: genreData,
    isPending: isGenrePending,
    error: genreError,
    refetch: refetchGenre,
  } = useQuery({
    ...genreAnimeQuery(activeGenre, page),
    enabled: Boolean(!activeTerm && activeGenre && (!isAdultGenre || adultConfirmed)),
  });

  const rawItems = useMemo(
    () =>
      activeTerm
        ? (searchData?.items ?? [])
        : activeGenre
          ? (genreData?.items ?? [])
          : (searchData?.items ?? []),
    [activeTerm, activeGenre, searchData?.items, genreData?.items],
  );
  const isPending = activeTerm ? isSearchPending : activeGenre ? isGenrePending : false;
  const error = activeTerm ? searchError : activeGenre ? genreError : null;
  const hasNext = activeTerm ? searchData?.hasNext : activeGenre ? genreData?.hasNext : false;

  useEffect(() => {
    setTerm(q);
  }, [q]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = term.trim();
    if (!clean && !genre) return;

    // Detect if the user pasted a direct full URL or internal prefixed ID
    const isExplicitUrlOrId =
      clean.startsWith("http://") ||
      clean.startsWith("https://") ||
      clean.startsWith("/") ||
      /^(?:ai|na|gm|aw|stk|sh|ks|nn|ng|ab)_(?:ep_)?[a-z0-9_-]+/i.test(clean);

    if (isExplicitUrlOrId) {
      const parsed = parseId(clean);
      if (parsed) {
        if (parsed.kind === "episode") {
          navigate({
            to: "/watch/$episodeId",
            params: { episodeId: toEpisodeId(parsed.source, parsed.slug) },
          });
          return;
        }
        if (parsed.kind === "anime") {
          navigate({
            to: "/anime/$animeId",
            params: { animeId: toAnimeId(parsed.source, parsed.slug) },
          });
          return;
        }
      }
    }

    // Save valid search keyword to recent searches in localStorage
    if (clean) {
      addRecentSearch(clean);
    }

    // Default to status: 'all' when searching by keyword so finished seasons (e.g. Season 2) are not hidden
    navigate({ to: "/cari", search: { q: clean, page: 1, genre, status: "all", year: "" } });
  };

  const handleSelectRecentQuery = (recentTerm: string) => {
    setTerm(recentTerm);
    addRecentSearch(recentTerm);
    navigate({ to: "/cari", search: { q: recentTerm, page: 1, genre: "", status: "all", year: "" } });
  };

  const handleSelectGenre = (genreId: string | null) => {
    navigate({
      to: "/cari",
      search: { q, page: 1, genre: genreId || "", status, year },
    });
  };

  const handleSelectStatus = (newStatus: string) => {
    navigate({
      to: "/cari",
      search: { q, page: 1, genre, status: newStatus, year },
    });
  };

  // Filter items by status and genre
  const filteredItems = useMemo(() => {
    const currentYear = new Date().getFullYear();
    return rawItems.filter((anime) => {
      // 1. Status Filter
      const yearNum = anime.year ? parseInt(anime.year, 10) : null;
      const isPastYear = yearNum !== null && yearNum > 1900 && yearNum < currentYear;
      const isCompleted =
        /tamat|complete|finish|selesai|ended/i.test(anime.status ?? "") ||
        (isPastYear && !/ongoing|tayang/i.test(anime.status ?? ""));
      const isOngoing = !isCompleted && /ongoing|tayang/i.test(anime.status ?? "");

      const statusKnown = Boolean(anime.status) || yearNum !== null;
      if (status === "ongoing" && statusKnown && !isOngoing) return false;
      if (status === "completed" && statusKnown && !isCompleted) return false;
      if (year && yearNum !== null) {
        if (year === "< 2020" ? yearNum >= 2020 : yearNum !== parseInt(year, 10)) return false;
      }

      // 2. Genre Filter (if searched with term and also filtered by genre)
      // activeGenre adalah slug (mis. "slice-of-life"), nama genre di
      // kartu memakai spasi ("Slice of Life"): cocokkan lewat nama
      // kanonis, bukan substring slug yang tidak pernah cocok untuk
      // genre bertanda hubung. Judul tidak ikut dicocokkan supaya
      // anime tidak masuk genre hanya karena judulnya mengandung kata.
      if (activeTerm && activeGenre) {
        const genreName =
          ALL_GENRE_OPTIONS.find(
            (g) => g.id === activeGenre.trim().toLowerCase(),
          )?.name ?? activeGenre;
        // Genre kartu sering belum ter-enrich: kosong = belum tahu,
        // jangan buang hasil pencarian (cinta+Romance jadi 0).
        const known = (anime.genres?.length ?? 0) > 0;
        const matches = Boolean(
          anime.genres?.some(
            (g) => g.toLowerCase() === genreName.toLowerCase(),
          ),
        );
        if (known && !matches) return false;
      }

      return true;
    });
  }, [rawItems, status, year, activeTerm, activeGenre]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:py-8">
      <SectionTitle title="Cari & Filter Anime" icon={Search} />

      {/* Main Search Input Form */}
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Cari judul Romaji atau Inggris (mis. Yuru Camp, Laid-Back Camp, Attack on Titan)..."
          className="h-11 flex-1 rounded-full border border-border bg-card px-4 text-sm text-card-foreground outline-hidden placeholder:text-muted-foreground focus:border-primary shadow-2xs"
        />
        <button
          type="submit"
          className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 cursor-pointer shadow-xs active:scale-95"
        >
          <Search className="h-4 w-4" />
          <span>Cari</span>
        </button>
      </form>

      {/* Genre Filter Bar & Dropdown Menu */}
      <GenreFilterBar
        activeGenreId={activeGenre || null}
        onSelectGenre={handleSelectGenre}
        onOpenSidebar={() => setSidebarOpen(true)}
      />

      {/* Quick Status Filter Tabs */}
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground mr-1 hidden sm:inline">
            Status:
          </span>
          {[
            { id: "all", label: "Semua" },
            { id: "ongoing", label: "Ongoing" },
            { id: "completed", label: "Tamat" },
          ].map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => handleSelectStatus(st.id)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                status === st.id
                  ? "bg-primary text-primary-foreground shadow-2xs font-bold"
                  : "bg-secondary/50 text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              {st.label}
            </button>
          ))}
        </div>

        {/* Active Filter Clear Tag */}
        {activeGenre || status !== "all" ? (
          <button
            type="button"
            onClick={() =>
              navigate({ to: "/cari", search: { q, page: 1, genre: "", status: "all", year: "" } })
            }
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
          >
            <X className="h-3 w-3" />
            <span>Reset Filter</span>
          </button>
        ) : null}
      </div>

      {/* Quick Recent Searches Bar */}
      <RecentSearchesBar onSelectQuery={handleSelectRecentQuery} />

      {isAdultGenre && !adultConfirmed ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-red-500/30 bg-card/40 p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-600/15 text-red-500 mb-3">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <span className="rounded-sm bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">18+</span>
          <h3 className="mt-3 font-display text-lg font-bold text-foreground">
            Konten Khusus Dewasa
          </h3>
          <p className="mt-1 text-xs sm:text-sm text-muted-foreground max-w-md">
            Genre ini berisi anime hentai/seksual untuk penonton berusia 18 tahun ke atas.
            Lanjutkan hanya bila kamu sudah cukup umur.
          </p>
          <button
            type="button"
            onClick={confirmAdult}
            className="mt-5 inline-flex items-center rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-red-500 transition-all cursor-pointer"
          >
            Saya Berusia 18+, Lanjutkan
          </button>
        </div>
      ) : null}

      {!activeTerm && !activeGenre ? (
        <div className="py-12 text-center text-sm text-muted-foreground space-y-3">
          <Film className="h-10 w-10 mx-auto text-muted-foreground/40" />
          <p className="font-medium text-foreground">Mulai Cari atau Pilih Kategori Genre</p>
          <p className="text-xs max-w-sm mx-auto">
            Ketik kata kunci judul anime di atas atau pilih genre seperti Action, Slice of Life,
            atau Fantasy untuk memfilter katalog.
          </p>
          <TopSearchChips />
        </div>
      ) : null}

      {isPending && (!isAdultGenre || adultConfirmed) ? <GridSkeleton count={6} /> : null}
      {error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            if (activeTerm) refetchSearch();
            else refetchGenre();
          }}
        />
      ) : null}

      {(activeTerm || activeGenre) && !isPending && filteredItems.length > 0 && (!isAdultGenre || adultConfirmed) ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
            <span>
              Hasil{" "}
              {activeGenre
                ? `Genre "${ALL_GENRE_OPTIONS.find((g) => g.id === activeGenre)?.name || activeGenre}"`
                : ""}{" "}
              {activeTerm ? `Pencarian "${activeTerm}"` : ""} ({filteredItems.length} anime di halaman ini)
            </span>
            {status !== "all" ? (
              <span className="text-primary font-bold capitalize">Status: {status}</span>
            ) : null}
          </div>
          <div className="space-y-2">
            {filteredItems.map((anime) => (
              <AnimeListRow key={anime.id} anime={anime} />
            ))}
          </div>
          <Pagination
            page={page}
            hasNext={Boolean(hasNext)}
            onChange={(next) => navigate({ to: "/cari", search: { q, page: next, genre, status, year } })}
          />
        </div>
      ) : null}

      {(activeTerm || activeGenre) && !isPending && filteredItems.length === 0 && (!isAdultGenre || adultConfirmed) ? (
        <div className="py-12 text-center text-sm text-muted-foreground space-y-2">
          <p className="font-semibold text-foreground">Tidak Ditemukan Anime yang Cocok</p>
          <p className="text-xs">
            {activeTerm
              ? `Tidak ditemukan anime dengan kata kunci "${activeTerm}" ${activeGenre ? `pada genre "${activeGenre}"` : ""}.`
              : `Belum ada anime untuk kombinasi filter ini.`}
          </p>
          {hasNext ? (
            <Pagination
              page={page}
              hasNext={Boolean(hasNext)}
              onChange={(next) => navigate({ to: "/cari", search: { q, page: next, genre, status, year } })}
            />
          ) : null}
        </div>
      ) : null}

      {/* Filter Sidebar Drawer */}
      <SearchFilterPanel open={sidebarOpen} onOpenChange={setSidebarOpen} />
    </div>
  );
}
