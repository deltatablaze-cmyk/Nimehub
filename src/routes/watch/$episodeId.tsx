import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { VideoPlayer, type FailedServerLog } from "@/components/anime/VideoPlayer";
import { ShareButton } from "@/components/anime/ShareButton";
import { WatchEnhancements } from "@/components/anime/WatchEnhancements";
import { ErrorState, LoadingState } from "@/components/anime/StateViews";
import { animeDetailQuery, streamQuery } from "@/lib/queries";
import { formatReleaseDate } from "@/lib/format-date";
import { fetchResolveServer } from "@/lib/anime.functions";
import { checkClerkCanWatch } from "@/lib/clerk.functions";
import { saveHistory, readHistory, updateHistoryProgress, resumePositionFor } from "@/lib/history";
import { flushActivitySync } from "@/lib/activity-sync";
import { cn } from "@/lib/utils";
import {
  DownloadCloud,
  Layers,
  HardDrive,
  CheckCircle2,
  Play,
  WifiOff,
  Sparkles,
  CheckCheck,
  ChevronRight,
  Download,
  FastForward,
  Info,
  List,
  Loader2,
  Search,
  Server,
  SkipBack,
  SkipForward,
} from "lucide-react";
import {
  startOrResumeDownload,
  getOfflineEpisodes,
  deleteOfflineEpisode,
  type OfflineEpisode,
} from "@/lib/download-manager";
import { OfflinePlayerModal } from "@/components/anime/OfflinePlayerModal";
const EpisodeComments = lazy(() =>
  import("@/components/anime/EpisodeComments").then((m) => ({ default: m.EpisodeComments })),
);
const AuthModal = lazy(() =>
  import("@/components/anime/AuthModal").then((m) => ({ default: m.AuthModal })),
);
import { episodeNumberFromSlug, titleFromSlug } from "@/lib/title-from-slug";

export const Route = createFileRoute("/watch/$episodeId")({
  validateSearch: (search: Record<string, unknown>) => ({
    a: search["a"] ? String(search["a"]) : undefined,
    autoplay:
      search["autoplay"] === "1" || search["autoplay"] === "true" || search["autoplay"] === true,
  }),
  loaderDeps: ({ search }) => ({ a: search.a }),
  // Streaming terkunci sebelum login (24 Des 2026): belum masuk ->
  // panel login Clerk, lalu kembali ke episode ini setelah masuk.
  beforeLoad: async ({ params, search }) => {
    const { canWatch } = await checkClerkCanWatch();
    if (!canWatch) {
      const returnPath =
        `/watch/${encodeURIComponent(params.episodeId)}` +
        (search.a ? `?a=${encodeURIComponent(search.a)}` : "");
      throw redirect({
        to: "/masuk/$",
        params: { _splat: "" },
        search: { redirect_url: returnPath },
      });
    }
  },
  // Judul dari data anime asli (param a) bila termuat cepat; stream
  // TIDAK ditunggu di loader (resolusi server bisa lama). Fallback:
  // judul manusiawi dari slug episode + nomor episode.
  loader: async ({ context, deps, params }) => {
    // Stream mulai di loader (sesudah auth beforeLoad) paralel
    // dengan detail: menghangatkan cache server/D1 dan query
    // client, bukan menunggu render lalu baru fetchStream.
    void context.queryClient.prefetchQuery(streamQuery(params.episodeId));
    if (!deps.a) return null;
    try {
      const detail = await Promise.race([
        context.queryClient.ensureQueryData(animeDetailQuery(deps.a)),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
      ]);
      if (!detail) return null;
      return { title: detail.title, poster: detail.poster };
    } catch {
      return null;
    }
  },
  head: ({ params, loaderData }) => {
    const ep = episodeNumberFromSlug(params.episodeId);
    const base = loaderData?.title || titleFromSlug(params.episodeId).replace(/ Episode \d+$/i, "");
    const name = ep ? `${base} Episode ${ep}` : base;
    const url = `https://nimehub.my.id/watch/${encodeURIComponent(params.episodeId)}`;
    return {
      links: [{ rel: "canonical", href: url }],
      meta: [
        { title: `Nonton ${name} : NimeHub` },
        { property: "og:url", content: url },
        { name: "twitter:title", content: `Nonton ${name} : NimeHub` },
        {
          name: "description",
          content: `Streaming ${name} subtitle Indonesia dengan pilihan resolusi dan server cepat.`,
        },
        { property: "og:title", content: `Nonton ${name} : NimeHub` },
        {
          property: "og:description",
          content: `Streaming ${name} subtitle Indonesia.`,
        },
        ...(loaderData?.poster && /^https:\/\//i.test(loaderData.poster)
          ? [{ property: "og:image", content: loaderData.poster }]
          : []),
      ],
    };
  },
  component: WatchPage,
});

function WatchPage() {
  const { episodeId } = Route.useParams();
  const { a: searchAnimeId, autoplay: searchAutoplay } = Route.useSearch();
  const navigate = useNavigate();
  const [isTheater, setIsTheater] = useState(false);
  const [isAmbient, setIsAmbient] = useState(false);
  const [isSleepTriggered, setIsSleepTriggered] = useState(false);
  const [autoNext, setAutoNext] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("nonton-auto-next") !== "false";
  });
  const [isAutoPlayActive, setIsAutoPlayActive] = useState<boolean>(() => Boolean(searchAutoplay));
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [adultConfirmed, setAdultConfirmed] = useState(false);
  useEffect(() => {
    try { setAdultConfirmed(localStorage.getItem("nimehub-adult-ok") === "1"); } catch { /* abaikan */ }
  }, []);

  // knownAnimeId terikat episode pemiliknya + param a baru didahulukan:
  // pindah serial tidak boleh memakai anime episode sebelumnya.
  const [knownAnime, setKnownAnime] = useState<{ episodeId: string; animeId: string }>({ episodeId: "", animeId: "" });
  const resolvedAnimeId = searchAnimeId || (knownAnime.episodeId === episodeId ? knownAnime.animeId : "");
  const anime = useQuery({
    ...animeDetailQuery(resolvedAnimeId),
    enabled: Boolean(resolvedAnimeId),
  });
  const adultFromDetail = (anime.data?.genres ?? []).some((g) => g.toLowerCase() === "hentai");
  const stream = useQuery({
    ...streamQuery(episodeId),
    // Judul dewasa yang diketahui dari param a: jangan fetch stream
    // sebelum konfirmasi umur.
    enabled: !(searchAnimeId && adultFromDetail && !adultConfirmed),
  });
  // Tanpa param a, genre dewasa diketahui dari info stream: gerbang
  // tetap muncul sebelum player dirender.
  const isAdultTitle =
    adultFromDetail ||
    (stream.data?.info?.genreList ?? []).some((g) => /hentai/i.test(g.title) || /hentai/i.test(g.genreId));
  useEffect(() => {
    if (stream.data?.animeId) setKnownAnime({ episodeId, animeId: stream.data.animeId });
  }, [stream.data?.animeId, episodeId]);

  useEffect(() => {
    const ep = episodeNumberFromSlug(episodeId);
    const base = anime.data?.title || stream.data?.title;
    if (base) {
      const clean = base.replace(/\s*(?:sub\s*indo\s*)?(?:episode|ep)\s*\d+.*$/i, "").trim() || base;
      document.title = `Nonton ${ep ? `${clean} Episode ${ep}` : clean} : NimeHub`;
    }
  }, [anime.data?.title, stream.data?.title, episodeId]);

  // URL stream terikat episode pemiliknya: URL episode lama tidak
  // pernah bisa tampil di episode baru walau effect belum jalan /
  // resolusi server lama selesai terlambat (bug user: pindah episode
  // lewat list bawah player, judul berubah tapi video tidak).
  const [streamState, setStreamState] = useState<{ episodeId: string; url: string | null }>({
    episodeId,
    url: null,
  });
  const currentStreamUrl = streamState.episodeId === episodeId ? streamState.url : null;
  const setCurrentStreamUrl = useCallback(
    (url: string | null) => setStreamState({ episodeId, url }),
    [episodeId],
  );
  const [isResolving, setIsResolving] = useState(false);
  const [selectedQuality, setSelectedQuality] = useState<string | null>(null);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  // Kualitas terukur final dari resolveServer untuk server aktif:
  // label daftar bisa basi, label aktif mengikuti hasil ukur URL
  // yang benar-benar dimuat.
  const [resolvedQuality, setResolvedQuality] = useState<{
    serverId: string;
    quality: string;
  } | null>(null);
  // Reset pilihan server/kualitas sinkron saat render episode baru,
  // bukan menunggu effect: effect lama bisa kalah urutan dengan
  // effect kualitas sehingga server episode lama tetap terpilih.
  const resolveSeqRef = useRef(0);
  // Throttle simpan posisi: berkala tiap laporan berubah >=2 dtk,
  // seketika saat pause/selesai/flush (pagehide dari VideoPlayer).
  const lastSavedPositionRef = useRef<{ episodeId: string; pos: number } | null>(null);
  const failoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [episodeFilter, setEpisodeFilter] = useState("");
  // Merge riwayat akun yang selesai sebelum player mount harus
  // ikut terbaca initialTime sinkron lokal di bawah; merge tidak
  // pernah memblokir player (tanpa merge, posisi lokal dipakai).
  const [, setHistoryTick] = useState(0);
  const streamUrlRef = useRef<string | null>(null);
  useEffect(() => {
    streamUrlRef.current = currentStreamUrl;
  }, [currentStreamUrl]);
  useEffect(() => {
    // Sesudah player mount laporan posisi sendiri memicu
    // history-updated berkala; rerender hanya perlu sebelum itu.
    const onHistory = () => {
      if (!streamUrlRef.current) setHistoryTick((n) => n + 1);
    };
    window.addEventListener("history-updated", onHistory);
    return () => window.removeEventListener("history-updated", onHistory);
  }, []);
  const [lastEpisodeId, setLastEpisodeId] = useState(episodeId);
  if (lastEpisodeId !== episodeId) {
    setLastEpisodeId(episodeId);
    setSelectedQuality(null);
    setSelectedServerId(null);
    setResolvedQuality(null);
    setIsResolving(false);
    setEpisodeFilter("");
    setIsSleepTriggered(false);
  }

  // Pindah episode: kosongkan URL lama seketika agar video episode
  // sebelumnya tidak diputar di bawah judul episode baru.
  useEffect(() => {
    setCurrentStreamUrl(null);
    setFailedServerList([]);
    // Resolusi server episode lama yang selesai terlambat tidak boleh
    // menimpa stream episode baru.
    resolveSeqRef.current++;
    if (failoverTimerRef.current) clearTimeout(failoverTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId]);

  // Sync stream default URL on episode load
  const syncedEpisodeRef = useRef<string | null>(null);
  useEffect(() => {
    if (syncedEpisodeRef.current === episodeId) return;
    if (!stream.data?.defaultStreamingUrl && stream.isPending) return;
    syncedEpisodeRef.current = episodeId;
    if (stream.data?.defaultStreamingUrl) {
      setCurrentStreamUrl(stream.data.defaultStreamingUrl);
    }
    setSelectedServerId(null);
    setSelectedQuality(null);
    if (searchAutoplay) {
      setIsAutoPlayActive(true);
    }
  }, [episodeId, stream.data?.defaultStreamingUrl, stream.isPending, searchAutoplay]);

  // Server qualities
  const qualityGroups = useMemo(() => {
    return stream.data?.servers?.qualities ?? [];
  }, [stream.data?.servers?.qualities]);

  // Set default quality: prefer Sub Indo server with highest resolution first!
  useEffect(() => {
    if (!selectedQuality && qualityGroups.length > 0) {
      const defaultId = stream.data?.defaultServerId;
      if (defaultId) {
        const group = qualityGroups.find((q) =>
          q.serverList.some((srv) => srv.serverId === defaultId),
        );
        if (group) {
          setSelectedQuality(group.quality);
          if (!selectedServerId) setSelectedServerId(defaultId);
          return;
        }
      }
      const preferred =
        qualityGroups.find(
          (q) =>
            q.serverList.some((s) => s.title.includes("[SUB INDO]")) && q.quality.includes("1080"),
        ) ??
        qualityGroups.find(
          (q) =>
            q.serverList.some((s) => s.title.includes("[SUB INDO]")) && q.quality.includes("720"),
        ) ??
        qualityGroups.find((q) => q.serverList.some((s) => s.title.includes("[SUB INDO]"))) ??
        qualityGroups.find((q) => q.quality.includes("1080")) ??
        qualityGroups.find((q) => q.quality.includes("720")) ??
        qualityGroups[0];
      if (preferred) {
        setSelectedQuality(preferred.quality);
        const subIndoSrv =
          preferred.serverList.find((s) => s.title.includes("[SUB INDO]")) ??
          preferred.serverList[0];
        if (subIndoSrv && !selectedServerId) {
          setSelectedServerId(subIndoSrv.serverId);
        }
      }
    }
  }, [qualityGroups, selectedQuality, selectedServerId, stream.data?.defaultServerId]);

  const handleSelectQuality = (quality: string) => {
    setSelectedQuality(quality);
    const targetGroup = qualityGroups.find((q) => q.quality === quality);
    if (targetGroup && targetGroup.serverList.length > 0) {
      const subIndoSrv =
        targetGroup.serverList.find((s) => s.title.includes("[SUB INDO]")) ??
        targetGroup.serverList[0];
      if (subIndoSrv && subIndoSrv.serverId !== selectedServerId) {
        handleServerSelect(subIndoSrv.serverId);
      }
    }
  };

  // Semua server dari semua kualitas: daftar pilihan menampilkan
  // semuanya, tidak disembunyikan filter kualitas/bahasa.
  const allServers = useMemo(() => {
    const seen = new Set<string>();
    return qualityGroups
      .flatMap((q) => (q.serverList || []).map((srv) => ({ ...srv, quality: q.quality })))
      .filter((srv) => {
        if (seen.has(srv.serverId)) return false;
        seen.add(srv.serverId);
        return true;
      });
  }, [qualityGroups]);
  // Server aktif adalah server yang URL-nya benar dimuat (pilihan
  // user atau default backend), bukan allServers[0]: fallback lama
  // membuat activeQuality/preferredHeight milik server lain.
  const activeServer = useMemo(() => {
    const found =
      allServers.find((s) => s.serverId === selectedServerId) ??
      allServers.find((s) => s.serverId === stream.data?.defaultServerId);
    if (!found) return undefined;
    if (resolvedQuality && resolvedQuality.serverId === found.serverId) {
      const q = resolvedQuality.quality;
      const label = q.includes("1080")
        ? "1080p FHD"
        : q.includes("720")
          ? "720p HD"
          : q;
      return { ...found, quality: label };
    }
    return found;
  }, [allServers, selectedServerId, stream.data?.defaultServerId, resolvedQuality]);
  // selectedQuality selalu sinkron dengan server aktif (failover
  // lintas kualitas tidak meninggalkan label basi).
  useEffect(() => {
    if (activeServer?.quality && selectedQuality !== activeServer.quality) {
      setSelectedQuality(activeServer.quality);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeServer?.serverId, activeServer?.quality]);
  // Hitungan grup = server sehat unik (rusak/unduhan tidak dihitung).
  const healthyCount = useCallback(
    (list: Array<{ title: string; serverId: string }>) =>
      new Set(
        list
          .filter(
            (srv) =>
              !srv.title.includes("[UNDUHAN]") &&
              !/server error|diproses|tidak bisa ditampilkan/i.test(srv.title),
          )
          .map((srv) => srv.serverId),
      ).size,
    [],
  );

  const isCurrentSubIndo = useMemo(() => {
    // Hanya klaim Sub Indo bila server aktif memang berlabel [SUB INDO]
    // dari resolver; server tanpa label bahasa tidak boleh diklaim aktif.
    return Boolean(activeServer?.title.includes("[SUB INDO]"));
  }, [activeServer]);

  const bestSubIndoServer = useMemo(() => {
    const candidates = allServers
      .filter((srv) => srv.title.includes("[SUB INDO]") && !srv.title.includes("[UNDUHAN]"))
      .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
    const s = candidates[0];
    return s ? { quality: s.quality, serverId: s.serverId, title: s.title } : null;
  }, [allServers]);

  const [serverLanguageFilter, setServerLanguageFilter] = useState<"sub-indo" | "all">("all");

  // Automated Failover Tracking
  const [failedServerList, setFailedServerList] = useState<FailedServerLog[]>([]);
  const [autoFailoverEnabled, setAutoFailoverEnabled] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("nonton-auto-failover");
      return saved !== null ? saved === "true" : true;
    }
    return true;
  });

  const toggleAutoFailover = useCallback(() => {
    setAutoFailoverEnabled((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        localStorage.setItem("nonton-auto-failover", String(next));
      }
      return next;
    });
  }, []);

  const handleRecordFailedServer = useCallback(
    (serverId: string, reason?: string) => {
      const srv = qualityGroups
        .flatMap((q) => q.serverList)
        .find((s) => s.serverId === serverId);
      const title = srv?.title || serverId;
      setFailedServerList((prev) => {
        if (prev.some((f) => f.id === serverId)) return prev;
        return [...prev, { id: serverId, title, reason, timestamp: Date.now() }];
      });
    },
    [qualityGroups],
  );

  const handleResetFailedServers = useCallback(() => {
    setFailedServerList([]);
  }, []);

  // Reset failed servers when episode changes
  useEffect(() => {
    setFailedServerList([]);
  }, [episodeId]);

  // Handle server switch with automated failover support.
  // Ref mencegah ping-pong failover (closure failedServerList basi),
  // nomor urut mencegah resolusi terlambat menimpa pilihan terbaru,
  // dan kualitas aktif disinkronkan bila failover lintas kualitas.
  const episodeIdRef = useRef(episodeId);
  episodeIdRef.current = episodeId;
  const failedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    failedIdsRef.current = new Set(failedServerList.map((f) => f.id));
  }, [failedServerList]);
  const handleServerSelect = async (serverId: string, tried: Set<string> = new Set()) => {
    // Klik server aktif = retry eksplisit (stream gagal bisa dicoba lagi).
    const forEpisodeId = episodeId;
    const seq = ++resolveSeqRef.current;
    const group = qualityGroups.find((q) => q.serverList.some((s) => s.serverId === serverId));
    if (group) setSelectedQuality(group.quality);
    setSelectedServerId(serverId);
    setIsResolving(true);
    try {
      const res = await fetchResolveServer({ data: { serverId } });
      if (seq !== resolveSeqRef.current || forEpisodeId !== episodeIdRef.current) return;
      if (res.url) {
        if (res.quality && res.measured) {
          setResolvedQuality({ serverId, quality: res.quality });
        } else {
          setResolvedQuality(null);
        }
        setCurrentStreamUrl(res.url);
      } else {
        throw new Error("URL stream kosong dari penyedia server");
      }
    } catch (err) {
      if (seq !== resolveSeqRef.current || forEpisodeId !== episodeIdRef.current) return;
      console.error("Gagal mengganti server:", err);
      const errReason = err instanceof Error ? err.message : "Gagal me-resolve server";
      failedIdsRef.current.add(serverId);
      handleRecordFailedServer(serverId, errReason);
      if (autoFailoverEnabled) {
        const rank = (t: string) =>
          (/diproses|tidak bisa ditampilkan|server error/i.test(t) ? 3 : /sub\s*indo/i.test(t) ? 0 : /sub\s*eng/i.test(t) ? 2 : 1) * 10000 -
          (Number(t.match(/(1080|720|480|360)/)?.[1] ?? 0));
        // Anti-loop judul: id bertoken berganti tiap fetch ulang,
        // judul dasar yang sudah gagal tidak dicoba lagi.
        const baseTitle = (t: string) =>
          t
            .toLowerCase()
            .replace(/\[sub (indo|eng)\]/g, "")
            .replace(/\((sedang diproses|tidak bisa ditampilkan|server error)\)/g, "")
            .replace(/\(\d+\)\s*$/, "")
            .replace(/\s+/g, " ")
            .trim();
        const failedTitles = new Set(failedServerList.map((f) => baseTitle(f.title)));
        const all = qualityGroups.flatMap((q) => q.serverList)
          // Urutan bobot backend: terbukti memutar dulu, jalur
          // rusak (Nimegami/yourdesu/framing/proses) paling akhir.
          .sort(
            (a, b) =>
              (b.weight ?? -rank(b.title)) - (a.weight ?? -rank(a.title)),
          );
        const nextServer = all.find(
          (s) =>
            s.serverId !== serverId &&
            !tried.has(s.serverId) &&
            !failedIdsRef.current.has(s.serverId) &&
            !failedTitles.has(baseTitle(s.title)) &&
            !s.title.includes("[UNDUHAN]"),
        );
        if (nextServer) {
          const nextTried = new Set(tried).add(serverId);
          if (failoverTimerRef.current) clearTimeout(failoverTimerRef.current);
          failoverTimerRef.current = setTimeout(() => {
            if (forEpisodeId !== episodeIdRef.current) return;
            void handleServerSelect(nextServer.serverId, nextTried);
          }, 500);
          return;
        }
      }
    } finally {
      if (seq === resolveSeqRef.current) setIsResolving(false);
    }
  };

  // Episodes list from either anime detail query or stream info with accurate numbering
  const episodeList = useMemo(() => {
    // Gabungan detail + info stream: detail yang hanya berisi 1
    // episode tidak boleh menyembunyikan episode lain yang stream
    // tahu (Black Clover Ep1: list "1 Eps" padahal Ep2 ada).
    const byNumber = new Map<number, { id: string; number: number; title: string }>();
    for (const ep of anime.data?.episodes ?? []) {
      if (ep.number > 0) byNumber.set(ep.number, { id: ep.id, number: ep.number, title: ep.title });
    }
    for (const ep of stream.data?.info?.episodeList ?? []) {
      if (ep.eps > 0 && !byNumber.has(ep.eps)) {
        byNumber.set(ep.eps, { id: ep.episodeId, number: ep.eps, title: ep.title });
      }
    }
    // Episode berikutnya yang stream tahu selalu masuk list.
    const nextId = stream.data?.nextEpisodeId;
    if (nextId && ![...byNumber.values()].some((e) => e.id === nextId)) {
      const cur = [...byNumber.values()].find((e) => e.id === episodeId);
      const num = (cur?.number ?? 0) + 1;
      if (num > 1 && !byNumber.has(num)) {
        byNumber.set(num, { id: nextId, number: num, title: `Episode ${num}` });
      }
    }
    const rawList = [...byNumber.values()];

    return (rawList || []).map((ep) => {
      let num = ep.number;
      if (!num || num <= 0) {
        const match =
          ep.title?.match(/(?:episode|eps)[\s-]*(\d+)/i) ||
          ep.id?.match(/(?:episode|eps)[\s-]*(\d+)/i);
        if (match?.[1]) {
          num = parseInt(match[1], 10);
        }
      }
      return {
        ...ep,
        number: num || 0,
      };
    });
  }, [anime.data?.episodes, stream.data?.info?.episodeList, stream.data?.nextEpisodeId, episodeId]);

  const sortedEpisodes = useMemo(() => {
    return [...(episodeList || [])].sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  }, [episodeList]);

  const filteredEpisodes = useMemo(() => {
    if (!episodeFilter.trim()) return sortedEpisodes;
    const q = episodeFilter.toLowerCase().trim();
    return sortedEpisodes.filter(
      (ep) => String(ep.number ?? "").includes(q) || (ep.title || "").toLowerCase().includes(q),
    );
  }, [sortedEpisodes, episodeFilter]);

  const activeIndex = sortedEpisodes.findIndex((ep) => ep.id === episodeId);
  const prevEp = activeIndex > 0 ? sortedEpisodes[activeIndex - 1] : undefined;
  const nextEp =
    activeIndex >= 0 && activeIndex < sortedEpisodes.length - 1
      ? sortedEpisodes[activeIndex + 1]
      : undefined;

  const prevEpisodeId = prevEp?.id ?? stream.data?.prevEpisodeId ?? null;
  const nextEpisodeId = nextEp?.id ?? stream.data?.nextEpisodeId ?? null;

  // Derive next episode metadata from current series state
  const nextEpisodeMetadata = useMemo(() => {
    if (nextEp) {
      return {
        id: nextEp.id,
        number: nextEp.number,
        title: nextEp.title,
      };
    }
    if (stream.data?.nextEpisodeId) {
      const match = stream.data.info?.episodeList?.find(
        (e) => e.episodeId === stream.data?.nextEpisodeId,
      );
      return {
        id: stream.data.nextEpisodeId,
        number: match?.eps || (activeIndex >= 0 ? activeIndex + 2 : 2),
        title: match?.title || `Episode Berikutnya`,
      };
    }
    return null;
  }, [nextEp, stream.data, activeIndex]);

  // Silent auto-transition next episode handler without full page reload
  const triggerNextEpisode = () => {
    if (!nextEpisodeId) return;
    setIsAutoPlayActive(true);
    navigate({
      to: "/watch/$episodeId",
      params: { episodeId: nextEpisodeId },
      search: { a: resolvedAnimeId, autoplay: true },
    });
  };

  // Robust ended handler: fetch next episode from series state and perform silent auto-transition
  const handleEpisodeEnded = () => {
    if (!nextEpisodeId || !autoNext) return;
    setIsAutoPlayActive(true);
    triggerNextEpisode();
  };

  const toggleAutoNext = () => {
    const nextVal = !autoNext;
    setAutoNext(nextVal);
    localStorage.setItem("nonton-auto-next", String(nextVal));
  };

  // Save to history
  useEffect(() => {
    if (!stream.data || (isAdultTitle && !adultConfirmed)) return;
    const animeTitle = anime.data?.title || stream.data.title;
    const poster = anime.data?.poster || "";
    saveHistory({
      episodeId,
      animeId: resolvedAnimeId,
      animeTitle,
      episodeTitle: stream.data.title,
      poster,
      episodeNumber: episodeNumberFromSlug(episodeId) ?? undefined,
      watchedAt: Date.now(),
    });
  }, [stream.data, anime.data, resolvedAnimeId, episodeId]);


  // Offline Episode State & Synchronization
  const [offlineEpisode, setOfflineEpisode] = useState<OfflineEpisode | null>(null);
  const [offlinePlayerOpen, setOfflinePlayerOpen] = useState(false);
  const [isStartingDownload, setIsStartingDownload] = useState(false);

  useEffect(() => {
    const checkOffline = async () => {
      try {
        const all = await getOfflineEpisodes();
        const found = all.find((e) => e.episodeId === episodeId);
        setOfflineEpisode(found || null);
      } catch {
        // no-op
      }
    };
    checkOffline();
    window.addEventListener("nonton-downloads-updated", checkOffline);
    return () => window.removeEventListener("nonton-downloads-updated", checkOffline);
  }, [episodeId]);

  const handleStartOfflineDownload = async (customUrl?: string, customQuality?: string) => {
    const targetUrl = customUrl || currentStreamUrl;
    // Unduhan offline hanya untuk berkas direct MP4/WebM: embed/MEGA/
    // HLS yang disimpan sebagai MP4 tidak bisa diputar offline.
    const decoded = (() => { try { return decodeURIComponent(targetUrl ?? ""); } catch { return targetUrl ?? ""; } })();
    if (targetUrl && (/embed-proxy|mega\.nz|\.m3u8/i.test(decoded) || !/\.(mp4|webm|mkv)(\?|&|$)/i.test(decoded))) {
      alert("Server yang sedang aktif bukan berkas video langsung, jadi tidak bisa disimpan offline. Pilih server Direct (MP4) lalu coba lagi.");
      return;
    }
    if (!targetUrl) {
      alert("Stream URL belum tersedia. Silakan tunggu hingga server terhubung.");
      return;
    }
    // Label unduhan offline dari kualitas terukur server aktif,
    // bukan selectedQuality yang bisa basi/klaim grup lain.
    const quality = customQuality || activeServer?.quality || "Auto";
    setIsStartingDownload(true);
    try {
      const animeName = anime.data?.title || episodeData.title;
      const poster = anime.data?.poster || "";
      let epsNum = 1;
      const match = episodeId.match(/episode-(\d+)/i) || episodeData.title?.match(/(\d+)/);
      if (match?.[1]) epsNum = parseInt(match[1], 10);

      await startOrResumeDownload({
        episodeId,
        animeId: resolvedAnimeId,
        animeTitle: animeName,
        episodeTitle: episodeData.title,
        episodeNumber: epsNum,
        poster,
        quality,
        sourceUrl: targetUrl,
      });

      // Open download manager modal via global custom event
      window.dispatchEvent(new CustomEvent("open-download-manager"));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Gagal memulai unduhan");
    } finally {
      setIsStartingDownload(false);
    }
  };

  const [streamWaitTooLong, setStreamWaitTooLong] = useState(false);
  useEffect(() => {
    setStreamWaitTooLong(false);
    const timer = setTimeout(() => setStreamWaitTooLong(true), 20000);
    return () => clearTimeout(timer);
  }, [episodeId, stream.isFetching]);

  if (isAdultTitle && !adultConfirmed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-red-500/30 bg-card/40 p-12 text-center">
          <span className="rounded-sm bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">18+</span>
          <h1 className="mt-3 font-display text-lg font-bold text-foreground">Konten Khusus Dewasa</h1>
          <p className="mt-1 text-xs sm:text-sm text-muted-foreground max-w-md">
            Episode ini bergenre hentai/seksual untuk penonton berusia 18 tahun ke atas.
          </p>
          <button
            type="button"
            onClick={() => {
              try { localStorage.setItem("nimehub-adult-ok", "1"); } catch { /* sesi ini saja */ }
              setAdultConfirmed(true);
            }}
            className="mt-5 rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-500"
          >
            Saya sudah 18+
          </button>
        </div>
      </div>
    );
  }
  const isInitialLoading = stream.isPending && !stream.data && !currentStreamUrl;
  if (isInitialLoading && streamWaitTooLong) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <ErrorState
          error={new Error("Server streaming terlalu lama merespons. Coba lagi sebentar lagi.")}
          onRetry={() => {
            setStreamWaitTooLong(false);
            void stream.refetch();
          }}
        />
      </div>
    );
  }
  if (isInitialLoading) {
    // Skeleton player (kerangka tetap), bukan spinner full-page:
    // ganti episode pun kerangka yang sama yang tampil.
    return (
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-6" aria-label="Menyiapkan episode dan server streaming">
        <div className="aspect-video w-full animate-pulse rounded-2xl border border-white/10 bg-black/90" />
        <div className="h-5 w-2/3 animate-pulse rounded-lg bg-secondary/70" />
        <div className="flex gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-9 w-28 animate-pulse rounded-xl bg-secondary/60" />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Menyiapkan episode &amp; server streaming…</p>
      </div>
    );
  }
  if (stream.data && qualityGroups.length === 0 && !stream.data.defaultStreamingUrl) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <ErrorState
          error={new Error("Belum ada server streaming yang tersedia untuk episode ini.")}
          onRetry={() => void stream.refetch()}
        />
      </div>
    );
  }
  if (stream.error && !stream.data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <ErrorState error={stream.error} onRetry={() => stream.refetch()} />
      </div>
    );
  }

  const episodeData = stream.data || {
    title: episodeId.replace(/-/g, " "),
    releaseTime: null,
    downloads: [],
  };
  const animeTitle = anime.data?.title || episodeData.title;

  return (
    <div
      className={cn(
        "mx-auto px-4 py-6 transition-all duration-300",
        isTheater ? "max-w-full" : "max-w-7xl",
      )}
    >
      {/* Top Breadcrumb & Info */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <div className="flex items-center gap-2 overflow-hidden">
          <Link to="/" className="hover:text-primary transition-colors shrink-0">
            Beranda
          </Link>
          <ChevronRight className="h-3 w-3 shrink-0" />
          {resolvedAnimeId ? (
            <>
              <Link
                to="/anime/$animeId"
                params={{ animeId: resolvedAnimeId }}
                className="hover:text-primary transition-colors truncate max-w-[200px] sm:max-w-xs font-medium"
              >
                {animeTitle}
              </Link>
              <ChevronRight className="h-3 w-3 shrink-0" />
            </>
          ) : null}
          <span className="text-foreground font-semibold truncate">{episodeData.title}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ShareButton title={episodeData.title} />
          {resolvedAnimeId ? (
            <Link
              to="/anime/$animeId"
              params={{ animeId: resolvedAnimeId }}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 py-1 font-medium text-foreground hover:bg-accent"
            >
              <Info className="h-4 w-4 text-primary" />
              Detail Anime
            </Link>
          ) : null}
        </div>
      </div>

      {/* Main Layout: Video Player + Episode Selector */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left / Center Video Player Column */}
        <div
          className={cn("space-y-4", isTheater ? "lg:col-span-12" : "lg:col-span-8 xl:col-span-9")}
        >
          {/* Video Container with Ambient Light Effect */}
          <div className="relative group">
            {isAmbient ? (
              <div
                aria-hidden="true"
                className="absolute -inset-3 sm:-inset-6 -z-10 rounded-3xl bg-primary/25 blur-3xl opacity-70 transition-opacity duration-700 pointer-events-none"
              />
            ) : null}

            <div className="relative rounded-2xl overflow-hidden shadow-2xl bg-black border border-border/80">
              {isSleepTriggered ? (
                <div className="flex aspect-video w-full flex-col items-center justify-center bg-black/95 p-6 text-center text-white space-y-3">
                  <span className="text-4xl">🌙</span>
                  <h3 className="text-base font-bold">Waktu Tidur Telah Tiba</h3>
                  <p className="text-xs text-muted-foreground max-w-xs">
                    Pemutaran anime dihentikan otomatis oleh Sleep Timer untuk menghemat daya dan
                    kuota.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsSleepTriggered(false)}
                    className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition-colors"
                  >
                    Lanjutkan Menonton
                  </button>
                </div>
              ) : (
                <VideoPlayer
                  key={episodeId}
                  src={currentStreamUrl}
                  isTheater={isTheater}
                  onToggleTheater={() => setIsTheater((prev) => !prev)}
                  onEnded={handleEpisodeEnded}
                  autoPlay={isAutoPlayActive}
                  episodeTitle={episodeData.title}
                  isLoading={stream.isFetching && !currentStreamUrl}
                  nextEpisode={nextEpisodeMetadata}
                  onPlayNext={triggerNextEpisode}
                  servers={qualityGroups
                    .flatMap((q) => q.serverList)
                    .filter(
                      (srv, idx, arr) =>
                        !srv.title.includes("[UNDUHAN]") &&
                        arr.findIndex((x) => x.serverId === srv.serverId) === idx,
                    )}
                  activeServerId={selectedServerId}
                  activeQuality={activeServer?.quality}
                  activeServerTitle={
                    activeServer?.title ||
                    (currentStreamUrl?.includes("mega")
                      ? "MEGA"
                      : currentStreamUrl?.includes("archive.org")
                        ? "Odstream"
                        : "Server Bawaan")
                  }
                  onSelectServer={handleServerSelect}
                  isResolvingServer={isResolving}
                  autoFailoverEnabled={autoFailoverEnabled}
                  onToggleAutoFailover={toggleAutoFailover}
                  failedServerList={failedServerList}
                  onRecordFailedServer={handleRecordFailedServer}
                  onResetFailedServers={handleResetFailedServers}
                  resumeKey={episodeId}
                  initialTime={resumePositionFor(
                    readHistory().find((h) => h.episodeId === episodeId),
                  )}
                  onMetricsUpdate={(m) => {
                    if (m.currentTime <= 0) return; // durasi 0 sah: embed langsung tanpa helper / metadata belum siap, posisi tetap disimpan
                    const last = lastSavedPositionRef.current;
                    const flush =
                      m.playerState === "paused" || m.playerState === "error";
                    if (
                      !flush &&
                      last?.episodeId === episodeId &&
                      Math.abs(m.currentTime - last.pos) < 2
                    ) {
                      return;
                    }
                    lastSavedPositionRef.current = { episodeId, pos: m.currentTime };
                    updateHistoryProgress(episodeId, m.currentTime, m.duration);
                    // Pause/selesai: posisi terakhir langsung
                    // dikirim ke akun (keepalive), tidak menunggu
                    // debounce sinkronisasi.
                    if (flush) flushActivitySync();
                  }}
                />
              )}
            </div>
          </div>

          {/* Player Controls: Server selection + Navigation */}
          <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-4 shadow-sm">
            {/* Episode Title & Prev/Next Quick Navigation + Enhancements */}
            <div className="flex flex-col gap-3 border-b border-border/60 pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h1 className="font-display text-base sm:text-lg font-bold text-foreground">
                    {episodeData.title}
                  </h1>
                  {episodeData.releaseTime ? (
                    <p className="text-xs text-muted-foreground">{formatReleaseDate(episodeData.releaseTime)}</p>
                  ) : null}
                </div>

                {/* Prev / Next buttons */}
                <div className="flex items-center gap-2">
                  {prevEpisodeId ? (
                    <Link
                      to="/watch/$episodeId"
                      params={{ episodeId: prevEpisodeId }}
                      search={{ a: resolvedAnimeId, autoplay: true }}
                      onClick={() => setIsAutoPlayActive(true)}
                      className="press-soft inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-accent cursor-pointer"
                    >
                      <SkipBack className="h-4 w-4 " />
                      Eps Sebelumnya
                    </Link>
                  ) : (
                    <button
                      disabled
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border/40 bg-muted/40 px-3 py-1.5 text-xs font-semibold text-muted-foreground/50 cursor-not-allowed"
                    >
                      <SkipBack className="h-4 w-4 " />
                      Eps Sebelumnya
                    </button>
                  )}

                  {nextEpisodeId ? (
                    <Link
                      to="/watch/$episodeId"
                      params={{ episodeId: nextEpisodeId }}
                      search={{ a: resolvedAnimeId, autoplay: true }}
                      onClick={() => setIsAutoPlayActive(true)}
                      className="press-soft inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 cursor-pointer"
                    >
                      Eps Berikutnya
                      <SkipForward className="h-4 w-4 " />
                    </Link>
                  ) : (
                    <button
                      disabled
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border/40 bg-muted/40 px-3 py-1.5 text-xs font-semibold text-muted-foreground/50 cursor-not-allowed"
                    >
                      Eps Berikutnya
                      <SkipForward className="h-4 w-4 " />
                    </button>
                  )}
                </div>
              </div>

              {/* Watch Enhancements: Auto-Next, Cinema light, sleep timer, shortcuts */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/40 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    Fitur Pemutar:
                  </span>
                  {/* Auto-Next Episode Toggle Switch */}
                  <button
                    type="button"
                    onClick={toggleAutoNext}
                    title="Otomatis putar episode berikutnya saat episode selesai"
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer",
                      autoNext
                        ? "bg-primary/15 text-primary border border-primary/30"
                        : "bg-muted text-muted-foreground hover:bg-accent",
                    )}
                  >
                    <FastForward className="h-3 w-3 " />
                    Auto-Next: {autoNext ? "Aktif" : "Mati"}
                  </button>

                  {/* Manual Finish & Next Quick Action */}
                  {nextEpisodeId ? (
                    <button
                      type="button"
                      onClick={triggerNextEpisode}
                      title="Tandai selesai & putar episode berikutnya"
                      className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-accent cursor-pointer"
                    >
                      <CheckCheck className="h-3 w-3 text-emerald-500" />
                      Selesai & Lanjut
                    </button>
                  ) : null}
                </div>

                <WatchEnhancements
                  isAmbient={isAmbient}
                  onToggleAmbient={() => setIsAmbient((prev) => !prev)}
                  onSleepExpired={() => setIsSleepTriggered(true)}
                />
              </div>
            </div>

            {/* Server Selector Bar */}
            {qualityGroups.length > 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-foreground uppercase tracking-wide flex items-center gap-1.5">
                      <Server className="h-4 w-4 text-primary" />
                      <span>Pilihan Server</span>
                    </span>

                    {/* Subtitle Language Badge */}
                    {isCurrentSubIndo ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        <span>🇮🇩 Subtitle Indonesia Aktif</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                        <span>{activeServer?.title.includes("[SUB ENG]") ? "🇬🇧 Subtitle Inggris" : "Bahasa subtitle tidak berlabel"}</span>
                      </span>
                    )}

                    {isResolving ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Mengganti server...
                      </span>
                    ) : null}
                  </div>

                  {/* Quality Filter Pills */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(qualityGroups || []).map((q) => {
                      const isFhd = q.quality.includes("1080");
                      const isHd = q.quality.includes("720");
                      const hasSubIndo = (q.serverList || []).some((s) =>
                        s.title.includes("[SUB INDO]"),
                      );
                      return (
                        <button
                          key={q.quality}
                          type="button"
                          onClick={() => handleSelectQuality(q.quality)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-all cursor-pointer",
                            selectedQuality === q.quality
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground",
                          )}
                        >
                          <span>{q.quality} ({healthyCount(q.serverList || [])})</span>
                          {hasSubIndo ? (
                            <span className="rounded bg-emerald-500/30 text-[9px] font-black tracking-tight px-1 py-0.2">
                              ID
                            </span>
                          ) : null}
                          {isFhd ? (
                            <span className="rounded bg-amber-400 text-black px-1 py-0.2 text-[9px] font-black tracking-tight">
                              FHD
                            </span>
                          ) : isHd ? (
                            <span className="rounded bg-sky-400/30 text-sky-200 px-1 py-0.2 text-[9px] font-bold">
                              HD
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Sub Indo Quick Switcher Notice if viewing English stream and Sub Indo is available */}
                {!isCurrentSubIndo && bestSubIndoServer ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 p-2.5 text-xs">
                    <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                      <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                      <span>Tersedia Server Subtitle Indonesia ({bestSubIndoServer.quality})</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedQuality(bestSubIndoServer.quality);
                        handleServerSelect(bestSubIndoServer.serverId);
                      }}
                      className="rounded-lg bg-emerald-500 px-3 py-1 font-bold text-black hover:bg-emerald-400 transition cursor-pointer shrink-0 shadow-xs text-[11px]"
                    >
                      Beralih ke Sub Indo ({bestSubIndoServer.quality})
                    </button>
                  </div>
                ) : null}

                {/* Semua server ditampilkan: tab hanya penyaring
                    pilihan user, bawaan "Semua Server" berisi seluruh
                    server dari semua kualitas termasuk unduhan
                    berlabel jujur. */}
                <div className="flex items-center gap-2 border-b border-border/40 pb-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setServerLanguageFilter("all")}
                    className={cn(
                      "font-bold pb-1 transition cursor-pointer",
                      serverLanguageFilter === "all"
                        ? "text-primary border-b-2 border-primary"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Semua Server ({allServers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setServerLanguageFilter("sub-indo")}
                    className={cn(
                      "font-bold pb-1 transition cursor-pointer",
                      serverLanguageFilter === "sub-indo"
                        ? "text-primary border-b-2 border-primary"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    🇮🇩 Server Sub Indo (
                    {allServers.filter((srv) => (srv.title || "").includes("[SUB INDO]")).length})
                  </button>
                </div>

                {allServers.length > 0 ? (
                  <div className="space-y-2.5">
                    {qualityGroups.map((group) => {
                      const groupServers = (group.serverList || []).filter(
                        (srv) =>
                          serverLanguageFilter === "all" ||
                          (srv.title || "").includes("[SUB INDO]"),
                      );
                      if (groupServers.length === 0) return null;
                      return (
                        <div key={group.quality} className="space-y-1.5">
                          <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wide">
                            {group.quality} ({healthyCount(groupServers)} server sehat)
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            {groupServers.map((srv) => {
                              const isSelected = selectedServerId === srv.serverId;
                              const isDownload = (srv.title || "").includes("[UNDUHAN]");
                              const isSubIndoServer = (srv.title || "").includes("[SUB INDO]");
                              const isSubEngServer = (srv.title || "").includes("[SUB ENG]");
                              const cleanTitle = (srv.title || "")
                                .replace(/^\[SUB INDO\]\s*/i, "")
                                .replace(/^\[SUB ENG\]\s*/i, "")
                                .replace(/^\[UNDUHAN\]\s*/i, "");
                              return (
                                <button
                                  key={srv.serverId}
                                  onClick={() => !isDownload && handleServerSelect(srv.serverId)}
                                  disabled={isResolving || isDownload}
                                  title={isDownload ? "Server unduhan, bukan untuk streaming" : cleanTitle}
                                  className={cn(
                                    "press-soft inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all",
                                    isDownload
                                      ? "border-border/60 bg-muted/40 text-muted-foreground cursor-not-allowed"
                                      : "cursor-pointer",
                                    isSelected
                                      ? "border-primary bg-primary/15 text-primary shadow-xs"
                                      : "border-border/80 bg-background text-foreground hover:border-primary/50 hover:bg-accent",
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "h-1.5 w-1.5 rounded-full shrink-0",
                                      isSelected ? "bg-primary" : "bg-muted-foreground/60",
                                    )}
                                  />
                                  <span>{cleanTitle}</span>
                                  <span className="rounded bg-muted px-1 py-0.2 text-[9px] font-bold text-muted-foreground">
                                    {group.quality}
                                  </span>
                                  {isDownload ? (
                                    <span className="rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 px-1 py-0.2 text-[9px] font-bold">
                                      Unduhan
                                    </span>
                                  ) : isSubIndoServer ? (
                                    <span className="rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-1 py-0.2 text-[9px] font-bold">
                                      Sub Indo
                                    </span>
                                  ) : isSubEngServer ? (
                                    <span className="rounded bg-muted text-muted-foreground px-1 py-0.2 text-[9px]">
                                      Sub Eng
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Gunakan pemutar bawaan di atas.</p>
                )}

                {/* Info Tip regarding Sub Indo Hardsub */}
                <div className="rounded-xl bg-muted/40 border border-border/50 p-2.5 text-[11px] text-muted-foreground flex items-center gap-2">
                  <Info className="h-4 w-4 text-primary shrink-0" />
                  <span>
                    Seluruh server berlabel <strong>Sub Indo</strong> sudah menyertakan takarir
                    bahasa Indonesia yang langsung tercetak di dalam video (Hardsub HD).
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {/* Range Request Segmented Offline Download Section */}
          <div className="rounded-2xl border border-primary/40 bg-gradient-to-br from-card via-card to-primary/5 p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/20 text-primary border border-primary/30">
                  <DownloadCloud className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-sm font-bold text-foreground">
                      Tonton Offline (Range Segmented Download)
                    </h3>
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400 border border-emerald-500/30">
                      RFC 7233
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Unduh file besar per segmen byte tanpa putus untuk ditonton tanpa internet.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent("open-download-manager"))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-secondary/80 px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary transition cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 text-primary" />
                <span>Buka Download Manager</span>
              </button>
            </div>

            {offlineEpisode ? (
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                  <div>
                    <span className="font-bold text-xs sm:text-sm text-foreground">
                      Episode Ini Sudah Tersimpan di Memori Perangkat
                    </span>
                    <p className="text-xs text-muted-foreground">
                      Kualitas:{" "}
                      <strong className="text-emerald-500">{offlineEpisode.quality}</strong> •
                      Ukuran: {(offlineEpisode.sizeBytes / (1024 * 1024)).toFixed(1)} MB • Siap
                      diputar 100% offline.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setOfflinePlayerOpen(true)}
                  className="press-soft inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition shadow-sm cursor-pointer shrink-0"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Tonton Offline Sekarang</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-1">
                <div className="space-y-1">
                  <span className="font-semibold text-xs text-foreground">
                    Kualitas Aktif:{" "}
                    <strong className="text-primary">{activeServer?.quality || "Auto"}</strong>
                  </span>
                  <p className="text-xs text-muted-foreground">
                    Video akan diunduh dalam blok segmen 2MB menggunakan streaming proxy lokal.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isStartingDownload || !currentStreamUrl}
                    onClick={() => handleStartOfflineDownload()}
                    className="press-soft inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <DownloadCloud className="h-4 w-4" />
                    <span>{isStartingDownload ? "Memulai..." : "Unduh Episode Ini (Range)"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Download Links Section */}
          {episodeData.downloads && episodeData.downloads.length > 0 ? (
            <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 space-y-4 shadow-sm">
              <div className="flex items-center gap-2 border-b border-border/60 pb-3">
                <Download className="h-4 w-4 text-primary" />
                <h3 className="font-display text-sm font-bold text-foreground">
                  Tautan Unduh Eksternal
                </h3>
                <span className="text-xs text-muted-foreground ml-auto">
                  Penyedia cloud pihak ketiga
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(episodeData?.downloads || []).map((dl, dlIdx) => (
                  <div
                    key={dl?.quality || dlIdx}
                    className="rounded-xl border border-border/70 bg-background/60 p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-foreground bg-primary/15 text-primary px-2 py-0.5 rounded-md">
                        {dl?.quality || "Download"}
                      </span>
                      {dl?.size ? (
                        <span className="font-semibold text-muted-foreground">{dl.size}</span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {/* Direct Segmented Download for this quality if stream available */}
                      <button
                        type="button"
                        onClick={() => handleStartOfflineDownload(undefined, activeServer?.quality || "Auto")}
                        className="press-soft inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/15 px-2.5 py-1 text-[11px] font-bold text-primary hover:bg-primary hover:text-primary-foreground transition cursor-pointer"
                        title={`Simpan video yang sedang diputar (${activeServer?.quality || "Auto"}) ke penyimpanan offline`}
                      >
                        <DownloadCloud className="h-3 w-3" />
                        <span>Range Offline</span>
                      </button>

                      {(dl?.urls || []).map((link, linkIdx) => (
                        <a
                          key={(link?.title || "") + (link?.url || linkIdx)}
                          href={link?.url || "#"}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="press-soft inline-flex items-center gap-1 rounded-lg border border-border/70 bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-accent hover:border-primary/50"
                        >
                          <DownloadCloud className="h-3 w-3 text-primary" />
                          {link?.title || "Unduh"}
                        </a>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Episode Discussion & Real-time Firestore Comments */}
          <Suspense fallback={null}>
            <EpisodeComments
              episodeId={episodeId}
              animeId={resolvedAnimeId}
              animeTitle={anime.data?.title}
              episodeTitle={episodeData.title}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          </Suspense>
        </div>

        {/* Right Episode List Sidebar */}
        <div
          className={cn("space-y-4", isTheater ? "lg:col-span-12" : "lg:col-span-4 xl:col-span-3")}
        >
          <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-3 shadow-sm sticky top-20">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <List className="h-4 w-4 text-primary" />
                <h3 className="font-display text-sm font-bold text-foreground">Daftar Episode</h3>
              </div>
              <span className="text-xs font-semibold text-muted-foreground">
                {sortedEpisodes.length} Eps
              </span>
            </div>

            {/* Quick search episode filter */}
            {sortedEpisodes.length > 8 ? (
              <div className="relative">
                <input
                  type="text"
                  placeholder="Cari nomor episode..."
                  value={episodeFilter}
                  onChange={(e) => setEpisodeFilter(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border/80 bg-background pl-7 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-hidden"
                />
                <Search className="h-3 w-3 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            ) : null}

            {/* Scrollable list of episodes */}
            <div className="max-h-[500px] overflow-y-auto space-y-1.5 pr-1 no-scrollbar">
              {filteredEpisodes.length > 0 ? (
                filteredEpisodes.map((ep) => {
                  const isActive = ep.id === episodeId;
                  return (
                    <Link
                      key={ep.id}
                      to="/watch/$episodeId"
                      params={{ episodeId: ep.id }}
                      search={{ a: resolvedAnimeId, autoplay: true }}
                      onClick={() => setIsAutoPlayActive(true)}
                      className={cn(
                        "press-soft flex items-center justify-between gap-2 rounded-xl p-2.5 text-xs font-medium transition-all",
                        isActive
                          ? "bg-primary text-primary-foreground font-bold shadow-xs"
                          : "bg-background/80 text-card-foreground hover:bg-accent border border-border/60",
                      )}
                    >
                      <div className="flex items-center gap-2 truncate">
                        {isActive ? (
                          <Play className="h-3 w-3 animate-pulse" />
                        ) : (
                          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-muted text-[10px] font-bold text-muted-foreground shrink-0">
                            {ep.number}
                          </span>
                        )}
                        <span className="truncate">Episode {ep.number}</span>
                      </div>

                      {isActive ? (
                        <span className="text-[10px] uppercase font-bold tracking-wider shrink-0">
                          Memutar
                        </span>
                      ) : null}
                    </Link>
                  );
                })
              ) : (
                <div className="p-4 text-center text-xs text-muted-foreground">
                  Episode tidak ditemukan.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Offline Playback Modal */}
      <OfflinePlayerModal
        episode={offlineEpisode}
        isOpen={offlinePlayerOpen}
        onClose={() => setOfflinePlayerOpen(false)}
        onDelete={(id) => {
          void deleteOfflineEpisode(id).then(() => {
            setOfflineEpisode(null);
            setOfflinePlayerOpen(false);
          });
        }}
      />

      {/* Auth Modal for comment interactions */}
      {authModalOpen ? (
        <Suspense fallback={null}>
          <AuthModal open={authModalOpen} onOpenChange={setAuthModalOpen} initialTab="login" />
        </Suspense>
      ) : null}
    </div>
  );
}
