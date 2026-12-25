import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Tag, Sparkles, ShieldAlert } from "lucide-react";
import { AnimeGrid } from "@/components/anime/AnimeGrid";
import { Pagination } from "@/components/anime/Pagination";
import { ErrorState, GridSkeleton, SectionTitle } from "@/components/anime/StateViews";
import { genreAnimeQuery } from "@/lib/queries";
import { ALL_GENRE_OPTIONS } from "@/lib/anime-types";

export const Route = createFileRoute("/genre/$genreId")({
  validateSearch: (search: Record<string, unknown>) => ({
    page: search["page"] ? Math.min(999, Math.max(1, Math.floor(Number(search["page"]) || 1))) : undefined,
    name: search["name"] ? String(search["name"]) : undefined,
  }),
  loader: async ({ context, params, location }) => {
    const page = Number(new URLSearchParams(location.searchStr).get("page") ?? 1) || 1;
    const adult = ["hentai", "erotica"].includes(params.genreId.toLowerCase());
    const known = ALL_GENRE_OPTIONS.some((g) => g.id === params.genreId.toLowerCase()) || ["school-life","yaoi","yuri","scifi"].includes(params.genreId.toLowerCase());
    if (!adult && known) {
      try { await context.queryClient.ensureQueryData(genreAnimeQuery(params.genreId, page)); } catch { /* client fallback */ }
    }
  },
  head: ({ params, search }) => {
    const name =
      ALL_GENRE_OPTIONS.find((g) => g.id === params.genreId.toLowerCase())?.name ??
      params.genreId.replace(/-/g, " ");
    const url = `https://nimehub.my.id/genre/${encodeURIComponent(params.genreId)}${(search?.page ?? 1) > 1 ? `?page=${search.page}` : ""}`;
    return {
      links: [{ rel: "canonical", href: url }],
      meta: [
        { title: `Anime Genre ${name} : NimeHub` },
        { property: "og:url", content: url },
        {
          name: "description",
          content: `Kumpulan anime bergenre ${name} dengan subtitle Indonesia.`,
        },
        { property: "og:title", content: `Anime Genre ${name} : NimeHub` },
        {
          property: "og:description",
          content: `Kumpulan anime bergenre ${name} subtitle Indonesia.`,
        },
      ],
    };
  },
  component: GenreDetailPage,
});

const GENRE_ALIAS: Record<string,string> = {"school-life":"school","yaoi":"boys-love","yuri":"girls-love","scifi":"sci-fi","science-fiction":"sci-fi","demon":"demons","superpower":"super-power"};
function GenreDetailPage() {
  const params = Route.useParams();
  const genreId = GENRE_ALIAS[params.genreId.toLowerCase()] ?? params.genreId;
  const page = Route.useSearch().page ?? 1;
  const navigate = useNavigate();
  const isAdultGenre = ["hentai","erotica"].includes(genreId.toLowerCase());
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  useEffect(() => {
    try { setAdultConfirmed(localStorage.getItem("nimehub-adult-ok") === "1"); } catch { /* abaikan */ }
  }, []);
  const { data, isPending, error, refetch } = useQuery({
    ...genreAnimeQuery(genreId, page),
    enabled: Boolean(ALL_GENRE_OPTIONS.some((g) => g.id === genreId.toLowerCase())) && (!isAdultGenre || adultConfirmed),
  });

  const displayName =
    ALL_GENRE_OPTIONS.find((g) => g.id === genreId.toLowerCase())?.name ??
    genreId.replace(/-/g, " ");
  const confirmAdult = () => {
    try {
      localStorage.setItem("nimehub-adult-ok", "1");
    } catch {
      // abaikan, konfirmasi tetap berlaku untuk sesi ini
    }
    setAdultConfirmed(true);
  };

  if (!ALL_GENRE_OPTIONS.some((g) => g.id === genreId.toLowerCase())) {
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <SectionTitle title="Genre Tidak Ditemukan" icon={Tag} />
        <p className="text-sm text-muted-foreground">
          Genre “{genreId}” tidak ada dalam daftar genre NimeHub.{" "}
          <Link to="/genre" className="font-bold text-primary hover:underline">Lihat semua genre</Link>
        </p>
      </div>
    );
  }

  if (isAdultGenre && !adultConfirmed) {
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <SectionTitle title={`Genre: ${displayName}`} icon={Tag} />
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
          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={confirmAdult}
              className="inline-flex items-center rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-red-500 transition-all cursor-pointer"
            >
              Saya Berusia 18+, Lanjutkan
            </button>
            <Link
              to="/"
              className="inline-flex items-center rounded-xl border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-secondary transition-all"
            >
              Kembali ke Beranda
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
      <div className="flex items-center gap-2">
        <SectionTitle title={`Genre: ${displayName}`} icon={Tag} />
        {isAdultGenre ? (
          <span className="rounded-sm bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">18+</span>
        ) : null}
      </div>
      {isPending ? <GridSkeleton /> : null}
      {error ? <ErrorState error={error} onRetry={() => refetch()} /> : null}
      {data ? (
        data.items.length > 0 ? (
          <>
            <AnimeGrid
              items={
                isAdultGenre
                  ? data.items.map((item) => ({
                      ...item,
                      genres: [...(item.genres ?? []), "Hentai"],
                    }))
                  : data.items
              }
            />
            <Pagination
              page={page}
              hasNext={data.hasNext}
              onChange={(next) =>
                navigate({
                  to: "/genre/$genreId",
                  params: { genreId },
                  search: { page: next, name: displayName },
                })
              }
            />
          </>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-card/40 p-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary mb-3">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="font-display text-lg font-bold text-foreground">
              Belum Ada Anime di Genre Ini
            </h3>
            <p className="mt-1 text-xs sm:text-sm text-muted-foreground max-w-md">
              Koleksi anime untuk genre ini sedang diperbarui. Coba jelajahi genre lainnya atau cari
              anime favoritmu.
            </p>
            <div className="mt-5 flex items-center gap-3">
              <Link
                to="/genre"
                className="inline-flex items-center rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-xs hover:bg-primary/90 transition-all"
              >
                Lihat Semua Genre
              </Link>
              <Link
                to="/"
                className="inline-flex items-center rounded-xl border border-border bg-card px-4 py-2 text-xs font-medium text-foreground hover:bg-secondary transition-all"
              >
                Kembali ke Beranda
              </Link>
            </div>
          </div>
        )
      ) : null}
    </div>
  );
}
