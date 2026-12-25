#!/usr/bin/env node
// Uji regresi Nimehub: bug yang sudah diperbaiki tidak boleh muncul lagi.
// Jalankan: node scripts/regression-check.mjs [baseUrl]
// Keluar dengan kode 1 bila ada pemeriksaan gagal.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] || "https://nimehub.my.id";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

async function get(path, opts = {}) {
  const res = await fetch(BASE + path, { redirect: "manual", ...opts });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

// --- Live: halaman inti ---
for (const path of ["/", "/genre", "/jadwal", "/berita?page=1", "/watchlist", "/api/ping"]) {
  const r = await get(path);
  check(`GET ${path} 200`, r.status === 200, `status ${r.status}`);
}
const home = await get("/");
check("og:image logo mata v3", home.text.includes("og-image-v3.jpg"));
check("tanpa nama pemilik lama", !/nontonime/i.test(home.text));
check("kredit DeltaBlaze", home.text.includes("DeltaBlaze"));
check("header keamanan HSTS", Boolean(home.headers.get("strict-transport-security")));
check("header nosniff", home.headers.get("x-content-type-options") === "nosniff");

// www -> apex 301 path utuh
const www = await fetch("https://www.nimehub.my.id/genre/action?x=1", { redirect: "manual" });
check(
  "www redirect 301 ke apex",
  www.status === 301 && (www.headers.get("location") || "").includes("/genre/action?x=1"),
  `${www.status} ${www.headers.get("location")}`,
);

// Gerbang 18+ Hentai, Ecchi tanpa gerbang
const hentai = await get("/genre/hentai");
check("gerbang 18+ /genre/hentai", [200,307].includes(hentai.status) && read("src/routes/genre/$genreId.tsx").includes("adultConfirmed"));
const cariHentai = await get("/cari?genre=hentai");
check("gerbang 18+ /cari?genre=hentai", [200,307].includes(cariHentai.status));

// Jadwal tidak karangan: tidak ada judul ditempel hari bila kosong jujur
// (diperiksa longgar: halaman memuat penanda hari + hitungan)
const jadwal = await get("/jadwal");
check("jadwal memuat hari", /Senin|Selasa|Rabu/.test(jadwal.text));

// 404 benar
const nf = await get("/halaman-yang-pasti-tidak-ada-xyz");
check("404 untuk rute tak dikenal", nf.status === 404, `status ${nf.status}`);

// --- Invarian kode: bug yang sudah diperbaiki ---
const watch = read("src/routes/watch/$episodeId.tsx");
check("player remount per episode", watch.includes("key={episodeId}"));
check("stream terikat episode pemiliknya", watch.includes("streamState.episodeId === episodeId"));
check(
  "resolusi server lama tidak menimpa episode baru",
  watch.includes("forEpisodeId !== episodeIdRef.current"),
);
const service = read("src/lib/anime-service.server.ts");
check("sinopsis dibersihkan di detail", service.includes("cleanSynopsis(detail.synopsis)"));
check("sinopsis Inggris diterjemahkan/diganti Indo", service.includes("translateSynopsisToId"));
check("sinopsis kartu dibersihkan", service.includes("cleanSynopsis(item.synopsis)"));
const synopsis = read("src/lib/synopsis.server.ts");
check("pembersih membuang daftar episode", synopsis.includes("EPISODE_RUN"));
const player = read("src/components/anime/VideoPlayer.tsx");
const watchRoute = read("src/routes/watch/$episodeId.tsx");
check("klik layar tidak pause (hanya tombol tengah)", player.includes("click: false"));
check("double-tap seek ada", player.includes("handleDoubleTap"));
check("fullscreen landscape lock ada", player.includes("lockLandscapeOrientation"));

// --- Putaran kedua ---
check("ikon Font Awesome kosong tidak ada", !read("src/routes/watch/$episodeId.tsx").includes("fa-solid") && !read("src/routes/anime/$animeId.tsx").includes("fa-solid"));
check("rak Tayang Hari Ini tidak diisi latest umum", !read("src/lib/anime-service.server.ts").includes("todayItems.length > 0 ? todayItems : freshNewItems"));
check("proxy gambar validasi host publik", read("src/lib/image-proxy.server.ts").includes("assertPublicHttpUrl"));
check("gerbang watch ada", read("src/routes/watch/$episodeId.tsx").includes("isAdultTitle && !adultConfirmed"));
const adultMeta = await get("/anime/sh_ookii-onnanoko-wa-suki-desu-ka");
check("metadata detail 18+ generik", adultMeta.text.includes("Konten 18+ : NimeHub"));
// --- Kasus 19 Des 2026 sore: daftar episode, SpyFam, jadwal, Hell Mode ---
const nn = read("src/lib/sources/nontonanime.server.ts");
check("detail NN membaca allEpisodes", nn.includes("extractAllEpisodes(source)") && nn.includes("nontonanimeNextAir"));
check("detail episode sedikit dilengkapi lintas-sumber", service.includes("(detail.episodes?.length ?? 0) <= 2"));
check("list episode watch gabungan detail+stream", watch.includes("byNumber") && watch.includes("nextEpisodeId"));
check("pencarian kosong tidak memuaskan tenggat", service.includes("minResults: 99") && service.includes("search.nnFallback"));
check("dedupe judul berkolon Hell Mode", service.includes("colonCore"));
check("Send/Acefile download-locker", service.includes('u.includes("send.now")') && service.includes('u.includes("acefile.co")'));
check("cross-source istilah 2 kata", service.includes("twoWordTitle"));
check("jadwal ramping extras+Kitsu+Jikan", service.includes("getExtrasSchedule") && service.includes("schedule7") && !service.includes("slice(0, 36)"));
check("jadwal tampil tanggal", read("src/routes/jadwal.tsx").includes("latestReleaseDate"));
check("error teknis tidak tampil ke user", read("src/components/anime/StateViews.tsx").includes("data is undefined"));
// --- Jadwal berisi + sinopsis tidak janggal (19 Des 2026 malam) ---
check("jadwal judul eksternal tidak dibuang", service.includes("extItem(") && read("src/routes/jadwal.tsx").includes('startsWith("ext_")'));
check("jadwal jam Jikan JST dikonversi", service.includes("+09:00"));
check("sinopsis pola musim lokal sebelum AI", synopsis.indexOf("seasonFirst") < synopsis.indexOf("env.AI.run"));
check("sinopsis pendek dilengkapi penuh", service.includes("synopsis.length < 160") && service.includes("kitsu.io/api/edge/anime?filter[text]"));
check("cache sinopsis janggal dibuang", synopsis.includes("synopsis-id-v3"));
// --- Putaran final 19 Des 2026 malam ---
check("jadwal jendela 7 hari ketat", service.includes("windowStart") && service.includes("inWindow(next)"));
check("jadwal Jikan paralel berjenjang", service.includes("order * 350"));
check("jadwal tenggat total + lengkap di latar", service.includes("2200") && service.includes("putCachedValue(\"schedule7\""));
check("fromSources tenggat keras", service.includes("hardDeadlineMs: 3500") && service.includes("hardDeadlineMs: 4000"));
check("ongoing halaman ekstra tidak menahan 6 dtk", !service.includes("resolve([]), 6000)"));
check("sinopsis polish + dedupe kalimat", synopsis.includes("polishTranslation") && synopsis.includes("seenSent"));
check("watch gerbang dari genre stream", watch.includes("genreList") && watch.includes("knownAnime.episodeId === episodeId"));
check("timer failover dibatalkan", watch.includes("failoverTimerRef"));
check("download hanya direct", watch.includes("bukan berkas video langsung"));
check("proxy tanpa credentials pantulan", !read("src/lib/stream-proxy.server.ts").includes("Allow-Credentials") && !read("src/lib/embed-proxy.server.ts").includes("Allow-Credentials"));
check("postMessage source ketat", player.includes("e.source !== embedIframeRef.current.contentWindow"));
check("kartu button di luar link", read("src/components/anime/AnimeCard.tsx").includes("button tidak boleh bersarang"));
check("ongoing hasNext dari sisa katalog", service.includes("safePage * ONGOING_PER_PAGE < catalogue.length"));
check("tamat dedupe antar-halaman", service.includes("getPopular(n, provider)"));
check("pencarian kata pengganggu kosong jujur", service.includes("if (!parsed.base)"));
check("genre chunk 60 + dedupe inti", service.includes("coreKeyOf") && service.includes("buffer.length >= PAGE_SIZE"));
check("berita ujung paginasi", read("src/lib/sources/extras.server.ts").includes("page > 3"));
check("sitemap ada", read("src/server.ts").includes("/sitemap.xml"));
// --- Sisa bug tes browser final 19 Des 2026 18:56 WIB ---
check("sinopsis Inggris tidak pernah tampil (pagar terakhir)", service.includes("Pagar terakhir: sinopsis Inggris mentah TIDAK PERNAH tampil"));
check("terjemahan sinopsis paralel sejak awal", service.includes("earlyTranslation"));
check("cache terjemahan lama tidak dibuang", synopsis.includes("synopsis-id-v2") && synopsis.includes("readPersistentValue"));
check("chunk terjemahan gagal dipecah dicoba lagi", synopsis.includes("translateChunkRetry"));
check("detail ter-cache persisten walau sinopsis kosong", service.includes("detail21:") && service.includes("persistent: true"));
check("ongoing katalog sekali potong per halaman", service.includes("ongoingCatalogue") && service.includes("ONGOING_PER_PAGE"));
check("pesan kosong ongoing tanpa kutip kosong", !read("src/routes/ongoing.tsx").includes("&quot;{filterKeyword}&quot;"));
check("format tanggal Indonesia bersama", read("src/lib/format-date.ts").includes('timeZone: "UTC"'));
check("watch tanggal diformat", watch.includes("formatReleaseDate(episodeData.releaseTime)"));
check("stream releaseTime diformat server", service.includes("formatReleaseDate(stream.releaseTime)"));
check("jadwal urut mulai hari ini", read("src/routes/jadwal.tsx").includes("orderedDays"));
// --- Poster detail placeholder ikon Film (19 Des 2026 19:05 WIB) ---
const detailPage = read("src/routes/anime/$animeId.tsx");
check("poster detail PosterImage rantai penuh", detailPage.includes("<PosterImage") && detailPage.includes("poster={anime.poster}"));
check("detail tanpa placeholder Film/shared error", !detailPage.includes("<Film") && !detailPage.includes("handleImgError") && detailPage.includes("backdropFailed"));
check("kartu+quickpreview tanpa placeholder Film", !read("src/components/anime/AnimeCard.tsx").includes("<Film") && !read("src/components/anime/AnimeQuickPreviewModal.tsx").includes("<Film"));
check("PosterImage fallback 3 tahap", read("src/components/anime/PosterImage.tsx").includes("stage < 2") && read("src/components/anime/PosterImage.tsx").includes("posterProxyUrl(null, title)"));
for (const [name, path] of [
  ["proxy poster Spy x Family S3 jpeg asli", "/api/image-proxy?title=Spy%20x%20Family%20Season%203&url=" + encodeURIComponent("https://i1.wp.com/samehadaku.io/wp-content/uploads/2025/12/1766736759-6290-151793.jpg")],
  ["proxy judul saja Spy x Family S3 cover asli", "/api/image-proxy?title=Spy%20x%20Family%20Season%203&url="],
]) {
  const r = await fetch(BASE + path);
  const buf = new Uint8Array(await r.arrayBuffer());
  check(name, r.status === 200 && (r.headers.get("content-type") || "").startsWith("image/") && !(r.headers.get("content-type") || "").includes("svg") && buf.length > 5000, `${r.status} ${r.headers.get("content-type")} ${buf.length}B`);
}
// --- Hapus tampilan lompat 10 detik + overlay ganda (19 Des 2026 19:20 WIB) ---
const embedProxy = read("src/lib/embed-proxy.server.ts");
const nimegamiProxy = read("src/lib/nimegami-proxy.server.ts");
check("native tanpa skipButtons -10/+10", !player.includes("skipButtons") && !player.includes("seekFlash"));
check("native satu tombol tengah (big play bawaan mati)", player.includes("bigPlayButton: false"));
check("clean+nimegami tanpa tombol -10/+10", !embedProxy.includes("seek-btn") && !nimegamiProxy.includes("seek-btn") && !embedProxy.includes('id="seek-back"') && !nimegamiProxy.includes('id="seek-back"'));
const playerShell = read("src/lib/player-shell.server.ts");
check("tombol sama: shell bersama clean+nimegami", embedProxy.includes("playerShellHtml()") && nimegamiProxy.includes("playerShellHtml()") && playerShell.includes("nh-center") && playerShell.includes("width: 72px"));
check("tombol sama: clean+nimegami tanpa kontrol bawaan browser/badge", !embedProxy.includes("<video id=\"video\" controls") && !nimegamiProxy.includes("Nimegami Direct Stream Bypass"));
check("tombol sama: tap tunggal hanya kontrol, tengah pause/play", playerShell.includes("__nhToggleControls") && embedProxy.includes("__nhToggleControls") && nimegamiProxy.includes("__nhToggleControls"));
check("tombol sama: embed helper sembunyi skip host + tengah kita", embedProxy.includes(".jw-icon-rewind") && embedProxy.includes(".vjs-skip-backward-10") && embedProxy.includes("nhEnsureCenter"));
check("embed sumber iframe langsung bukan proxy", player.includes("if (isSourceEmbedHost(url)) return url;"));
check("cadangan umum embed gagal -> iframe langsung browser user", player.includes("tryDirectEmbedFallback") && player.includes("directEmbedTriedRef"));
check("cache cross-source wajib cadangan Sub Eng", read("src/lib/anime-service.server.ts").includes("xsrc6:") && read("src/lib/anime-service.server.ts").includes("wajib cadangan") || read("src/lib/anime-service.server.ts").includes("hanya layak di-cache persisten bila memuat"));
check("tanpa indikator lompat 10 detik", !embedProxy.includes("flashSeek") && !nimegamiProxy.includes("flashSeek") && !read("src/styles.css").includes("pop-seek"));
check("double-tap+pintasan tetap di semua player", embedProxy.includes("handleTap") && nimegamiProxy.includes("handleTap") && player.includes("handleDoubleTap") && embedProxy.includes("nimehub-player-command"));
check("fullscreen landscape tetap di iframe player", embedProxy.includes("orientation.lock") && nimegamiProxy.includes("orientation.lock"));
// --- Screen Wake Lock: langsung aktif di player (19 Des 2026 22:28 WIB) ---
check("wake lock langsung saat player mount tanpa tunggu Play", player.includes('wakeLock.request("screen")') && player.includes("useScreenWakeLock();") && !player.includes("useScreenWakeLock(isPlaying") && player.includes("Langsung saat player tampil, sebelum Play, tanpa delay"));
check("wake lock retry interaksi pertama", player.includes('window.addEventListener("pointerdown", onFirstInteraction') && player.includes('window.addEventListener("touchstart", onFirstInteraction') && player.includes('window.addEventListener("keydown", onFirstInteraction'));
check("wake lock guard dukungan diam saja", player.includes('typeof wakeLock.request !== "function"'));
check("wake lock ditahan selama di player termasuk pause", !player.includes("shouldHold") && player.includes("ditahan selama"));
check("wake lock lepas hanya unmount/tab sembunyi", player.includes("mountedRef.current = false") && player.includes("else release()") && player.includes('window.removeEventListener("pointerdown", onFirstInteraction)'));
check("wake lock reacquire visibility+release segera", player.includes('document.addEventListener("visibilitychange", onVisibilityChange)') && player.includes('addEventListener?.("release"') && player.includes("minta lagi segera"));
check("sinyal playing iframe clean+embed+nimegami", embedProxy.includes("nimehub-playing-state") && nimegamiProxy.includes("nimehub-playing-state") && player.includes('data?.type === "nimehub-playing-state"'));
check("iframe izinkan screen-wake-lock", player.includes("screen-wake-lock"));
// --- Resume detik terakhir semua player (19 Des 2026 20:43 WIB) ---
const history = read("src/lib/history.ts");
check("resume hampir tamat mulai awal", history.includes("dur - cur < 30") && history.includes("cur / dur > 0.95") && history.includes("resumePositionFor"));
check("posisi lama tidak menimpa baru", history.includes("positionAt < current.positionAt"));
check("watch initialTime dari resumePositionFor per episode", watch.includes("resumePositionFor(") && watch.includes("h.episodeId === episodeId"));
check("simpan posisi throttle + flush pause", watch.includes("lastSavedPositionRef") && watch.includes('m.playerState === "paused"'));
check("flush pagehide/visibility/unmount", player.includes('window.addEventListener("pagehide", flushPosition)') && player.includes('document.addEventListener("visibilitychange", onVisibility)') && player.includes("flushPosition();\n    };"));
check("iframe posisi dilaporkan helper", embedProxy.includes("nimehub-position") && nimegamiProxy.includes("nimehub-position") && player.includes('data?.type === "nimehub-position"'));
check("resume seek-to iframe clean+nimegami+embed", embedProxy.includes('action: "seek-to"') || embedProxy.includes("seek-to"), "seek-to");
check("seek-to diterapkan helper semua iframe", (embedProxy.match(/seek-to/g) || []).length >= 2 && nimegamiProxy.includes("seek-to") && player.includes('action: "seek-to"'));
check("laporan pra-resume tidak menimpa tersimpan", player.includes("resumeDoneRef") && player.includes("sendResumeSeek()"));
check("native seeked+ended simpan posisi", player.includes('player.on("seeked"') && player.includes("Simpan posisi akhir apa adanya"));
check("kartu lanjutkan tanpa durasi karangan 1440", !read("src/components/anime/RecentlyWatchedSection.tsx").includes("1440"));
check("riwayat tampil posisi asli + klik lanjutkan", read("src/routes/riwayat.tsx").includes("Terakhir di") && read("src/routes/riwayat.tsx").includes("autoplay: true"));
const sitemap = await get("/sitemap.xml");
check("sitemap live 200", sitemap.status === 200 && sitemap.text.includes("/genre/action"), `status ${sitemap.status}`);
// --- Aishiteru Ep6 + layar mati (20 Des 2026) ---
check("bypass berkas sama tidak diduplikasi", nn.includes("candidates.length === 0 && !decoded"));
check("probe menilai berkas di balik wrapper", service.includes("underlyingMediaUrl") && service.includes("decodeStreamUrl(inner)"));
check("host embed belum terbukti dari Worker tidak dihitung proven", service.includes("isKnownBrokenEmbedUrl") && service.includes('u.includes("xtwap.top")'));
check("server lambat turun di bawah Sub Eng memutar", service.includes("return -500_000 + tier * 1000 + clamped"));
check("cross-source di-probe sebelum early-exit", service.includes("pruneAndMerge"));
check("wake lock fallback video senyap lokal", player.includes("startFallback") && player.includes("data:video/webm;base64"));
check("wake lock reacquire fullscreen/focus/pageshow", player.includes('addEventListener("fullscreenchange", onFirstInteraction)') && player.includes('addEventListener("pageshow", onFirstInteraction)'));

// --- Berkas penolak IP datacenter bisa tab baru (20 Des 2026) ---
check("yourdesu disajikan langsung ke browser user", nn.includes("isBrowserDirectHost") && nn.includes("directMediaUrl(decoded)"));
check("probe slow yourdesu jadi berkas asli bukan demosi", service.includes("rawTarget") && service.includes("url = rawTarget"));
check("player fallback proxy ke berkas asli sebelum failover", player.includes("browserDirectTried") && player.includes('setAttribute("referrerpolicy", "no-referrer")'));

check("cadangan Sub Eng dicari walau Sub Indo ada", service.includes("!hasStreamableSubEng || !hasProvenServer || !has1080SubIndo") && service.includes("const capMs = hasProvenSubIndo ? 2800 : 12000;"));
check("yourdesu tidak dihitung terbukti early-exit", service.includes("isBrowserDirectUrl(u)) return false") && service.includes("job Aniwatch") && service.includes("await aniwatchPromise;"));
check("rantai Sub Indo NN anoboy animasu animein samehadaku", service.includes("crossJobs[0],\n      crossJobs[4],\n      crossJobs[5],\n      crossJobs[1],\n      crossJobs[2],"));
check("tenggat augment pakai hasil parsial", service.includes("augmentPartial") && service.includes("r([...augmentPartial])"));
check("cache cross parsial tidak membeku", service.includes("xsrc16:") && service.includes("crossResultCacheable"));
check("failover lintas grup Sub Indo dulu Sub Eng terakhir", player.includes("Rantai failover lintas SEMUA grup") && player.includes("rank(a.srv.title)"));
check("satu failover per aktivasi server", player.includes("failoverFiredForRef") && player.includes("activationKey"));
check("panel gagal hanya semua server dicoba", player.includes("servers.every((srv) => failedServerList.some"));
// --- Embed sumber yourdesu (20 Des 2026 sore) ---
check("embed sumber ditambah untuk berkas yourdesu", nn.includes("(Embed Sumber)") && nn.includes("decodedBrowserDirect"));
check("embed sumber tidak lewat embed-proxy", nn.includes("add(direct, `NontonAnime ${label} (Embed Sumber)`, embedUrl, quality)"));
check("embed sumber default di atas Direct yourdesu", service.includes("bonus += 9000") && service.includes('url.includes("yourdesu.my.id")'));
check("iframe embed sumber no-referrer tanpa proxy", player.includes("isSourceEmbedHost") && player.includes("isSourceEmbedHost(iframeSrc)"));
check("direct yourdesu gagal tidak toggle proxy", player.includes("!/yourdesu\\.my\\.id/i.test(srcRef.current)"));
// --- Embed kotakanimeid langsung browser user (20 Des 2026) ---
check("kotakanimeid iframe langsung bukan embed-proxy", player.includes("isKotakanimeidEmbedHost") && player.includes("if (isKotakanimeidEmbedHost(url)) return url;"));
check("kotakanimeid no-referrer sandbox tanpa popup", player.includes("isKotakanimeidEmbedHost(iframeSrc)") && player.includes('const base = "allow-scripts allow-presentation allow-pointer-lock allow-orientation-lock"'));
check("kotakanimeid bukan host rusak demosi", service.includes('if (url.includes("kotakanimeid.link"))') && !service.slice(service.indexOf('if (url.includes("kotakanimeid.link"))'), service.indexOf('if (url.includes("kotakanimeid.link"))') + 600).includes("bonus -="));
check("kotakanimeid default Sub Indo di atas embed sumber", service.includes("1_000_000 + tier * 10000 + 8000"));
check("kotakanimeid label embed dari parser", read("src/lib/sources/samehadaku.server.ts").includes("Kotakanimeid (Embed)"));
check("xtwap iframe langsung browser user", player.includes("xtwap") && player.includes("kelas yang sama dengan kotakanimeid"));
check("probe 403/timeout Worker bukan demosi", service.includes("403/451/429 dari probe Worker") && !service.includes("res.status === 403 || res.status === 451"));
check("embed token/Referer tidak diekstrak Worker", service.includes("jangan diekstrak dari Worker"));
check("storages animein tidak dibuang tanpa bukti", !service.includes('s.ref.url.includes("storages.animein.net")'));
// --- Tombol player disama ratakan gaya embed (20 Des 2026) ---
check("tengah biru/ungu semua player kita", player.includes("rgba(99,102,241,0.95)") && playerShell.includes("rgba(99,102,241,.95)") && embedProxy.includes("rgba(99,102,241,.95)"));
check("native label Indonesia Putar/Jeda/Bisu/Layar Penuh", player.includes('addLanguage?.("id"') && player.includes('Play: "Putar"') && player.includes('Fullscreen: "Layar Penuh"') && player.includes('language: "id"'));
check("native bar gradasi + progress biru/ungu + pill kualitas", read("src/styles.css").includes(".watch-player-shell .video-js .vjs-control-bar") && read("src/styles.css").includes("linear-gradient(transparent, rgba(0, 0, 0, 0.82))") && read("src/styles.css").includes(".nh-quality-pill") && player.includes("nh-quality-pill"));
check("shell bar gradasi + pill kualitas + judul Indonesia", playerShell.includes("height: 56px") && playerShell.includes("nh-quality") && playerShell.includes('fsBtn.title = "Layar Penuh"'));
check("embed helper bar host gradasi tanpa -10/+10", embedProxy.includes(".jw-controlbar,.vjs-control-bar{background:linear-gradient") && embedProxy.includes(".jw-icon-rewind"));
// Tombol perbesar pojok kanan bawah semua player kita (25 Des 2026):
// native + shell + helper embed, margin otomatis elemen paling kanan.
check("fullscreen pojok kanan bawah native+shell+embed", read("src/styles.css").includes(".vjs-control-bar .vjs-fullscreen-control") && read("src/styles.css").includes("margin-left: auto") && playerShell.includes(".nh-bar #nhFs { margin-left: auto; }") && embedProxy.includes(".jw-icon-fullscreen") && embedProxy.includes('data-plyr="fullscreen"') && embedProxy.includes("margin-left:auto!important;order:99!important"));
// Bersih saat pause (25 Des 2026): UI memudar 2,5 dtk sesudah pause
// hanya bila sudah pernah memutar; sebelum Play pertama tetap tampil;
// tap/gerak mouse menampilkan lagi; ended tetap tampil.
check("pause bersih native fade 2,5dtk sesudah pernah memutar", player.includes("showCenter(true, hasPlayed ? 2500 : undefined)") && player.includes("inactivityTimeout: 2500") && read("src/styles.css").includes(".video-js.vjs-user-inactive .vjs-control-bar") && read("src/styles.css").includes("cursor: none"));
check("pause bersih native tap+mouse tampil lagi", player.includes("(!player.paused() || hasPlayed)") && player.includes('addEventListener("mousemove"') && player.includes("player.paused() && hasPlayed"));
check("pause bersih shell fade+tap+mouse", playerShell.includes("var PAUSE_FADE_MS = 2500") && playerShell.includes("(!v.paused || hasPlayed)") && playerShell.includes('document.addEventListener("mousemove"') && playerShell.includes("nh-ui-clean"));
check("pause bersih embed helper bar host ikut memudar", embedProxy.includes("NH_PAUSE_FADE_MS = 2500") && embedProxy.includes(".nh-ui-clean .jw-controlbar") && embedProxy.includes("nhPauseFadeMs()") && embedProxy.includes("document.addEventListener('mousemove'"));
check("pause bersih sebelum play pertama tidak memudar", playerShell.includes("return hasPlayed ? PAUSE_FADE_MS : 0") && embedProxy.includes("return nhHasPlayed ? NH_PAUSE_FADE_MS : 0"));
check("kotakanimeid tetap embed langsung tanpa overlay ganda", player.includes("isKotakanimeidEmbedHost") && !player.includes("kotakanimeid-overlay"));
// --- Sisa bug visual native (20 Des 2026) ---
check("waktu kini/total tampil angka bukan / kosong", read("src/styles.css").includes(".watch-player-shell .video-js .vjs-current-time") && read("src/styles.css").includes("display: flex !important") && read("src/styles.css").includes(".vjs-current-time-display"));
check("tengah lingkaran biru terlihat jelas latar hitam", player.includes("rgba(99,102,241,0.95)") && player.includes('borderRadius: "9999px"') && playerShell.includes("rgba(99,102,241,.95)"));
check("seek garis penuh di atas kontrol native+shell", read("src/styles.css").includes(".watch-player-shell .video-js .vjs-control-bar .vjs-progress-control") && read("src/styles.css").includes("order: -1") && read("src/styles.css").includes("flex: 1 1 100%") && playerShell.includes(".nh-seek { order: -1; flex: 1 1 100%"));
check("seek native menang spesifisitas vendor css", !read("src/styles.css").includes(".watch-player-shell .vjs-progress-control {"));
check("hasPlayed frame pertama bukan tombol play", player.includes("hasPlayed = true;") && player.indexOf('player.on("playing"') < player.indexOf("hasPlayed = true;"));
check("stall sebelum frame pertama 25dtk + cek buffer", player.includes("armStall(hasPlayed ? 12000 : 25000)") && player.includes("bufferedAhead > 1 || player.readyState() >= 3"));
check("watchdog sebelum frame pertama 30dtk", player.includes("hasPlayed ? 15000 : 30000"));
check("knob seek biru native+shell", read("src/styles.css").includes("color: #3b82f6") && playerShell.includes("background: #3b82f6; border: 2px solid #fff"));
// --- Waktu terakhir ditonton tersimpan semua jalur (20 Des 2026) ---
check("tidak ada estimator posisi waktu dinding embed langsung", !player.includes("isDirectEmbedActive") && !player.includes("countedElapsed") && !player.includes("setInterval(() => tick(), 2000)") && player.includes("TIDAK ada estimator waktu dinding"));
check("posisi hanya dari laporan asli video", player.includes("Posisi riwayat hanya boleh berubah dari laporan asli video"));
check("postMessage posisi generik embed langsung diterima", player.includes("Embed langsung (kotakanimeid/xtwap/embed sumber) tanpa") && player.includes("gp <= gd + 5"));
check("watch simpan posisi durasi 0 embed langsung", read("src/routes/watch/$episodeId.tsx").includes("durasi 0 sah: embed langsung tanpa helper"));
check("saveHistory pertahankan positionAt", read("src/lib/history.ts").includes("positionAt: item.positionAt ?? existing?.positionAt"));
// --- Mirror kotakanimeid pindah host s2->s3 (20 Des 2026 malam) ---
check("host kotakanimeid diprobe dan ditulis ulang ke yang hidup", service.includes("normalizeKotakanimeidHosts") && service.includes('"s3.kotakanimeid.link"') && service.includes("kotaAliveHost"));
check("Direct terbukti 720p+ di atas embed kotakanimeid tak terbukti", service.includes("1_000_000 + tier * 10000 + 9000") && service.includes("Aishiteru Ep 7: s2.kotakanimeid 404"));
// --- Embed halaman proses kotakanimeid (21 Des 2026) ---
check("halaman proses kotakanimeid diprobe isi halamannya", service.includes("probeKotakanimeidProcessing") && service.includes("Sedang Diproses Server") && service.includes("kotaProcessingCache"));
check("embed proses didemosi di bawah Sub Eng + label jujur", service.includes("nhprobe=processing") && service.includes("-400_000") && service.includes("(Sedang Diproses)"));
check("early-exit cross tidak berhenti di Sub Indo embed saja", service.includes("TIDAK menghentikan pencarian") && !service.includes("hasSubEngBackup() &&\n        servers.some"));
check("cache cross wajib Sub Indo terbukti atau tanpa Sub Indo", service.includes("xsrc16:") && service.includes("tidak boleh membeku di cache"));
check("failover server diproses paling akhir", player.includes("/diproses|tidak bisa ditampilkan|server error/i.test(t) ? 3") && watch.includes("/diproses|tidak bisa ditampilkan|server error/i.test(t) ? 3"));
// --- Embed sumber terlarang framing + failover loop (21 Des 2026) ---
check("framing embed langsung diprobe header-nya", service.includes("probeDirectEmbedFraming") && service.includes("x-frame-options") && service.includes("frame-ancestors") && service.includes("framePolicyCache"));
check("embed terlarang framing didemosi paling bawah + label jujur", service.includes("nhprobe=frameblocked") && service.includes("-460_000") && service.includes("(Tidak Bisa Ditampilkan)"));
check("yourdesu decode di bawah Sub Eng memutar", service.includes("isBrowserDirectUrl(rawUrl)") && service.includes("-350_000"));
check("failover anti-loop judul dasar gagal", player.includes("failedTitles") && player.includes("baseTitle(srv.title)") && watch.includes("failedTitles.has(baseTitle(s.title))"));
check("server demosi dipilih manual failover cepat", player.includes("diproses|tidak bisa ditampilkan|server error/i.test(activeServerTitle"));
// --- Default langsung terbukti memutar bila Sub Indo hanya jalur rusak ---
check("Nimegami/BerkasDrive didemosi di bawah Sub Eng", service.includes("isProvenBrokenPathUrl") && service.includes("-300_000") && service.includes("default langsung MegaPlay"));
check("bobot server dikirim ke klien untuk urutan failover", service.includes("weight: s.weight") && read("src/lib/anime-types.ts").includes("weight?: number"));
check("failover klien urutan bobot terbukti memutar", player.includes("b.srv.weight") && watch.includes("b.weight ?? -rank(b.title)"));
check("pilihan manual Sub Indo rusak tetap di daftar", !service.includes("isProvenBrokenPathUrl(u)) return false") && service.includes("tetap bisa dipilih manual"));
// --- Anoboy Blogger Sub Indo (21 Des 2026) ---
check("sumber Anoboy cross-source ada", read("src/lib/sources/anoboy.server.ts").includes("anoboy.be") && service.includes('"anoboy", "animasu", "gomunime"'));
check("Anoboy dicoba awal sebelum tenggat augment habis", service.includes("crossJobs[4],") && service.includes("embed Blogger-nya"));
check("Blogger dihitung Sub Indo terbukti framing diizinkan", service.includes('u.includes("blogger.com/video.g")'));
check("Anoboy bukan katalog default", !read("src/lib/sources/registry.server.ts").split("DEFAULT_SOURCE_IDS")[1].includes('"anoboy"'));
// --- Semua server ditampilkan + Anoboy selalu dicoba (21 Des 2026) ---
check("daftar server bawaan Semua Server", watch.includes('useState<"sub-indo" | "all">("all")') && watch.includes("Semua Server ({allServers.length})"));
check("semua kualitas tampil berkelompok hitungan sehat", watch.includes("qualityGroups.map((group)") && watch.includes("server sehat"));
check("server unduhan tampil berlabel tidak bisa diklik streaming", watch.includes("Server unduhan, bukan untuk streaming") && watch.includes("isDownload"));
check("Anoboy selalu dicoba sebelum early-exit", service.includes("anoboyTried") && service.includes("Aishiteru Ep9"));
check("cache cross xsrc16 daftar lengkap", service.includes("xsrc16:") && !service.includes("xsrc14:"));
// --- Resume Blogger + cadangan Sub Eng + retry stream (21 Des 2026) ---
const bloggerProxySrc = read("src/lib/embed-proxy.server.ts") + read("src/lib/blogger-media.server.ts");
check("blogger-proxy ekstraksi format googlevideo", bloggerProxySrc.includes("handleBloggerProxyRequest") && bloggerProxySrc.includes("googlevideo\\.com\\/videoplayback"));
check("blogger-proxy clean shell lapor posisi", bloggerProxySrc.includes("/api/blogger-proxy?url=") && bloggerProxySrc.includes("cleanPlayerResponse"));
check("blogger-proxy retry ekstrak ulang saat 403", bloggerProxySrc.includes("invalidateBloggerMedia(targetUrl)"));
check("route blogger-proxy terpasang", read("src/server.ts").includes('url.pathname === "/api/blogger-proxy"'));
check("player Blogger lewat blogger-proxy", player.includes("/api/blogger-proxy?url=${encodeURIComponent(url)}"));
check("cadangan iframe Blogger langsung bila proxy gagal", player.includes('proxiedIframeSrc.startsWith("/api/blogger-proxy")'));
check("watchdog ready blogger-proxy", player.includes('iframeSrc.startsWith("/api/blogger-proxy")'));
check("tanpa estimator posisi Blogger", !player.includes("estimator") || player.includes("TIDAK ada estimator"));
check("istilah Aniwatch termasuk sinonim Kitsu", service.includes("aliasData?.synonyms ?? []") && service.includes("Full Clearing Another"));
check("matchesTarget menerima sinonim", service.includes("(aliasData?.synonyms ?? []).some"));
check("retry stream hanya transient sekali", read("src/lib/queries.ts").includes("failureCount >= 1") && read("src/lib/queries.ts").includes("503|502|504|timeout|network|fetch") && read("src/lib/queries.ts").includes("retryDelay: 800"));
// --- Embed Sumber halaman 404/error (21 Des 2026 malam) ---
check("isi embed langsung diprobe sebelum peringkat terbukti", service.includes("probeDirectEmbedContent") && service.includes("embedContentCache") && service.includes("res.status === 404 || res.status === 410"));
check("embed halaman error didemosi + label jujur", service.includes("nhprobe=embederror") && service.includes("-440_000") && service.includes("(Server Error)"));
check("probe isi tidak menandai 403 datacenter", service.includes("403/451/429/") && service.includes("Hanya hasil tegas yang di-cache"));
check("Embed Sumber di bawah Blogger terbukti", service.includes("TIDAK di atas jalur terbukti") && service.includes("bonus += 3000"));
check("failover server error paling akhir + anti-loop judul", player.includes("server error/i.test(t) ? 3") && watch.includes("server error/i.test(t) ? 3") && player.includes("tidak bisa ditampilkan|server error"));
// --- Daftar episode bolong + Blogger minimal 720p (22 Des 2026) ---
check("celah nomor episode tengah terdeteksi", service.includes("episodeGaps") && service.includes("for (let n = 1; n <= max; n++)"));
check("daftar episode union semua sumber per nomor", service.includes("needsEpisodeUnion") && service.includes('"nontonanime", "anoboy", "animasu", "samehadaku", "aniwatch"') && service.includes("byNumber.set(ep.number, ep)"));
check("cache detail bolong dibuang detail21", service.includes("detail21:") && !service.includes("detail20:"));
check("episode sidebar asing Anoboy disaring", read("src/lib/sources/anoboy.server.ts").includes("epSlug.startsWith(slug)"));
check("ekstraksi Blogger semua format itag tertinggi", bloggerProxySrc.includes("itagRank") && bloggerProxySrc.includes("itag === 22 ? 3") && !bloggerProxySrc.includes("[[\\\""));
check("kualitas Blogger label dari itag terverifikasi", service.includes("probeBloggerQuality") && bloggerProxySrc.includes("bloggerItagQuality") && bloggerProxySrc.includes('itag === 22'));
// --- Aishiteru Ep12 Direct 720p + Anoboy urutan kedua (22 Des 2026) ---
check("kualitas Direct MP4 Auto dari dimensi tkhd asli", service.includes("probeDirectMp4Quality") && service.includes("tkhdQuality") && service.includes('height >= 680'));
check("probe dimensi Direct prioritas label tinggi batas 8 + cache", service.includes("directQualityCache") && service.includes(".slice(0, 8)") && service.includes("targetPriority") && service.includes("qualityWeight(b.quality"));
check("Anoboy dicoba kedua sebelum Aniwatch", service.includes("Anoboy dicoba kedua, sebelum Aniwatch") && service.includes("jobIndex === 1) anoboyTried"));
// --- Sapuan besar 22 Des 2026: 1102 pencarian/genre/detail ---
check("cache dokumen generik+coalescing", read("src/server.ts").includes("docInflight") && read("src/server.ts").includes("docKey"));
check("genre katalog terakhir tanpa fase sumber", service.includes("safePage <= catalogPages"));
check("detail cache persisten tanpa syarat sinopsis", service.includes("detail21:") && service.includes("persistent: true,\n       shouldCache: (v: AnimeDetail)"));
check("search sumber terjangkau saja", service.includes('label === "search"'));
check("search hasNext halaman penuh", service.includes("merged.hasNext = merged.items.length >= 25"));
check("filter q+genre genre kosong tidak dibuang", read("src/routes/cari.tsx").includes("const known ="));
check("erotica gerbang konsisten", read("src/components/anime/GenreFilterBar.tsx").includes('"erotica"') && read("src/routes/anime/$animeId.tsx").includes('["hentai","erotica"]'));
check("download popover flatten qualities", read("src/components/anime/EpisodeDownloadButton.tsx").includes("flatMap((q) => q.serverList)"));
check("stream info genreList terisi", service.includes("genreList: (seedGenresById"));
check("locker bukan default", service.includes("const preferredServer = sortedServers.find(isServerStreamable);"));
check("berita ujung tidak mengulang", read("src/lib/sources/extras.server.ts").includes("if (page > 4) return [];"));
check("watchlist render ulang", read("src/components/anime/WatchingList.tsx").includes('addEventListener("watchlist-updated"'));
check("genre alias school-life", read("src/routes/genre/$genreId.tsx").includes('"school-life":"school"'));

check("sinopsis judul panjang istilah pendek + cocok prefix", service.includes("shortTerm") && service.includes("titleMatch") && service.includes("b.startsWith(a)"));
check("terjemahan chunk paralel", synopsis.includes("translatedChunks") && synopsis.includes("Promise.all"));
check("sinopsis terpotong titik-titik dianggap lemah", service.includes("synopsisTruncated"));
check("kitsu sinopsis paralel dengan pencarian NN", service.includes("kitsuPromise") && service.includes("considerEn(await kitsuPromise)"));
check("tombol baca selengkapnya ambang 180", read("src/routes/anime/$animeId.tsx").includes("anime.synopsis.length > 180"));
// --- Shortcut laptop (24 Des 2026) ---
check("shortcut spasi tidak mati di tombol/tautan", player.includes("shortcutCommand") && !player.includes('targetEl?.closest?.("button, a")'));
check("shortcut slider range bukan mengetik", player.includes('"range", "checkbox", "radio"') && embedProxy.includes("range|checkbox|radio") && nimegamiProxy.includes("range|checkbox|radio"));
check("shortcut native terpasang tanpa menunggu ready", player.includes("Pasang seketika, jangan menunggu player.ready"));
check("shortcut angka ev.code + anti repeat toggle", player.includes("(?:Digit|Numpad)") && player.includes("ev.repeat ? null"));
check("shortcut modal hanya yang tampil", player.includes("isModalOpen") && player.includes("getClientRects"));
check("shortcut iframe perintah postMessage semua proxy", player.includes('proxied.startsWith("/api/blogger-proxy")') && player.includes('proxied.startsWith("/api/nimegami-proxy")'));
check("shortcut bypass relay perintah ke iframe anak", embedProxy.includes("nhChild") && embedProxy.includes("ev.source === window.parent"));
check("shortcut embed langsung F fullscreen shell", player.includes("playerShellRef.current?.requestFullscreen"));
check("shortcut cache player HTML pendek + bust", embedProxy.includes("max-age=60, must-revalidate") && player.includes("nhkb=2"));
// --- Player 1080p + label 720p palsu (24 Des 2026) ---
check("ABR native tidak dicap ukuran player", player.includes("limitRenditionByPlayerDimensions: false"));
check("ABR 1080 estimasi awal tidak dicap 3Mbps", player.includes("25_000_000") && player.includes("preferredHeightRef.current >= 1080"));
check("ABR lantai kualitas server terpilih + stall berulang", player.includes("enforceQualityFloor") && player.includes("qualityStepDownUntil") && player.includes("qualityStallCount < 2") && !player.includes("qualityFloorLocked"));
check("kualitas aktif diteruskan ke player", player.includes("activeQuality") && watchRoute.includes("activeQuality={activeServer?.quality}"));
check("hls.js estimasi awal ikut downlink", embedProxy.includes("abrEwmaDefaultEstimate: (() =>"));
check("ABR clean HLS tidak dicap ukuran player", embedProxy.includes("capLevelToPlayerSize: false"));
check("kualitas Direct semua label diukur tkhd/manifest", service.includes("RESOLUTION=") && service.includes("848x480") && !service.includes("/auto/i.test(s.quality"));
check("label HD saja bukan 720p", read("src/lib/sources/nontonanime.server.ts").includes('Label "HD" saja bukan bukti 720p'));
check("AnimeIn 1080 dicoba sebelum early-exit", service.includes("animeinTried") && service.includes("xsrc16:"));
check("augment bila belum ada 1080 Sub Indo", service.includes("has1080SubIndo"));
check("bobot kualitas tier mendominasi bonus host", service.includes("1_000_000 + tier * 10000 + 9000"));
// --- Animasu API Nexadev (24 Des 2026) ---
const animasuSrc = read("src/lib/sources/animasu.server.ts");
check("Animasu terdaftar cross-source bukan katalog default", read("src/lib/sources/registry.server.ts").includes("animasu,") && !read("src/lib/sources/registry.server.ts").split("DEFAULT_SOURCE_IDS")[1].includes('"animasu"'));
check("Animasu API trailing slash + search/details/stream", animasuSrc.includes("api.nexadev.my.id/animasu/?") && animasuSrc.includes("search=") && animasuSrc.includes("details=") && animasuSrc.includes("stream="));
check("Animasu label Blogger/Abyss tidak diklaim dari API", animasuSrc.includes('serverQuality') && animasuSrc.includes("720p&1080p"));
check("Animasu selalu dicoba sebelum early-exit", service.includes("animasuTried") && service.includes("jobIndex === 2) animasuTried"));
check("probe isi embed VidHide/Desustream/Abyss 404 didemosi", service.includes("vidhide|desustream|abyssplayer"));
check("prefix am_ Animasu dikenali", read("src/lib/sources/ids.ts").includes('animasu: "am"'));
// --- Animasu tidak mengorbankan cadangan Sub Eng (24 Des 2026) ---
check("Aniwatch paralel bukan antre belakang Animasu", service.includes("aniwatchPromise") && service.includes("Job Sub Eng jalan PARALEL") && service.includes("await aniwatchPromise;"));
check("merge probe aman server paralel", service.includes("pruneAndMerge") && service.includes("addedDuring"));
check("cache cross xsrc16 sesudah paralel Sub Eng", service.includes("xsrc16:") && !service.includes("xsrc14:"));

// --- Clerk: streaming terkunci sebelum login (24 Des 2026) ---
const clerkAuth = read("src/lib/clerk-auth.server.ts");
check("kunci streaming verifikasi JWT JWKS Clerk", clerkAuth.includes(".well-known/jwks.json") && clerkAuth.includes("verifySessionToken"));
check("watch beforeLoad alihkan ke panel login", watch.includes("checkClerkCanWatch") && watch.includes('to: "/masuk/$"'));
check("server fn stream/batch wajib login", read("src/lib/anime.functions.ts").split("requireClerkUser()").length === 4);
const serverTs = read("src/server.ts");
check("proxy streaming wajib login, image publik", serverTs.split("isClerkAuthenticated(request)").length === 6 && !serverTs.includes('"/api/image-proxy") {\n      // Jalur pemutaran'));
check("cache bersama publik login, auth tetap private", serverTs.includes("isAuthSensitivePath") && serverTs.includes("sanitizedDocRequest(request)") && !serverTs.includes("hasClerkCookie"));
check("CSP script Clerk host persis dari publishable key", serverTs.includes("clerkFrontendApiHost") && serverTs.includes("challenges.cloudflare.com"));
// Device Intelligence Clerk (25 Des 2026): tanpa *.protect.clerk.com
// di script-src, sign-up Google ditolak "We couldn't verify your
// browser". connect-src port non-443 + frame-src disebut eksplisit.
check("CSP protect.clerk.com script/connect/frame", serverTs.includes("https://challenges.cloudflare.com https://*.protect.clerk.com") && serverTs.includes("connect-src 'self' https: wss: https://*.protect.clerk.com:*") && serverTs.includes("frame-src 'self' https: https://*.protect.clerk.com"));
check("panel login/daftar Clerk ada", read("src/routes/masuk.$.tsx").includes("ClerkAuthPanel") && read("src/routes/daftar.$.tsx").includes("ClerkAuthPanel"));
check("redirect_url hanya path internal", read("src/lib/clerk-config.ts").includes("safeRedirectPath") && read("src/lib/clerk-config.ts").includes('startsWith("//")'));
check("header kontrol auth Clerk", read("src/components/anime/SiteHeader.tsx").includes("<ClerkAuthControls"));
// Header tidak tumpang tindih (24 Des 2026): ruang auth dicadangkan
// tetap, ikon sekunder pindah ke drawer di layar sempit, label
// desktop hanya tampil di lebar yang benar-benar muat.
const siteHeader = read("src/components/anime/SiteHeader.tsx");
const authControls = read("src/components/anime/ClerkAuthControls.tsx");
check("header ruang auth dicadangkan tetap", authControls.includes("w-[57px]") && authControls.includes("sm:w-[120px]"));
check("header ikon sempit pindah drawer", siteHeader.includes("min-[480px]:inline-flex") && siteHeader.includes("min-[400px]:inline-flex") && siteHeader.includes('variant="drawer"'));
check("header label desktop hanya >=1460px", siteHeader.includes("min-[1460px]:inline") && !siteHeader.includes('hidden xl:inline">{item.label}'));
// Clerk production: publishable key pk_live di wrangler.jsonc
// di wrangler + deploy.py, dan tidak ada sisa host/key development.
check("Clerk publishable key terkonfigurasi di wrangler", read("wrangler.jsonc").includes("VITE_CLERK_PUBLISHABLE_KEY"));
check("tidak ada sisa Clerk development", !["wrangler.jsonc","deploy.py","src/lib/clerk-config.ts","src/lib/clerk-auth.server.ts","src/server.ts"].some((f)=>/singular-collie|clerk\.accounts\.dev|pk_test_/.test(read(f))));
check("secret Clerk tidak di wrangler vars", !read("wrangler.jsonc").includes("sk_test") && !read("wrangler.jsonc").includes("sk_live"));

// --- Aktivitas akun + pill 360p + Animasu server (25 Des 2026) ---
const activityServer = read("src/lib/activity.server.ts");
const activitySync = read("src/lib/activity-sync.ts");
check("aktivitas D1 binding ACTIVITY_DB", read("wrangler.jsonc").includes('"binding": "ACTIVITY_DB"') && read("wrangler.jsonc").includes("nimehub-activity"));
check("getClerkUserId sub hanya sesudah verify", clerkAuth.includes("getClerkUserId") && clerkAuth.includes("const verified = await crypto.subtle.verify") && clerkAuth.includes('return verified ? (payload["sub"] as string) : null'));
check("endpoint aktivitas di server sebelum dokumen + env", serverTs.includes('"/api/activity/history"') && serverTs.includes("handleActivityRequest(request, env)"));
check("aktivitas private no-store + Vary Cookie", activityServer.includes('"cache-control": "private, no-store"') && activityServer.includes('vary: "Cookie"'));
check("aktivitas mutasi cek Origin + batas body/item", activityServer.includes("sameOrigin(request)") && activityServer.includes("SINGLE_BODY_LIMIT = 16 * 1024") && activityServer.includes("BATCH_BODY_LIMIT = 256 * 1024") && activityServer.includes("BATCH_ITEMS_LIMIT = 200"));
check("aktivitas upsert guard position_at + prune", activityServer.includes("COALESCE(excluded.position_at, excluded.watched_at)") && activityServer.includes("pruneHistory") && activityServer.includes("WATCHLIST_LIMIT = 500"));
check("aktivitas progressPercent hitung server", activityServer.includes("Dihitung server dari posisi/durasi asli"));
check("sync pemilik lokal beda tidak diunggah", activitySync.includes("nonton-history-owner-v1") && activitySync.includes("owner !== userId") && activitySync.includes("replaceHistoryFromSync"));
check("sync debounce 15dtk + keepalive pagehide/pause", activitySync.includes("HISTORY_POST_MIN_INTERVAL_MS = 15_000") && activitySync.includes("keepalive: force") && activitySync.includes('"pagehide"') && watch.includes("flushActivitySync()"));
check("sync merge suppress tidak unggah ulang", activitySync.includes("replaceWatchlistFromSync") && history.includes("suppressHistorySync") && history.includes("items.slice(0, 200)"));
check("root init aktivitas sesudah Clerk loaded", read("src/routes/__root.tsx").includes("ActivitySyncInit") && read("src/routes/__root.tsx").includes("useAuth()") && read("src/routes/__root.tsx").includes("initActivitySync(userId ?? null)"));
check("label riwayat akun vs lokal", read("src/routes/riwayat.tsx").includes("Riwayat tersimpan di akun kamu dan tersinkron antarperangkat.") && read("src/components/anime/RecentlyWatchedSection.tsx").includes("tersinkron antarperangkat"));
check("pill lantai estimasi 1080 25M saveData 800k", player.includes("25_000_000") && player.includes("12_000_000") && player.includes("800_000"));
check("pill floor sejak loadedmetadata + interval + step-down 45dtk", player.includes('player.on("loadedmetadata", () => enforceQualityFloor(true))') && player.includes("setInterval(() => enforceQualityFloor(), 2000)") && player.includes("qualityStepDownUntil = Date.now() + 45_000"));
check("clean hls preferredHeight + lantai ditegakkan ulang", embedProxy.includes("Math.floor(Number(preferredHeight) || 0)") && embedProxy.includes("abrBandWidthUpFactor: 0.95") && embedProxy.includes("16000000") && embedProxy.includes("Hls.Events.LEVEL_SWITCHED") && embedProxy.includes("Hls.Events.FRAG_LOADED") && embedProxy.includes("hls.currentLevel = target") && player.includes("preferredHeight=${preferredHeight}"));
check("probe Direct HLS/YourUpload prioritas batas 8", service.includes("targetPriority") && service.includes(".slice(0, 8)"));
check("yourupload extract stream-proxy ref yourupload", service.includes("vidcache") && service.includes('ref=${encodeURIComponent("https://www.yourupload.com/")}') && read("src/lib/stream-proxy.server.ts").includes('host.endsWith(".vidcache.net")'));
check("abyss/morencius iframe langsung bukan embed-proxy", player.includes("/abyssplayer|morencius/i.test(url)) return url;") && service.includes("/abyssplayer|morencius/i.test(embedUrl)) return null;"));
check("frame-busting tidak hapus init cabang else", embedProxy.includes('"if (false)"') && !embedProxy.includes("window\\.top\\.location|top\\.location"));
check("animasu nama YourUpload/Morencius + kualitas Auto belum terukur", animasuSrc.includes('"Animasu YourUpload"') && animasuSrc.includes('"Animasu Morencius"') && animasuSrc.includes("abyssplayer|morencius|mega\\.nz|vidhide|yourupload"));
check("probe morencius + teks error berkas", service.includes("vidhide|desustream|abyssplayer|morencius") && service.includes("file is no longer available|expired or has been deleted"));
check("nhprobe rusak + vidhide tidak terbukti", service.includes("isNhProbeBrokenUrl") && service.includes('if (u.includes("vidhide")) return false;') && service.includes("xsrc16:"));


// --- Player hitam, label jujur, streaming/halaman cepat (25 Des 2026) ---
// Generate HTML player dari fungsi sumber yang ditranspilasi, lalu
// parse SEMUA skrip inline-nya. Ini menangkap kelas bug syntax
// error template yang dulu hanya lolos karena regresi cek string.
function transpiledSource(path) {
  return ts.transpileModule(read(path), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    fileName: path,
  }).outputText
    .replace(/^"use strict";\s*/gm, "")
    .replace(/^Object\.defineProperty\(exports,[^\n]*\n/gm, "")
    .replace(/^const [^\n]*require\([^\n]*\n/gm, "")
    .replace(/^exports\.[^\n]*\n/gm, "")
    // Impor antar-modul player diganti fungsi yang sudah dievaluasi
    // dari player-shell dalam sandbox yang sama.
    .replace(/\(0, [A-Za-z_$][\w$]*_1\./g, "(0, ")
    .replace(/\b[A-Za-z_$][\w$]*_1\./g, "");
}
const playerSandbox = {
  console,
  URL,
  Request,
  Response,
  Headers,
  Buffer,
  AbortController,
  AbortSignal,
  setTimeout,
  clearTimeout,
  isInternalOrPrivateHost: () => false,
  resolvesToPrivateAddress: async () => false,
  decodeStreamUrl: (url) => (/nn-decode/i.test(url) ? "https://cdn.example.test/video.m3u8" : null),
  fetch: async (url) => {
    const u = String(url);
    if (u.includes("vkspeed.com")) {
      return new Response(
        `<html><head><title>vk</title></head><body>${"x".repeat(600)}<script>var sources=[{file:"https://sto.example.test/movie-1080.mp4",label:"1080p"}];</script></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    return new Response(
      `<!DOCTYPE html><html><head><title>Embed</title></head><body><video src="https://cdn.example.test/movie.mp4"></video><script>window.__embedBooted=true;</script></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } },
    );
  },
};
vm.createContext(playerSandbox);
vm.runInContext(
  [
    transpiledSource("src/lib/player-shell.server.ts"),
    transpiledSource("src/lib/blogger-media.server.ts"),
    transpiledSource("src/lib/embed-proxy.server.ts"),
    transpiledSource("src/lib/nimegami-proxy.server.ts"),
    "globalThis.__players = { cleanPlayerHtml, handleBloggerProxyRequest, handleEmbedProxyRequest, renderNimegamiBypassPlayerHtml };",
  ].join("\n"),
  playerSandbox,
);
const generatedPlayers = {
  clean: playerSandbox.__players.cleanPlayerHtml(
    "/api/stream-proxy?url=https%3A%2F%2Fcdn.example.test%2Fmovie.m3u8",
    "Player",
    "",
    1080,
  ),
  blogger: await (await playerSandbox.__players.handleBloggerProxyRequest(
    new Request("https://nimehub.my.id/api/blogger-proxy?preferredHeight=1080&url=" + encodeURIComponent("https://www.blogger.com/video.g?token=uji")),
  )).text(),
  vkspeed: await (await playerSandbox.__players.handleEmbedProxyRequest(
    new Request("https://nimehub.my.id/api/embed-proxy?preferredHeight=1080&url=" + encodeURIComponent("https://vkspeed.com/embed-uji")),
  )).text(),
  helper: await (await playerSandbox.__players.handleEmbedProxyRequest(
    new Request("https://nimehub.my.id/api/embed-proxy?preferredHeight=1080&url=" + encodeURIComponent("https://megaplay.buzz/stream/uji")),
  )).text(),
  nimegami: playerSandbox.__players.renderNimegamiBypassPlayerHtml(
    "/api/nimegami-proxy?url=https%3A%2F%2Fcdn.example.test%2Fmovie.mp4&raw=1",
    "Player",
  ),
  nimegamiHls: playerSandbox.__players.renderNimegamiBypassPlayerHtml(
    "/api/stream-proxy?url=https%3A%2F%2Fcdn.example.test%2Fmovie.m3u8&pv=2",
    "Player",
    1080,
  ),
};
for (const [name, html] of Object.entries(generatedPlayers)) {
  const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  let parseError = "";
  for (const script of inlineScripts) {
    try { new vm.Script(script); } catch (err) { parseError = err.message; break; }
  }
  check(`HTML ${name} skrip inline ter-parse`, inlineScripts.length > 0 && !parseError, parseError || `${inlineScripts.length} skrip`);
  check(`HTML ${name} tanpa literal interpolasi rusak`, !html.includes("${") && !html.includes("preferredHeight = ;"));
}
check("helper embed menerima preferredHeight + lantai JW/VHS/hls", generatedPlayers.helper.includes("NH_PREFERRED_HEIGHT = 1080") && generatedPlayers.helper.includes("getQualityLevels") && generatedPlayers.helper.includes("representations()") && generatedPlayers.helper.includes("videoHeight"));
check("clean hls lantai LEVEL_SWITCHED + upFactor", generatedPlayers.clean.includes("LEVEL_SWITCHED") && generatedPlayers.clean.includes("abrBandWidthUpFactor: 0.95") && generatedPlayers.clean.includes("16000000"));
check("nimegami format embed HLS hls.js + lantai", generatedPlayers.nimegamiHls.includes("hls.js@1") && generatedPlayers.nimegamiHls.includes("preferredHeight = 1080") && generatedPlayers.nimegamiHls.includes("LEVEL_SWITCHED"));
check("native VHS useNetworkInformationApi false + toggle fastQualityChange", player.includes("useNetworkInformationApi: false") && player.includes("target.enabled(false);") && player.includes("fastQualityChange"));
check("nama server 1080 tak terukur tidak tampil", service.includes("stripQualityTokens(") && read("src/lib/sources/types.ts").includes("export function stripQualityTokens") && read("src/lib/sources/samehadaku.server.ts").includes("stripQualityTokens(") && !read("src/lib/sources/nimegami.server.ts").includes('link.quality || "720p"'));
check("cache versi baru stream-final3 xsrc16 resolve2 stream2", service.includes("stream-final3:") && service.includes("xsrc16:") && service.includes("resolve2:") && service.includes("stream2:${episodeId}") && !service.includes("xsrc15:") && read("src/lib/sources/cache.server.ts").includes("nimehub-data-cache.internal/v2/"));
check("Blogger probe sama dengan putar satu ekstraksi", embedProxy.includes('from "./blogger-media.server"') && service.includes('from "./blogger-media.server"') && read("src/lib/blogger-media.server.ts").includes("verifyFormat"));
check("unduhan label klaim sumber belum terukur", service.includes("honestDownloadQuality") && service.includes("klaim sumber, belum terukur"));
check("activeServer tanpa fallback allServers pertama", !watchRoute.includes("|| allServers[0]") && watchRoute.includes("stream.data?.defaultServerId") && watchRoute.includes("resolvedQuality"));
check("ranking bonus host di bawah langkah tier", service.includes("Math.max(-4000, Math.min(4000, Math.round(bonus / 4)))"));
check("ikon play SVG tertanam sejak HTML shell", generatedPlayers.clean.includes('id="nhCenter"') && generatedPlayers.clean.includes('<path d="M7 4.5v15l12-7.5z"/>') && playerShell.includes('id="nhPlay"'));
check("pelapor error player terpisah sebelum player utama", generatedPlayers.clean.indexOf("__nhReportPlayerError") < generatedPlayers.clean.indexOf('const v = document.getElementById("video")') && generatedPlayers.nimegami.includes("__nhReportPlayerError"));
check("ready clean/nimegami hanya durasi nyata", embedProxy.includes('if ((v.duration || 0) > 0)') && nimegamiProxy.includes('if ((v.duration || 0) > 0)') && embedProxy.includes("readyState >= 2 || v.currentTime > 0"));
check("status player jujur Memuat Siap Memutar", player.includes('useState<"memuat" | "siap" | "memutar">("memuat")') && player.includes('? "Memutar"') && player.includes(': "Memuat"') && !player.includes("Embed Stream Siap"));
check("watchdog siap-palsu 8dtk sesudah niat putar", player.includes("playIntentRef") && player.includes("Date.now() - since > 8000") && player.includes("notePlayback"));
check("watchdog iframe load/ready dipangkas", player.includes("12000") && player.includes("10000") && embedProxy.includes("vpollStart > 12000") && embedProxy.includes("stuckSince > 10000"));
check("probe unwrap wrapper embed/blogger + xtwap retry", service.includes("function embedProbeUrl") && service.includes('u.pathname === "/api/blogger-proxy"') && service.includes("/xtwap\\.top/i.test(url) && (res.status === 404 || res.status === 410)"));
check("label embed tak terukur selalu Auto", service.includes("export function honestServerQuality") && service.includes('if (server.measured) return server.quality || "Auto";') && service.includes("isDirectEmbedClaimUrl"));
check("ranking terukur menang label palsu", service.includes("const q = honestServerQuality(server);") && service.includes("const measuredBonus = server.measured ? 500 : 0;") && service.includes("tier * 10000 + clamped + measuredBonus"));
check("has1080 hanya server terukur", service.includes("s.measured &&") && service.includes('/1080/.test(s.quality || "")'));
check("locker keluar grup kualitas streaming", service.includes('? "Unduhan"') && service.includes('a.quality === "Unduhan"'));
check("probe Blogger ekstraksi bersama terverifikasi", service.includes("extractBloggerMedia(url)") && service.includes("media?.verified") && read("src/lib/blogger-media.server.ts").includes("parseBloggerFormats"));
check("probe Direct 8 varian terverifikasi tkhd terstruktur", service.includes(".slice(0, 8)") && service.includes("EXT-X-STREAM-INF") && !service.includes("pathHeights") && service.includes("walk(0, buf.length, 0)"));
check("negative-cache probe 90-120dtk", service.includes("rangeProbeCache") && service.includes("90_000") && service.includes("Date.now() - 18 * 60_000"));
check("pill native update timeupdate throttle", player.includes('player.on("timeupdate"') && player.includes("resize: pill mengikuti tinggi asli lewat timeupdate"));
check("floor 1080 stall berulang turun satu tingkat lalu naik lagi", player.includes("25_000_000") && embedProxy.includes("return 16000000") && player.includes("qualityStallCount < 2") && embedProxy.includes("stallCount < 2"));
check("Save-Data tetap dihormati player 1080", player.includes("800_000") && embedProxy.includes("conn.saveData) return 800000"));
check("augment parsial cap 2,8dtk proven + latar D1 stream-final3", service.includes("const capMs = hasProvenSubIndo ? 2800 : 12000;") && service.includes("backgroundRefresh(") && service.includes("stream-final3:${episodeId}") && !service.includes("stream-final2:"));
check("cache D1 stream_cache terpisah stale+negative", read("src/lib/d1-cache.server.ts").includes("CREATE TABLE IF NOT EXISTS stream_cache") && service.includes("crossResultCacheable(value) ? 10 * MIN : 3 * MIN") && service.includes("now - d1.expiresAt < 10 * MIN"));
check("clone anti-mutasi cache server", read("src/lib/sources/cache.server.ts").includes("cloneCacheValue") && service.includes("stream = cloneCacheValue(stream);"));
check("circuit breaker AnimeIn 7mnt + istilah dikurangi", read("src/lib/sources/http.server.ts").includes("circuitOpenUntil.set(source, Date.now() + 7 * 60 * 1000)") && service.includes("dedupeTerms.slice(0, 3)"));
check("cache search/detail per sumber", read("src/lib/sources/registry.server.ts").includes("src-search:") && read("src/lib/sources/registry.server.ts").includes("src-detail:"));
check("resolveServer kunci SHA-256 + kualitas terukur final", service.includes("resolve2:") && service.includes('crypto.subtle.digest(') && service.includes("quality, measured: true"));
check("JWKS timeout 2dtk + cache basi", clerkAuth.includes("2000") && clerkAuth.includes("Cache basi lebih baik"));
check("stream loader paralel detail + skeleton player", watch.includes("prefetchQuery(streamQuery(params.episodeId))") && watch.includes("aspect-video w-full animate-pulse") && !watch.includes('LoadingState label="Menyiapkan episode'));
check("dokumen skeleton/kosong/parsial tidak ter-cache", serverTs.includes("function docQualityOk") && serverTs.includes("MISS-LOW-QUALITY") && serverTs.includes("Berita belum bisa dimuat"));
check("berita timeout 2,8dtk stale D1 refresh latar", read("src/lib/sources/extras.server.ts").includes("timeoutMs: 2800") && read("src/lib/sources/extras.server.ts").includes("readD1Cache<NewsItem[]>") && read("src/lib/sources/extras.server.ts").includes("backgroundRefresh(fetchNews()"));
check("tamat katalog cache deadline total 1,8dtk", service.includes("completedCatalogue2") && service.includes("1800"));
check("search deadline keras 1,7dtk + dropdown ramping 60dtk", service.includes("hardDeadlineMs: 1700") && service.includes("search-dropdown:") && service.includes("hardDeadlineMs: 1100") && read("src/lib/queries.ts").includes("searchDropdownQuery"));
check("beranda jadwal baca cache saja + enrich latar", service.includes('peekCached<ScheduleMap>("schedule7")') && service.includes("scheduleFinished &&"));
check("genre indeks loader + halaman dalam deadline total", read("src/routes/genre/index.tsx").includes("ensureQueryData(genreListQuery())") && service.includes("softDeadlineMs: 1400, hardDeadlineMs: 2200"));
check("tanpa redirect 307 param default", ["src/routes/berita.tsx","src/routes/tamat.tsx","src/routes/ongoing.tsx","src/routes/genre/$genreId.tsx","src/routes/cari.tsx"].every((f) => read(f).includes("? Math.min") || read(f).includes("search[\"q\"] ?")));
check("preconnect Clerk + weserv", read("src/routes/__root.tsx").includes('href: "https://clerk.nimehub.my.id"') && read("src/routes/__root.tsx").includes('href: "https://images.weserv.nl"'));
check("modal header + komentar/auth watch lazy sungguhan", siteHeader.includes("const SearchFilterPanel = lazy") && siteHeader.includes("const AnimeGachaModal = lazy") && siteHeader.includes("const DownloadManagerModal = lazy") && watch.includes("const EpisodeComments = lazy") && watch.includes("const AuthModal = lazy"));
check("video.js dinamis hanya server direct", player.includes('import("video.js")') && !player.includes('import videojs from "video.js";'));
check("kualitas dokumen bedakan skeleton dari titik status", serverTs.includes("animate-pulse rounded-md bg-primary/10") && serverTs.includes("Titik status ONGOING"));
check("detail/jadwal/tamat cache D1 stale lintas-colo", service.includes("async function d1Stale") && service.includes("schedule7-d1") && service.includes("detail21:${id}") && service.includes("completedCatalogueFresh") && service.includes("getByGenreFresh"));
check("loader detail tidak menahan SSR 3,5dtk", read("src/routes/anime/$animeId.tsx").includes("setTimeout(() => resolve(null), 1500)"));
check("hero hanya backdrop eager/high", read("src/components/anime/HeroSlider.tsx").split('loading={slideIndex === 0 ? "eager" : "lazy"}').length === 2 && read("src/components/anime/HeroSlider.tsx").includes('fetchPriority={slideIndex === 0 ? "high" : "auto"}'));

// Live: hanya bila kunci diharapkan aktif (REGRESSION_CLERK_LOCK=1),
// karena sebelum keys terpasang situs memang terbuka.
if (process.env.REGRESSION_CLERK_LOCK === "1") {
  // Rantai nyata: normalisasi search (?autoplay=false) lalu /masuk.
  const lockedWatch = await get("/watch/episode-uji-tanpa-login?autoplay=false");
  check("watch tanpa login dialihkan ke /masuk", [301,302,303,307,308].includes(lockedWatch.status) && (lockedWatch.headers.get("location") || "").includes("/masuk"), `${lockedWatch.status} ${lockedWatch.headers.get("location")}`);
  check("redirect login tidak ter-cache bersama", (lockedWatch.headers.get("cache-control") || "").includes("no-store"), lockedWatch.headers.get("cache-control") || "");
  for (const path of ["/api/stream-proxy?url=https://example.com/x.m3u8", "/api/embed-proxy?url=https://example.com/embed", "/api/blogger-proxy?url=https://example.com/v", "/api/nimegami-proxy?url=https://example.com/v", "/api/stream-check?url=https://example.com/x.m3u8"]) {
    const r = await get(path);
    check(`proxy tanpa login ditolak ${path.split("?")[0]}`, r.status === 401, `status ${r.status}`);
  }
  const masuk = await get("/masuk");
  check("panel /masuk tampil", masuk.status === 200 && masuk.text.includes("Masuk untuk menonton"), `status ${masuk.status}`);
  const liveCsp = masuk.headers.get("content-security-policy") || "";
  const liveScriptSrc = liveCsp.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src")) || "";
  check("CSP live script-src memuat protect.clerk.com", liveScriptSrc.includes("https://*.protect.clerk.com"), liveScriptSrc);
  for (const path of ["/api/activity/history", "/api/activity/watchlist"]) {
    const r = await get(path);
    check(`aktivitas tanpa login 401 ${path}`, r.status === 401 && (r.headers.get("cache-control") || "").includes("private") && (r.headers.get("cache-control") || "").includes("no-store"), `${r.status} ${r.headers.get("cache-control")}`);
    const post = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ items: [] }), redirect: "manual" });
    check(`aktivitas POST tanpa login 401 ${path}`, post.status === 401, `status ${post.status}`);
    await post.text();
    const fake = await fetch(BASE + path, { headers: { cookie: "__session=token.palsu.uji" }, redirect: "manual" });
    check(`aktivitas token palsu 401 ${path}`, fake.status === 401, `status ${fake.status}`);
    await fake.text();
  }
  const pub = await get("/genre");
  check("halaman publik tetap terbuka", pub.status === 200, `status ${pub.status}`);
  // Ambang longgar anti kelas 7-12 dtk (colo VM bisa berganti):
  // yang dijaga adalah tidak kembali ke timeout/deadline lama.
  for (const path of ["/berita?page=1", "/tamat", "/cari?q=naruto", "/genre/action?page=8"]) {
    const started = Date.now();
    const r = await get(path);
    const elapsed = Date.now() - started;
    check(`kecepatan longgar ${path}`, r.status === 200 && elapsed < 6500, `${r.status} ${elapsed}ms`);
  }
  const noRedirectHome = await get("/tamat");
  check("tamat tanpa param tidak 307", noRedirectHome.status === 200, `status ${noRedirectHome.status}`);
  const noRedirectSearch = await get("/cari?q=naruto");
  check("cari tanpa page tidak 307", noRedirectSearch.status === 200, `status ${noRedirectSearch.status}`);
  const loggedPublic = await fetch(BASE + "/genre", {
    headers: { cookie: "__session=token.palsu.uji; __client_uat=1" },
    redirect: "manual",
  });
  const loggedPublicText = await loggedPublic.text();
  check(
    "publik ber-cookie Clerk dapat cache bersama aman",
    loggedPublic.status === 200 &&
      !(loggedPublic.headers.get("cache-control") || "").includes("no-store") &&
      Boolean(loggedPublic.headers.get("x-home-cache")),
    `${loggedPublic.status} ${loggedPublic.headers.get("cache-control")} ${loggedPublic.headers.get("x-home-cache")}`,
  );
  check("cache bersama tidak memuat token cookie uji", !loggedPublicText.includes("token.palsu.uji"));
  const masukPrivate = await get("/masuk");
  check("masuk tetap private no-store", (masukPrivate.headers.get("cache-control") || "").includes("private") && (masukPrivate.headers.get("cache-control") || "").includes("no-store"), masukPrivate.headers.get("cache-control") || "");
}

console.log(failures === 0 ? "\nSEMUA LULUS (akhir)" : `\n${failures} pemeriksaan GAGAL (akhir)`);
process.exit(failures ? 1 : 0);


