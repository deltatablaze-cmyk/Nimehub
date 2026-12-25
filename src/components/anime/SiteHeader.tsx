import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ThemeToggle } from "./ThemeToggle";
import { ClerkAuthControls } from "./ClerkAuthControls";
const SearchFilterPanel = lazy(() =>
  import("./SearchFilterPanel").then((m) => ({ default: m.SearchFilterPanel })),
);
const AnimeGachaModal = lazy(() =>
  import("./AnimeGachaModal").then((m) => ({ default: m.AnimeGachaModal })),
);
// Modal berat dimuat hanya saat dibuka, bukan di bundle awal.
const SpotlightSearchModal = lazy(() =>
  import("./SpotlightSearchModal").then((m) => ({ default: m.SpotlightSearchModal })),
);
const AuthModal = lazy(() =>
  import("./AuthModal").then((m) => ({ default: m.AuthModal })),
);
const NotificationsModal = lazy(() =>
  import("./NotificationsModal").then((m) => ({ default: m.NotificationsModal })),
);
import { readWatchlist } from "@/lib/watchlist";
import { useQuery } from "@tanstack/react-query";
import { searchDropdownQuery } from "@/lib/queries";
import { useAuthLite } from "@/lib/auth-lite";
import { useNotificationBadgeLite } from "@/lib/notifications";
import { addRecentSearch } from "@/lib/recent-searches";
import { RecentSearchesBar } from "./RecentSearchesBar";
import { PosterImage } from "./PosterImage";
import {
  Newspaper,
  Bell,
  Bookmark,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Dices,
  DownloadCloud,
  Flame,
  History,
  Home,
  Layers,
  Loader2,
  Menu,
  Play,
  Search,
  SlidersHorizontal,
  Tags,
  Trophy,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
const DownloadManagerModal = lazy(() =>
  import("./DownloadManagerModal").then((m) => ({ default: m.DownloadManagerModal })),
);
import { getActiveTasks, getOfflineEpisodes } from "@/lib/download-manager";
import { cn } from "@/lib/utils";

interface NavItem {
  to: string;
  label: string;
  icon: typeof Home;
  search?: Record<string, unknown>;
}

const NAV_MAIN: readonly NavItem[] = [
  { to: "/", label: "Beranda", icon: Home },
  { to: "/ongoing", label: "Ongoing", icon: Flame, search: { page: 1 } },
  { to: "/tamat", label: "Tamat", icon: CheckCircle2, search: { page: 1 } },
  { to: "/jadwal", label: "Jadwal", icon: CalendarDays },
  { to: "/genre", label: "Genre", icon: Tags },
  { to: "/berita", label: "Berita", icon: Newspaper },
];

const NAV_SECONDARY: readonly NavItem[] = [
  { to: "/berita", label: "Berita Anime", icon: Newspaper },
  { to: "/watchlist", label: "Watchlist", icon: Bookmark },
  { to: "/riwayat", label: "Riwayat", icon: History },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedTerm, setDebouncedTerm] = useState("");
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [showGachaModal, setShowGachaModal] = useState(false);
  const [showSpotlight, setShowSpotlight] = useState(false);
  const [watchlistCount, setWatchlistCount] = useState(0);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  useAuthLite();
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<"login" | "register">("login");
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const unreadNotifCount = useNotificationBadgeLite();
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [activeDownloadsCount, setActiveDownloadsCount] = useState(0);
  const [offlineCount, setOfflineCount] = useState(0);

  useEffect(() => {
    const syncDownloads = async () => {
      try {
        const running = getActiveTasks().filter((t) => t.status === "downloading");
        setActiveDownloadsCount(running.length);
        const saved = await getOfflineEpisodes();
        setOfflineCount(saved.length);
      } catch {
        // no-op
      }
    };
    syncDownloads();
    window.addEventListener("nonton-downloads-updated", syncDownloads);
    const handleOpenDownloads = () => setDownloadModalOpen(true);
    window.addEventListener("open-download-manager", handleOpenDownloads);

    return () => {
      window.removeEventListener("nonton-downloads-updated", syncDownloads);
      window.removeEventListener("open-download-manager", handleOpenDownloads);
    };
  }, []);

  useEffect(() => {
    const updateCount = () => {
      setWatchlistCount(readWatchlist().length);
    };
    updateCount();
    window.addEventListener("watchlist-updated", updateCount);
    return () => window.removeEventListener("watchlist-updated", updateCount);
  }, []);

  useEffect(() => {
    const handleOpenAuth = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setAuthModalTab(detail?.mode === "register" ? "register" : "login");
      setAuthModalOpen(true);
    };
    window.addEventListener("open-auth-modal", handleOpenAuth);
    return () => window.removeEventListener("open-auth-modal", handleOpenAuth);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTerm(searchTerm.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const { data: searchData, isFetching } = useQuery({
    ...searchDropdownQuery(debouncedTerm),
    // Hasil sebelumnya tetap tampil selama kata kunci baru dimuat,
    // dropdown tidak kembali kosong/spinner diam.
    placeholderData: (prev) => prev,
    enabled: debouncedTerm.length >= 2,
  });

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Keyboard shortcut Ctrl+K or Cmd+K to open Spotlight Command Palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === "k" && (e.metaKey || e.ctrlKey)) ||
        (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName ?? "") && !(document.activeElement as HTMLElement | null)?.isContentEditable)
      ) {
        e.preventDefault();
        setShowSpotlight(true);
      } else if (e.key === "Escape") {
        setShowSearchDropdown(false);
        setShowFilterPanel(false);
        setShowSpotlight(false);
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchTerm.trim();
    if (!clean) return;
    addRecentSearch(clean);
    setShowSearchDropdown(false);
    navigate({
      to: "/cari",
      search: { q: clean, page: 1 },
    });
  };

  const handleSelectRecentSearch = (query: string) => {
    setSearchTerm(query);
    addRecentSearch(query);
    setShowSearchDropdown(false);
    navigate({
      to: "/cari",
      search: { q: query, page: 1 },
    });
  };

  return (
    <>
      {open ? (
        <div
          onClick={() => setOpen(false)}
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm lg:hidden transition-opacity"
        />
      ) : null}

      <header className="sticky top-0 z-50 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-[1600px] items-center gap-2 px-3 sm:px-4 xl:gap-3 xl:px-6">
          {/* Left: Brand Logo & Desktop Nav */}
          <div className="flex shrink-0 items-center gap-3 min-[1460px]:gap-6">
            <Link
              to="/"
              id="site-logo"
              className="group flex shrink-0 items-center gap-2.5 font-display text-lg font-bold tracking-tight text-foreground transition-opacity hover:opacity-90"
            >
              <div className="relative flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center overflow-hidden rounded-xl border border-primary/30 bg-primary/10 shadow-xs transition-transform group-hover:scale-105 ring-1 ring-primary/20">
                <img
                  src="/images/logo-96.webp"
                  width={36}
                  height={36}
                  loading="eager"
                  decoding="async"
                  alt="NimeHub Logo"
                  className="h-full w-full object-cover object-top"
                  referrerPolicy="no-referrer"
                />
              </div>
              <span className="flex items-center tracking-tight text-base font-bold sm:text-lg">
                nime<span className="text-primary font-bold">hub</span>
              </span>
            </Link>

            {/* Desktop Navigation Links */}
            <nav id="desktop-main-nav" className="hidden lg:flex items-center gap-0.5 xl:gap-1">
              {NAV_MAIN.map((item) => {
                const Icon = item.icon;
                if (item.to === "/genre") {
                  return (
                    <DropdownMenu key={item.to}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="noir-button-secondary inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 xl:px-3 text-xs font-medium text-ink-dim transition-colors hover:text-ink cursor-pointer"
                        >
                          <Icon className="h-3.5 w-3.5 opacity-70" />
                          <span className="hidden min-[1460px]:inline">{item.label}</span>
                          <ChevronDown className="h-3 w-3 opacity-60" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="start"
                        className="w-56 rounded-xl p-2 z-50 border border-border shadow-xl bg-popover text-popover-foreground"
                      >
                        <DropdownMenuLabel className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground px-2 py-1">
                          Filter Berdasarkan Genre
                        </DropdownMenuLabel>
                        {[
                          { id: "action", name: "Action" },
                          { id: "slice-of-life", name: "Slice of Life" },
                          { id: "fantasy", name: "Fantasy" },
                          { id: "isekai", name: "Isekai" },
                          { id: "romance", name: "Romance" },
                          { id: "comedy", name: "Comedy" },
                          { id: "adventure", name: "Adventure" },
                          { id: "shounen", name: "Shounen" },
                          { id: "ecchi", name: "Ecchi" },
                          { id: "hentai", name: "Hentai" },
                        ].map((g) => (
                          <DropdownMenuItem key={g.id} asChild>
                            <Link
                              to="/genre/$genreId"
                              params={{ genreId: g.id }}
                              search={{ page: 1, name: g.name }}
                              className="flex items-center justify-between text-xs font-medium rounded-lg px-2.5 py-1.5 text-foreground hover:bg-secondary hover:text-primary cursor-pointer"
                            >
                              <span>{g.name}</span>
                              {g.id === "hentai" ? (
                                <span className="rounded-sm bg-red-600 px-1 py-px text-[9px] font-bold text-white">18+</span>
                              ) : null}
                            </Link>
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => setShowFilterPanel(true)}
                          className="flex items-center gap-2 text-xs font-semibold text-primary hover:bg-primary/10 rounded-lg px-2.5 py-1.5 cursor-pointer"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          <span>Buka Filter Sidebar Lengkap</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link
                            to="/genre"
                            className="flex items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground rounded-lg px-2.5 py-1.5 cursor-pointer"
                          >
                            <Tags className="h-3.5 w-3.5" />
                            <span>Lihat Semua 44 Genre</span>
                          </Link>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  );
                }

                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    search={("search" in item ? item.search : {}) as never}
                    activeProps={{
                      className: "text-foreground font-semibold bg-secondary/80",
                    }}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground xl:px-3 transition-colors hover:bg-secondary/60 hover:text-foreground"
                  >
                    <Icon className="h-3.5 w-3.5 opacity-70" />
                    <span className="hidden min-[1460px]:inline">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Center/Right: Search Bar & Actions */}
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 xl:gap-2">
            {/* Desktop Instant Search Bar */}
            <div ref={searchContainerRef} className="relative hidden min-w-[120px] max-w-56 flex-1 md:block xl:max-w-64 2xl:max-w-80">
              <form onSubmit={handleSearchSubmit} className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  id="site-search-input"
                  type="text"
                  placeholder="Cari anime..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setShowSearchDropdown(true);
                  }}
                  onFocus={() => setShowSearchDropdown(true)}
                  className="h-9 w-full rounded-lg border border-border/80 bg-secondary/50 dark:bg-white/5 pl-8.5 pr-14 text-xs text-foreground placeholder:text-muted-foreground transition-all focus:bg-background focus:border-primary/50 focus:outline-hidden focus:ring-1 focus:ring-primary/20"
                />
                {searchTerm ? (
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground rounded-sm"
                    aria-label="Hapus kata kunci"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border/80 bg-secondary/60 dark:bg-white/5 px-1.5 py-0.5 text-[9px] font-mono text-muted-foreground">
                    /
                  </kbd>
                )}
              </form>

              {/* Instant Search Dropdown Popover */}
              {showSearchDropdown && debouncedTerm ? (
                <div className="absolute right-0 top-11 z-50 w-[min(21rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-card p-2 shadow-xl">
                  <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1.5 text-[11px] font-semibold text-muted-foreground">
                    <span>Hasil Pencarian</span>
                    {isFetching ? (
                      <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin text-primary" />
                        Mencari…
                      </span>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">
                        {searchData?.items?.length ?? 0} ditemukan
                      </span>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto space-y-1 py-1">
                    {searchData?.items && searchData.items.length > 0 ? (
                      searchData.items.slice(0, 6).map((item) => (
                        <Link
                          key={item.id}
                          to="/anime/$animeId"
                          params={{ animeId: item.id }}
                          onClick={() => setShowSearchDropdown(false)}
                          className="flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-secondary/70"
                        >
                          <PosterImage
                            poster={item.poster}
                            title={item.title}
                            className="h-12 w-9 rounded-sm object-cover bg-muted shrink-0"
                            sizes="36px"
                            widths={[96, 144]}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-1 text-xs font-semibold text-foreground">
                              {item.title}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5 text-[11px] text-muted-foreground">
                              {item.score ? (
                                <span className="font-semibold text-amber-500">★ {item.score}</span>
                              ) : null}
                              <span className="truncate">{item.status || (item.id.startsWith("aw_") ? "Sub Eng" : "Sub Indo")}</span>
                            </div>
                          </div>
                        </Link>
                      ))
                    ) : !isFetching ? (
                      <div className="py-6 text-center text-xs text-muted-foreground">
                        Tidak ada anime yang cocok dengan &quot;{debouncedTerm}&quot;
                      </div>
                    ) : (
                      <div className="space-y-1 py-1" aria-label="Memuat hasil pencarian">
                        {[0, 1, 2].map((i) => (
                          <div key={i} className="flex items-center gap-3 rounded-lg p-2">
                            <div className="h-12 w-9 shrink-0 animate-pulse rounded-sm bg-muted" />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
                              <div className="h-2.5 w-1/3 animate-pulse rounded bg-muted" />
                            </div>
                          </div>
                        ))}
                        <p className="px-2 pt-1 text-[11px] text-muted-foreground">
                          Mencari &quot;{debouncedTerm}&quot; di semua sumber…
                        </p>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleSearchSubmit}
                    className="block w-full border-t border-border/60 pt-2 pb-1 text-center text-xs font-semibold text-primary hover:text-primary/80 transition-colors"
                  >
                    Lihat Semua Hasil Pencarian
                  </button>
                </div>
              ) : showSearchDropdown && !debouncedTerm ? (
                <div className="absolute right-0 top-11 z-50 w-[min(21rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-card p-3 shadow-xl">
                  <RecentSearchesBar
                    variant="list"
                    maxItems={6}
                    onSelectQuery={handleSelectRecentSearch}
                  />
                </div>
              ) : null}
            </div>

            {/* Spotlight Search Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setShowSpotlight(true)}
              title="Cari Cepat & Navigasi (Ctrl+K / ⌘K)"
              className="hidden shrink-0 min-[1700px]:inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border/80 bg-secondary/40 px-2.5 text-xs font-semibold text-foreground transition-all hover:bg-secondary hover:text-primary hover:border-primary/50 cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 text-primary" />
              <span>Cepat</span>
              <kbd className="rounded border border-border/60 bg-muted/60 px-1 py-0.2 text-[9px] font-mono text-muted-foreground">
                ⌘K
              </kbd>
            </button>

            {/* Filter & Discover Quick Button */}
            <button
              type="button"
              onClick={() => setShowFilterPanel(true)}
              title="Panel Filter Kategori Genre, Tahun, & Status"
              className="hidden shrink-0 sm:inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/40 px-2.5 text-xs font-semibold text-foreground transition-all hover:bg-secondary hover:text-primary hover:border-primary/50 cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
              <span className="hidden min-[1460px]:inline">Filter</span>
            </button>

            {/* Random / Gacha Roulette Button */}
            <button
              type="button"
              onClick={() => setShowGachaModal(true)}
              title="Acak Anime / Mau Nonton Apa?"
              className="hidden shrink-0 h-9 items-center gap-1.5 rounded-lg border border-primary/30 min-[480px]:inline-flex bg-primary/10 px-2.5 text-xs font-bold text-primary transition-all hover:bg-primary/20 hover:scale-102 active:scale-95 cursor-pointer"
            >
              <Dices className="h-4 w-4" />
              <span className="hidden min-[1460px]:inline">Acak</span>
            </button>

            {/* Mobile Search Button -> opens Spotlight */}
            <button
              type="button"
              onClick={() => setShowSpotlight(true)}
              aria-label="Cari anime instan (Spotlight)"
              title="Cari cepat (⌘K)"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-secondary/40 text-foreground transition-colors hover:bg-secondary md:hidden cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>

            {/* Watchlist Quick Button with Counter */}
            <Link
              to="/watchlist"
              id="header-watchlist-btn"
              aria-label="Daftar tontonan"
              className="relative hidden shrink-0 h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/40 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary sm:inline-flex"
              title="Watchlist tersimpan"
            >
              <Bookmark className="h-4 w-4 text-primary" />
              <span className="hidden min-[1460px]:inline">Watchlist</span>
              {watchlistCount > 0 ? (
                <span className="flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {watchlistCount > 99 ? "99+" : watchlistCount}
                </span>
              ) : null}
            </Link>

            {/* History Link (Desktop/Tablet) */}
            <Link
              to="/riwayat"
              id="header-history-btn"
              aria-label="Riwayat nonton"
              className="hidden shrink-0 2xl:inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/40 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
              title="Riwayat tontonan"
            >
              <History className="h-4 w-4 text-muted-foreground" />
              <span>Riwayat</span>
            </Link>

            {/* Theme Toggle: di layar <400px pindah ke drawer */}
            <span className="hidden shrink-0 min-[400px]:inline-flex">
              <ThemeToggle />
            </span>

            {/* Download Manager Quick Button */}
            <button
              type="button"
              id="header-downloads-btn"
              onClick={() => setDownloadModalOpen(true)}
              title="Download Manager & Koleksi Offline"
              aria-label="Download Manager"
              className="relative hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-secondary/40 text-foreground transition-colors hover:bg-secondary cursor-pointer sm:inline-flex"
            >
              <DownloadCloud
                className={cn(
                  "h-4 w-4",
                  activeDownloadsCount > 0 ? "text-primary animate-bounce" : "text-foreground",
                )}
              />
              {activeDownloadsCount > 0 ? (
                <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-black text-primary-foreground shadow-xs animate-pulse">
                  {activeDownloadsCount}
                </span>
              ) : offlineCount > 0 ? (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500/90 px-1 text-[8px] font-bold text-white shadow-xs">
                  {offlineCount}
                </span>
              ) : null}
            </button>

            {/* Notification Bell Button */}
            <button
              type="button"
              id="header-notifications-btn"
              onClick={() => setNotificationsModalOpen(true)}
              title="Pusat Notifikasi & Update Website"
              aria-label="Notifikasi dan Pembaruan"
              className="relative hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-secondary/40 text-foreground transition-colors hover:bg-secondary cursor-pointer min-[400px]:inline-flex"
            >
              <Bell className="h-4 w-4 text-foreground" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-black text-primary-foreground shadow-xs animate-pulse">
                  {unreadNotifCount}
                </span>
              )}
            </button>

            {/* Auth Clerk: Masuk/Daftar atau profil */}
            <ClerkAuthControls />

            {/* Mobile Menu Hamburger */}
            <button
              id="mobile-menu-toggle"
              type="button"
              onClick={() => setOpen((val) => !val)}
              aria-label="Menu navigasi"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-secondary/40 text-foreground transition-colors hover:bg-secondary lg:hidden"
            >
              {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {open ? (
          <div
            id="mobile-navigation-drawer"
            className="border-t border-border bg-card/98 px-4 py-4 backdrop-blur-md lg:hidden"
          >
            <div className="space-y-4">
              {/* Mobile Menu Search */}
              <form onSubmit={handleSearchSubmit} className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  type="text"
                  placeholder="Cari anime favorit..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="h-10 w-full rounded-lg border border-border bg-secondary/50 pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-hidden"
                />
              </form>

              {/* Main Categories Section */}
              <div>
                <p className="px-1 mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Jelajahi
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {NAV_MAIN.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        search={("search" in item ? item.search : {}) as never}
                        onClick={() => setOpen(false)}
                        activeProps={{
                          className: "border-primary/40 bg-primary/10 text-primary font-semibold",
                        }}
                        className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-secondary/30 p-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        <Icon className="h-4 w-4 text-primary shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* User Collections Section */}
              <div>
                <p className="px-1 mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Koleksi Saya
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {NAV_SECONDARY.map((item) => {
                    const Icon = item.icon;
                    const isWatchlist = item.to === "/watchlist";
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setOpen(false)}
                        activeProps={{
                          className: "border-primary/40 bg-primary/10 text-primary font-semibold",
                        }}
                        className="flex items-center justify-between rounded-lg border border-border/60 bg-secondary/30 p-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <Icon className="h-4 w-4 text-primary shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </div>
                        {isWatchlist && watchlistCount > 0 ? (
                          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                            {watchlistCount}
                          </span>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* Auth: streaming terkunci sebelum login, jadi
                  Masuk/Daftar harus gampang ditemukan di HP */}
              <ClerkAuthControls variant="drawer" />

              {/* Jalan pintas yang disembunyikan dari header sempit */}
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setShowGachaModal(true);
                  }}
                  className="flex items-center justify-center gap-2 rounded-lg border border-primary/30 bg-primary/10 p-2.5 text-xs font-bold text-primary transition-colors hover:bg-primary/20 cursor-pointer"
                >
                  <Dices className="h-4 w-4 shrink-0" />
                  <span>Acak</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setDownloadModalOpen(true);
                  }}
                  className="relative flex items-center justify-center gap-2 rounded-lg border border-border/60 bg-secondary/30 p-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary cursor-pointer"
                >
                  <DownloadCloud className="h-4 w-4 shrink-0 text-primary" />
                  <span>Unduhan</span>
                  {activeDownloadsCount > 0 ? (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-black text-primary-foreground">
                      {activeDownloadsCount}
                    </span>
                  ) : null}
                </button>
                <div className="flex items-center justify-center gap-2 rounded-lg border border-border/60 bg-secondary/30 p-1.5 text-xs font-medium text-foreground">
                  <ThemeToggle />
                  <span>Tema</span>
                </div>
              </div>

              {/* Mobile Notification & Updates shortcut */}
              <div className="border-t border-border/60 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setNotificationsModalOpen(true);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-border/70 bg-secondary/40 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-secondary transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-primary" />
                    <span>Pusat Notifikasi & Update</span>
                  </div>
                  {unreadNotifCount > 0 && (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-black text-primary-foreground">
                      {unreadNotifCount} Baru
                    </span>
                  )}
                </button>
              </div>

            </div>
          </div>
        ) : null}
      </header>

      {/* Overlay Search & Filter Drawer Panel */}
      {showFilterPanel ? (<Suspense fallback={null}><SearchFilterPanel isOpen={showFilterPanel} onClose={() => setShowFilterPanel(false)} /></Suspense>) : null}

      {/* Anime Gacha Roulette Modal */}
      {showGachaModal ? (<Suspense fallback={null}><AnimeGachaModal open={showGachaModal} onOpenChange={setShowGachaModal} /></Suspense>) : null}

      {/* Spotlight Command Palette Search Modal (⌘K) */}
      {showSpotlight ? (
        <Suspense fallback={null}>
          <SpotlightSearchModal
            open={showSpotlight}
            onOpenChange={setShowSpotlight}
            onOpenGacha={() => setShowGachaModal(true)}
          />
        </Suspense>
      ) : null}

      {/* Auth Modal (Email & Google login / Register) */}
      {authModalOpen ? (
        <Suspense fallback={null}>
          <AuthModal open={authModalOpen} onOpenChange={setAuthModalOpen} initialTab={authModalTab} />
        </Suspense>
      ) : null}

      {/* Notifications & Site Updates Modal */}
      {notificationsModalOpen ? (
        <Suspense fallback={null}>
          <NotificationsModal open={notificationsModalOpen} onOpenChange={setNotificationsModalOpen} />
        </Suspense>
      ) : null}

      {/* Download Manager & Offline Library Modal */}
      {downloadModalOpen ? (
        <Suspense fallback={null}>
          <DownloadManagerModal isOpen={downloadModalOpen} onClose={() => setDownloadModalOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
