import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import type Player from "video.js/dist/types/player";
import "video.js/dist/video-js.css";
import {
  Loader2,
  AlertTriangle,
  ExternalLink,
  Maximize,
  Minimize,
  ShieldCheck,
  ShieldAlert,
  VolumeX,
  Volume2,
  Play,
  Pause,
  RotateCcw,
  FastForward,
  Server,
  Zap,
  Radio,
  Activity,
  ArrowRight,
  X,
  CheckCircle2,
  Subtitles,
  Download,
  Copy,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { StreamDiagnosticOverlay, type DiagnosticData } from "./StreamDiagnosticOverlay";
import { SubtitleModal } from "./SubtitleModal";

// Label control bar Bahasa Indonesia, disamaratakan dengan player
// embed: Putar/Jeda, Bisu, Layar Penuh (bukan label Inggris bawaan).
function registerVideoJsLanguage(videojs: unknown) {
  try {
    (videojs as { addLanguage?: (code: string, data: Record<string, string>) => void })
      .addLanguage?.("id", {
      Play: "Putar",
      Pause: "Jeda",
      Mute: "Bisu",
      Unmute: "Bersuara",
      Fullscreen: "Layar Penuh",
      "Exit Fullscreen": "Keluar Layar Penuh",
      "Picture-in-Picture": "Gambar dalam Gambar",
      "Playback Rate": "Kecepatan Putar",
      "Current Time": "Waktu Kini",
      Duration: "Durasi",
      "Remaining Time": "Sisa Waktu",
      "Progress Bar": "Posisi Video",
      "Volume Level": "Volume",
      "Seek to live, currently behind live": "Ke Siaran Langsung",
        LIVE: "LANGSUNG",
      });
  } catch { /* bahasa bawaan tetap jalan */ }
}

export interface NextEpisodeMeta {
  id: string;
  number: number;
  title: string;
}

export interface StreamServerOption {
  title: string;
  serverId: string;
  href?: string;
  weight?: number;
}

export interface FailedServerLog {
  id: string;
  title: string;
  reason?: string;
  timestamp: number;
}

/**
 * Screen Wake Lock: layar HP tidak mati selama berada di player.
 * Diminta seketika saat komponen player mount (halaman watch tampil),
 * sebelum Play ditekan dan tanpa timer/delay, lalu ditahan selama
 * masih di player termasuk pause sebentar. Dilepas hanya saat keluar
 * halaman watch (unmount, termasuk sleep timer menggantikan player)
 * atau tab disembunyikan; diminta lagi saat tab terlihat kembali.
 * Bila browser menolak sebelum ada interaksi, dicoba lagi pada
 * interaksi pertama apa pun (tap/klik/keydown) — tanpa polling.
 * Browser tanpa dukungan (termasuk sebagian WebView) diam saja:
 * playback tidak terganggu, tanpa error ke user.
 */
function useScreenWakeLock() {
  const sentinelRef = useRef<{ release: () => Promise<void> } | null>(null);
  const requestingRef = useRef(false);
  const mountedRef = useRef(true);
  const quickReleasesRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const fallbackVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    // Fallback sah bila Wake Lock API tidak ada/ditolak (sebagian
    // WebView/browser HP): video senyap 2x2 lokal (data URI, tanpa
    // suara, tanpa request jaringan) yang berputar selama di player
    // membuat Android menahan layar menyala seperti video biasa.
    const startFallback = () => {
      if (!mountedRef.current || document.visibilityState !== "visible") return;
      let v = fallbackVideoRef.current;
      if (!v) {
        v = document.createElement("video");
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.setAttribute("aria-hidden", "true");
        v.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;bottom:0;left:0";
        const srcWebm = document.createElement("source");
        srcWebm.src = "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHoEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggHS7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiECPQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYi6Mn9v8AwHhJyBACK1nIN1bmSIgQCGhVZfVlA5g4EBI+ODhDuaygDgkLCBArqBApqBAlWwhFW5gQESVMNnQIBzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYyLjEyLjEwMnNz2mPAi2PFiLoyf2/wDAeEZ8ilRaOHRU5DT0RFUkSHmExhdmM2Mi4yOC4xMDIgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDEuMDAwMDAwMDAwAB9DtnWi54EAo52BAACAgkmDQgAAEAAWADgkHBnAAAAgIAARv6dgABxTu2uRu4+zgQC3iveBAfGCAavwgQM=";
        srcWebm.type = "video/webm";
        const srcMp4 = document.createElement("source");
        srcMp4.src = "data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMXbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAkF0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAIAAAACAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAG5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABZG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAASRzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAIAAgBIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs2V+IiMBEAAADAAQAAAMACDxIllgBAAZo6+PLIsD9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAFigAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAEAAEAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAAsUAAAABAAAAFHN0Y28AAAAAAAAAAQAAA0cAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYyLjEyLjEwMgAAAAhmcmVlAAACzW1kYXQAAAKtBgX//6ncRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAABBliIQAFf/+98nvwKbr29+B";
        srcMp4.type = "video/mp4";
        v.append(srcWebm, srcMp4);
        document.body.appendChild(v);
        fallbackVideoRef.current = v;
      }
      if (v.paused) void v.play().catch(() => {});
    };
    const stopFallback = () => {
      const v = fallbackVideoRef.current;
      if (v) { try { v.pause(); } catch { /* abaikan */ } }
    };
    const acquire = async () => {
      if (!mountedRef.current || sentinelRef.current || requestingRef.current) return;
      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      const wakeLock = (navigator as { wakeLock?: { request: (type: "screen") => Promise<unknown> } })
        .wakeLock;
      if (!wakeLock || typeof wakeLock.request !== "function") { startFallback(); return; }
      requestingRef.current = true;
      try {
        const sentinel = (await wakeLock.request("screen")) as {
          release: () => Promise<void>;
          addEventListener?: (type: string, cb: () => void) => void;
        };
        requestingRef.current = false;
        if (!mountedRef.current || document.visibilityState !== "visible") {
          try { await sentinel.release(); } catch { /* sudah lepas */ }
          return;
        }
        sentinelRef.current = sentinel;
        stopFallback();
        const acquiredAt = Date.now();
        sentinel.addEventListener?.("release", () => {
          if (sentinelRef.current === sentinel) sentinelRef.current = null;
          if (!mountedRef.current || document.visibilityState !== "visible") return;
          // Dilepas sistem padahal masih di player + tab terlihat:
          // minta lagi segera. Bila sistem melepas beruntun sangat
          // cepat (mis. hemat baterai), jeda singkat 300ms sebagai
          // pengaman anti-loop — tidak terasa sebagai delay layar.
          if (Date.now() - acquiredAt > 1000) {
            quickReleasesRef.current = 0;
            void acquire();
          } else if (quickReleasesRef.current < 3) {
            quickReleasesRef.current += 1;
            retryTimerRef.current = window.setTimeout(() => void acquire(), 300);
          }
          // Sesudah itu tunggu interaksi/visibility berikutnya.
        });
      } catch {
        // Tidak didukung/ditolak (mis. belum interaksi, hemat
        // baterai, WebView): fallback video senyap jalan, interaksi
        // pertama di bawah mencoba Wake Lock lagi secepat mungkin.
        requestingRef.current = false;
        startFallback();
      }
    };
    const release = () => {
      stopFallback();
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel) {
        try { void sentinel.release().catch(() => {}); } catch { /* sudah lepas */ }
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        quickReleasesRef.current = 0;
        void acquire();
      } else release();
    };
    const onFirstInteraction = () => {
      quickReleasesRef.current = 0;
      void acquire();
    };
    // Langsung saat player tampil, sebelum Play, tanpa delay.
    void acquire();
    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("fullscreenchange", onFirstInteraction);
    window.addEventListener("pageshow", onFirstInteraction);
    window.addEventListener("focus", onFirstInteraction);
    window.addEventListener("pointerdown", onFirstInteraction, { passive: true });
    window.addEventListener("pointerup", onFirstInteraction, { passive: true });
    window.addEventListener("touchstart", onFirstInteraction, { passive: true });
    window.addEventListener("touchend", onFirstInteraction, { passive: true });
    window.addEventListener("click", onFirstInteraction, { passive: true });
    window.addEventListener("keydown", onFirstInteraction);
    return () => {
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("fullscreenchange", onFirstInteraction);
      window.removeEventListener("pageshow", onFirstInteraction);
      window.removeEventListener("focus", onFirstInteraction);
      window.removeEventListener("pointerdown", onFirstInteraction);
      window.removeEventListener("pointerup", onFirstInteraction);
      window.removeEventListener("touchstart", onFirstInteraction);
      window.removeEventListener("touchend", onFirstInteraction);
      window.removeEventListener("click", onFirstInteraction);
      window.removeEventListener("keydown", onFirstInteraction);
      release();
      fallbackVideoRef.current?.remove();
      fallbackVideoRef.current = null;
    };
  }, []);
}

function isDirectSource(url: string): boolean {
  if (!url) return false;
  if (url.startsWith("/api/nimegami-proxy")) return true;
  if (url.startsWith("/api/stream-proxy")) return true;
  // BerkasDrive / Nimegami video streams route directly through the CORS bypass proxy
  if (
    url.includes("berkasdrive.com") ||
    url.includes("nimegami") ||
    url.includes("/hal/streaming/") ||
    url.includes("animekita.org")
  ) {
    return true;
  }
  if (/pixeldrain\.com\/api\/file\//i.test(url)) return true;
  try {
    const parsed = new URL(
      url,
      typeof window !== "undefined" ? window.location.href : "https://localhost",
    );
    return /\.(m3u8|mp4|webm|mkv|mov)(\?|$)/i.test(parsed.pathname);
  } catch {
    return /\.(m3u8|mp4|webm|mkv|mov)(\?|$)/i.test(url);
  }
}

function isMegaSource(url: string): boolean {
  if (!url) return false;
  return /mega\.(nz|io)\/(embed|file)\//i.test(url);
}

function isExternalStorageHost(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes("1024terabox.com") ||
    lower.includes("terabox.com") ||
    lower.includes("usersdrive.com") ||
    lower.includes("drive.google.com") ||
    lower.includes("acefile.co") ||
    lower.includes("hxfile.co")
  );
}

function getProxiedStreamUrl(originalUrl: string): string {
  if (!originalUrl) return originalUrl;
  if (
    originalUrl.startsWith("/api/nimegami-proxy") ||
    originalUrl.startsWith("/api/stream-proxy")
  ) {
    return originalUrl;
  }
  if (
    originalUrl.includes("berkasdrive.com") ||
    originalUrl.includes("nimegami") ||
    originalUrl.includes("/hal/streaming/")
  ) {
    return `/api/nimegami-proxy?url=${encodeURIComponent(originalUrl)}`;
  }
  if (originalUrl.includes("animekita.org") || originalUrl.includes("nontonanime")) {
    return `/api/stream-proxy?url=${encodeURIComponent(originalUrl)}&ref=https%3A%2F%2Fnontonanime.id%2F&pv=2`;
  }
  return `/api/stream-proxy?url=${encodeURIComponent(originalUrl)}&pv=2`;
}

/**
 * Host embed dengan whitelist domain (mis. vkspeed): halaman embed
 * membalas "Video embed restricted for this domain" bila Referer-nya
 * domain kita, tetapi melayani player penuh bila tanpa Referer —
 * persis seperti membuka URL-nya di tab baru (rel=noreferrer).
 * Iframe untuk host seperti ini wajib no-referrer agar tidak hitam.
 */
/**
 * Embed player situs sumber (NontonAnime/Yoredaze stream, blogspot
 * yoredesu) untuk berkas penolak datacenter: iframe dimuat langsung
 * oleh browser user tanpa Referer domain kita, persis membuka embed
 * itu di tab baru, dan request berkas di dalamnya membawa Referer
 * halaman embed sumber. JANGAN dirutekan ke embed-proxy seperti
 * vkspeed — halaman proxy berorigin kita membuat Referer berkasnya
 * domain kita dan host berkas menolaknya lagi (Aishiteru Ep 6).
 */
function isSourceEmbedHost(url: string): boolean {
  try {
    const parsed = new URL(url, "https://localhost");
    const host = parsed.hostname.toLowerCase();
    return (
      ((host === "nontonanime.id" || host === "yoredaze.com") &&
        parsed.pathname.startsWith("/stream/")) ||
      host === "yoredesu.blogspot.com"
    );
  } catch {
    return false;
  }
}

/**
 * Embed kotakanimeid (mirror Samehadaku, mis.
 * s2.kotakanimeid.link/video-embed): hidup dari browser user
 * (bukti screenshot tab baru Aishiteru Ep 6 memutar 720p) tetapi
 * menolak IP datacenter Worker/VM, sehingga embed-proxy kita
 * membalas "Server gagal". Iframe wajib dimuat langsung oleh
 * browser user di dalam player, persis tab baru, tanpa Referer
 * domain kita. Sandbox tetap tanpa allow-popups/
 * allow-top-navigation agar iklan embed tidak bisa redirect.
 */
function isKotakanimeidEmbedHost(url: string): boolean {
  try {
    const host = new URL(url, "https://localhost").hostname.toLowerCase();
    return host === "kotakanimeid.link" || host.endsWith(".kotakanimeid.link");
  } catch {
    return url.toLowerCase().includes("kotakanimeid.link");
  }
}

function isRefererRestrictedEmbedHost(url: string): boolean {
  try {
    const host = new URL(url, "https://localhost").hostname.toLowerCase();
    return host === "vkspeed.com" || host.endsWith(".vkspeed.com");
  } catch {
    return url.toLowerCase().includes("vkspeed.com");
  }
}

/**
 * Sandbox anti-popup/redirect untuk iframe embed pihak ketiga.
 *
 * Tanpa sandbox, host embed (terbukti: MegaPlay memuat skrip iklan
 * nekostream.site -> llvpn tag popunder, TryEmbed ADS_ENABLED=true)
 * bebas window.open tab iklan dan menavigasi halaman atas saat user
 * menekan Play / mengklik area player. Token di bawah sengaja TIDAK
 * memuat allow-popups / allow-top-navigation / allow-modals /
 * allow-downloads, jadi popup dan redirect top-level diblokir browser.
 *
 * Detektor sandbox MegaPlay/TryEmbed terpicu oleh sandbox APA PUN:
 * penugasan document.domain dilarang untuk iframe tersandbox dan
 * error-nya mengandung kata "sandboxed" (terbukti di Chromium lokal
 * dengan detektor asli MegaPlay; allow-same-origin/allow-pointer-lock
 * tidak menolong). Karena itu host tersebut tidak di-iframe langsung,
 * melainkan disajikan lewat embed-proxy kita yang membuang skrip
 * detektor+iklan dan mengunci window.open — iframe hasil proxy tetap
 * disandbox tanpa allow-popups/allow-top-navigation dan tanpa
 * allow-same-origin, jadi skrip embed tidak bisa menyentuh DOM parent
 * maupun membuka tab iklan. Kombinasi itu terbukti memutar in-page
 * tanpa popup (MegaPlay My Happy Marriage Special Ep 1).
 */
function embedSandboxTokens(iframeSrc: string): string {
  const base = "allow-scripts allow-presentation allow-pointer-lock allow-orientation-lock";
  try {
    const parsed = new URL(iframeSrc, "https://localhost");
    // Semua jalur /api/ adalah HTML hasil proxy kita: origin opaque.
    if (parsed.pathname.startsWith("/api/")) return base;
  } catch {
    // URL tidak terbaca: pakai token aman untuk embed cross-origin
  }
  return `${base} allow-same-origin`;
}

/**
 * Fullscreen di HP langsung landscape: kunci orientasi setelah
 * fullscreen aktif, lepas saat keluar. Hanya perangkat sentuh
 * (pointer: coarse) — desktop tidak perlu dan iOS Safari tidak
 * mendukung orientation.lock, jadi penolakan ditelan diam-diam
 * agar tidak mengganggu pemutaran.
 */
function lockLandscapeOrientation(): void {
  try {
    if (!window.matchMedia?.("(pointer: coarse)").matches) return;
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    void orientation?.lock?.("landscape")?.catch(() => {});
  } catch {
    // Browser menolak/tidak mendukung: abaikan.
  }
}

function unlockOrientation(): void {
  try {
    screen.orientation?.unlock?.();
  } catch {
    // abaikan
  }
}

function formatIframeAutoplayUrl(url: string, shouldAutoplay: boolean, preferredHeight = 0): string {
  if (!url) return url;
  if (url.startsWith("/api/stream-proxy")) return url;
  if (url.startsWith("/api/nimegami-proxy"))
    return (
      url +
      (url.includes("?") ? "&" : "?") +
      "nhkb=2" +
      (preferredHeight ? `&preferredHeight=${preferredHeight}` : "")
    );
  // Blogger video.g: lewat blogger-proxy kita (ekstraksi format
  // googlevideo di Worker + clean shell) agar posisi asli
  // dilaporkan dan resume bekerja. Iframe langsung Google player
  // tidak pernah melaporkan posisi (menit terakhir hilang).
  // Bila proxy gagal, cadangan iframe langsung sekali sebelum
  // failover (tryDirectEmbedFallback).
  if (/blogger\.com\/video\.g/i.test(url)) {
    return `/api/blogger-proxy?url=${encodeURIComponent(url)}&nhkb=2${preferredHeight ? `&preferredHeight=${preferredHeight}` : ""}`;
  }
  // Kotakanimeid: iframe langsung browser user, JANGAN embed-proxy
  // (IP datacenter Worker ditolak host ini). URL tidak diubah
  // (tanpa parameter autoplay karangan) persis membuka tab baru.
  if (isKotakanimeidEmbedHost(url)) return url;
  // Abyss + Morencius (Animasu): iframe langsung browser user,
  // sejajar kotakanimeid. Embed-proxy menghapus inisialisasi
  // player Abyss (cabang else frame-busting) dan token Morencius
  // terikat ASN/IP browser yang memintanya, jadi halaman hasil
  // proxy Worker tidak akan pernah memutar keduanya. URL tidak
  // diubah persis membuka tab baru; sandbox anti-redirect tetap.
  if (/abyssplayer|morencius/i.test(url)) return url;
  // Xtwap mirror Samehadaku: satu-satunya bukti "403 dari server"
  // (IP datacenter), kelas yang sama dengan kotakanimeid yang
  // hidup dari browser user. Iframe langsung di dalam player
  // dengan sandbox anti-redirect, bukan embed-proxy.
  if (/xtwap\.top/i.test(url)) return url;
  // Embed sumber NontonAnime: iframe langsung browser user agar
  // berkas token/Referer-nya dilayani host (pola yourdesu);
  // embed-proxy berorigin kita membuat host menolak lagi.
  if (isSourceEmbedHost(url)) return url;
  // vkspeed jangan di-iframe langsung: JWPlayer-nya memasang overlay
  // iklan yang mem-pause video pada play pertama sehingga tidak pernah
  // jalan di dalam halaman. Lewatkan embed-proxy, yang mengekstrak MP4
  // aslinya dan memutarnya native lewat stream-proxy tanpa iklan.
  if (isRefererRestrictedEmbedHost(url)) {
    return `/api/embed-proxy?url=${encodeURIComponent(url)}&nhkb=2${preferredHeight ? `&preferredHeight=${preferredHeight}` : ""}`;
  }
  // MegaPlay/TryEmbed jangan di-iframe langsung dengan sandbox:
  // detektor sandbox mereka memblokir player ("Opss! Sandboxed our
  // player is not allowed"), dan tanpa sandbox skrip iklannya bebas
  // popunder. Lewatkan embed-proxy, yang membuang detektor+iklan,
  // mengunci window.open, dan me-rewrite XHR stream lewat proxy kita.
  // bypass_host=1 mencegah player MegaPlay me-redirect dirinya ke
  // megaplay.buzz karena hostname halaman proxy bukan megaplay.buzz.
  if (/megaplay\.buzz|tryembed\.us\.cc|vidnest\.fun/i.test(url)) {
    let target = url;
    if (shouldAutoplay) {
      try {
        const parsed = new URL(url);
        if (!parsed.searchParams.has("autoplay")) parsed.searchParams.set("autoplay", "1");
        target = parsed.toString();
      } catch {
        // biarkan URL apa adanya
      }
    }
    return `/api/embed-proxy?bypass_host=1&url=${encodeURIComponent(target)}&nhkb=2${preferredHeight ? `&preferredHeight=${preferredHeight}` : ""}`;
  }
  // Route Nimegami / BerkasDrive embed iframes through nimegami-proxy embed mode so they never get refused connection
  if (
    url.includes("berkasdrive.com") ||
    url.includes("nimegami.id") ||
    url.includes("/hal/streaming/")
  ) {
    return `/api/nimegami-proxy?url=${encodeURIComponent(url)}&format=embed&nhkb=2${preferredHeight ? `&preferredHeight=${preferredHeight}` : ""}`;
  }
  // Semua embed eksternal lain (halahgan,
  // vidhide, pixeldrain, send, desudrive, dll.) juga lewat
  // embed-proxy: iframe mentah halaman error 404 termuat cepat
  // sehingga watchdog muat tidak pernah terpicu dan user menatap
  // spinner/halaman error tanpa failover (pola Hell Mode/Frieren
  // S2 Ep 1). Lewat proxy, upstream error/tanpa player dilaporkan
  // stream-error seketika, skrip iklan dibuang, dan helper
  // tombol tengah/double-tap/pintasan ikut terpasang. MEGA dan
  // storage eksternal tetap iframe langsung (halaman mereka tidak
  // bisa diproxy dan ditangani panel khusus).
  if (
    /^https?:\/\//i.test(url) &&
    !isMegaSource(url) &&
    !isExternalStorageHost(url)
  ) {
    let target = url;
    if (shouldAutoplay) {
      try {
        const parsed = new URL(url);
        if (!parsed.searchParams.has("autoplay") && !parsed.searchParams.has("autoPlay")) {
          parsed.searchParams.set("autoplay", "1");
          parsed.searchParams.set("autoPlay", "1");
        }
        target = parsed.toString();
      } catch {
        // biarkan URL apa adanya
      }
    }
    return `/api/embed-proxy?url=${encodeURIComponent(target)}&nhkb=2${preferredHeight ? `&preferredHeight=${preferredHeight}` : ""}`;
  }
  return url;
}

/**
 * Target event sedang mengetik: pintasan player tidak boleh mengganggu.
 * Slider range (seek/volume shell), checkbox/radio, dan tombol BUKAN
 * mengetik — sebelumnya fokus di slider membuat panah mati total dan
 * spasi mati bila fokus tertinggal di tombol/tautan sesudah klik
 * Play/server/episode, persis keluhan "shortcut laptop tidak bisa".
 */
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  if (el.closest("textarea, select, [contenteditable], [role='textbox']")) return true;
  const input = el.closest("input") as HTMLInputElement | null;
  if (!input) return false;
  return !["range", "checkbox", "radio", "button", "submit", "reset", "image"].includes(
    (input.type || "text").toLowerCase(),
  );
}

/** Modal yang benar-benar tampil (bukan sisa dialog tersembunyi di DOM). */
function isModalOpen(): boolean {
  const dialogs = document.querySelectorAll(
    '[role="dialog"], [data-state="open"][role="alertdialog"]',
  );
  for (const d of dialogs) {
    const el = d as HTMLElement;
    if (el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden") {
      return true;
    }
  }
  return false;
}

type ShortcutCommand =
  | { action: "toggle" | "mute" | "fullscreen" }
  | { action: "seek" | "volume"; delta: number }
  | { action: "percent"; percent: number };

/** Petakan tombol laptop ke perintah player; null bila bukan pintasan. */
function shortcutCommand(ev: KeyboardEvent): ShortcutCommand | null {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return null;
  const key = ev.key;
  const lower = key.toLowerCase();
  // Angka dari ev.code agar tetap jalan dengan Shift/CapsLock/layout lain.
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(ev.code || "");
  if (key === " " || key === "Spacebar" || ev.code === "Space" || lower === "k") {
    return ev.repeat ? null : { action: "toggle" };
  }
  if (key === "ArrowRight" || lower === "l") return { action: "seek", delta: 10 };
  if (key === "ArrowLeft" || lower === "j") return { action: "seek", delta: -10 };
  if (key === "ArrowUp") return { action: "volume", delta: 0.1 };
  if (key === "ArrowDown") return { action: "volume", delta: -0.1 };
  if (lower === "m") return ev.repeat ? null : { action: "mute" };
  if (lower === "f") return ev.repeat ? null : { action: "fullscreen" };
  if (digit) return { action: "percent", percent: Number(digit[1]) / 10 };
  if (/^[0-9]$/.test(key)) return { action: "percent", percent: Number(key) / 10 };
  return null;
}

/**
 * Native HTML5 / Video.js Player with HTTP Range Request support & Live Metrics Reporting.
 */
function NativePlayer({
  src,
  onEnded,
  autoPlay = false,
  nextEpisode,
  onPlayNext,
  serverTitle,
  servers = [],
  activeServerId,
  onSelectServer,
  onMetricsUpdate,
  onErrorDetected,
  useProxy,
  onToggleProxy,
  customSubtitleUrl,
  subtitleFontSize = "base",
  subtitleOffset = 0,
  initialTime = 0,
  preferredHeight = 0,
}: {
  src: string;
  onEnded?: () => void;
  autoPlay?: boolean;
  nextEpisode?: NextEpisodeMeta | null;
  onPlayNext?: () => void;
  serverTitle?: string;
  servers?: StreamServerOption[];
  activeServerId?: string | null;
  onSelectServer?: (serverId: string) => void;
  onMetricsUpdate?: (metrics: {
    currentTime: number;
    duration: number;
    bufferedAhead: number;
    videoWidth: number;
    videoHeight: number;
    playerState: "playing" | "paused" | "buffering" | "error" | "idle";
  }) => void;
  onErrorDetected?: (errorMsg: string) => void;
  useProxy: boolean;
  onToggleProxy: () => void;
  customSubtitleUrl?: string | null;
  subtitleFontSize?: "sm" | "base" | "lg";
  subtitleOffset?: number;
  initialTime?: number;
  preferredHeight?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<Player | null>(null);
  const endedFiredRef = useRef(false);
  const stallTimeoutRef = useRef<ReturnType<typeof setTimeout>>(null);

  const [isMutedAutoplay, setIsMutedAutoplay] = useState(false);
  // Tombol pause/play besar di tengah (HP susah pause): tap tunggal di
  // layar menampilkan tombol ini + control bar, pencet tombol tengah
  // untuk pause, pencet lagi untuk play. Saat memutar overlay hilang
  // otomatis; saat pause (sesudah pernah memutar) semua UI memudar
  // sesudah 2,5 dtk agar frame bersih, tap/gerak mouse menampilkan
  // lagi. Sebelum Play pertama tombol tetap tampil.
  const [centerVisible, setCenterVisible] = useState(true);
  const [centerPaused, setCenterPaused] = useState(true);
  const [portalEl, setPortalEl] = useState<HTMLElement | null>(null);
  const centerVisibleRef = useRef(true);
  const centerTimerRef = useRef<ReturnType<typeof setTimeout>>(null);
  const showCenter = useCallback((paused: boolean, autoHideMs?: number) => {
    setCenterPaused(paused);
    setCenterVisible(true);
    centerVisibleRef.current = true;
    if (centerTimerRef.current) clearTimeout(centerTimerRef.current);
    if (autoHideMs) {
      centerTimerRef.current = setTimeout(() => {
        const p = playerRef.current;
        if (p && p.ended()) return;
        setCenterVisible(false);
        centerVisibleRef.current = false;
        // userActive(false) menyembunyikan control bar + pill +
        // gradasi juga saat pause (CSS vjs-user-inactive kita),
        // bukan hanya saat memutar seperti bawaan Video.js.
        if (p) p.userActive(false);
      }, autoHideMs);
    }
  }, []);
  const hideCenter = useCallback(() => {
    if (centerTimerRef.current) clearTimeout(centerTimerRef.current);
    setCenterVisible(false);
    centerVisibleRef.current = false;
  }, []);
  const [autoplayFailed, setAutoplayFailed] = useState(false);
  const [playbackError, setPlaybackError] = useState<{ code?: number; message: string } | null>(
    null,
  );
  const playbackErrorRef = useRef(playbackError);
  playbackErrorRef.current = playbackError;

  // Callback dari parent (onErrorDetected, onToggleProxy, onEnded) adalah
  // fungsi inline baru pada setiap render VideoPlayer, dan VideoPlayer
  // render ulang setiap laporan metrics (timeupdate/playing). Kalau callback
  // itu masuk dependency effect pembuat player, player di-dispose dan dibuat
  // ulang terus-menerus: user menekan Play, event playing -> metrics ->
  // re-render -> player baru autoplay=false di posisi 00:00, tombol Play
  // kembali, layar hitam, status diagnostik tetap "Playing" dari player lama.
  // Karena itu callback disimpan di ref dan effect hanya bergantung pada
  // URL sumber + autoPlay.
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const onMetricsUpdateRef = useRef(onMetricsUpdate);
  onMetricsUpdateRef.current = onMetricsUpdate;
  const onErrorDetectedRef = useRef(onErrorDetected);
  onErrorDetectedRef.current = onErrorDetected;
  const onToggleProxyRef = useRef(onToggleProxy);
  onToggleProxyRef.current = onToggleProxy;
  const useProxyRef = useRef(useProxy);
  useProxyRef.current = useProxy;
  const srcRef = useRef(src);
  srcRef.current = src;
  const preferredHeightRef = useRef(preferredHeight);
  preferredHeightRef.current = preferredHeight;
  const customSubtitleUrlRef = useRef(customSubtitleUrl);
  customSubtitleUrlRef.current = customSubtitleUrl;

  // Active playback source (switches between direct and backend streaming proxy)
  const activeSourceUrl = useMemo(() => {
    if (useProxy) {
      return getProxiedStreamUrl(src);
    }
    return src;
  }, [src, useProxy]);

  // Reset states when base src changes
  useEffect(() => {
    endedFiredRef.current = false;
    setIsMutedAutoplay(false);
    setAutoplayFailed(false);
    setPlaybackError(null);
    // Sumber baru: tombol tengah tampil sebagai tombol play awal
    // (big play bawaan Video.js dimatikan agar tidak bertumpuk).
    setCenterVisible(true);
    setCenterPaused(true);
    centerVisibleRef.current = true;
  }, [src]);

  useEffect(() => {
    if (!containerRef.current) return;
    // video.js (701 KB) hanya dimuat untuk server direct; episode
    // embed tidak membayar chunk ini di jalur awal watch.
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void import("video.js").then((mod) => {
      if (cancelled || !containerRef.current) return;
      const videojs = mod.default;
      registerVideoJsLanguage(videojs);
    const element = document.createElement("video-js");
    element.classList.add("h-full", "w-full");
    containerRef.current.appendChild(element);

    const isHls = activeSourceUrl.includes(".m3u8");
    // Berkas Matroska menyamar .mp4 ditandai fmt=matroska oleh server;
    // sajikan sebagai video/webm agar Chrome memutar H.264+AAC di dalamnya.
    const isMatroska =
      activeSourceUrl.includes("fmt=matroska") ||
      activeSourceUrl.includes(".webm") ||
      activeSourceUrl.includes(".mkv");
    const mimeType = isHls
      ? "application/x-mpegURL"
      : isMatroska
        ? "video/webm"
        : "video/mp4";

    const player = videojs(element, {
      controls: true,
      language: "id",
      // Samakan dengan fade bersih saat pause (2,5 dtk): control
      // bar dan tombol tengah memudar bersamaan, tidak selisih.
      inactivityTimeout: 2500,
      // Urutan control bar disamaratakan gaya embed: putar, volume,
      // waktu kini/total, progress, pill kualitas (disisipkan saat
      // ready), PiP, layar penuh. Tanpa tombol -10/+10.
      controlBar: {
        children: [
          "playToggle",
          "volumePanel",
          "currentTimeDisplay",
          "timeDivider",
          "durationDisplay",
          "progressControl",
          "pictureInPictureToggle",
          "fullscreenToggle",
        ],
      },
      // Fluid + aspectRatio: player mengisi lebar kontainer dengan rasio
      // 16:9 (padding-top 56.25%). Tanpa ini (fluid:false tanpa
      // width/height) Video.js menetapkan ukuran tetap sebesar resolusi
      // video (mis. 960x540) lewat style dinamisnya, menimpa h-full/w-full
      // sehingga video hanya mengisi kiri-atas kontainer di desktop.
      fluid: true,
      aspectRatio: "16:9",
      preload: "auto",
      playsinline: true,
      html5: {
        vhs: {
          // AKAR pill 360p: getter bandwidth VHS menimpa estimasi
          // kita dengan navigator.connection.downlink (maks ~10
          // Mbps) kecuali keduanya >=10 Mbps, jadi ambang memilih
          // varian 1080p (BANDWIDTH x variance 1,2 = 5,84-10,30
          // Mbps di sampel audit, sebagian >10,2) tidak pernah
          // terlampaui dan ABR menetap di 360p walau label server
          // 1080p terukur asli. Matikan Network Information API:
          // estimasi awal kita + throughput segmen nyata yang
          // menentukan, lantai kualitas di bawah yang mengunci.
          useNetworkInformationApi: false,
          bandwidth: (() => {
            const conn = (
              navigator as Navigator & {
                connection?: { downlink?: number; saveData?: boolean; effectiveType?: string };
              }
            ).connection;
            // Save-Data eksplisit perangkat menang atas permintaan
            // 1080p: mulai rendah dan lantai tidak dipasang.
            if (conn?.saveData) return 800_000;
            if (preferredHeightRef.current >= 1080) return 25_000_000;
            if (preferredHeightRef.current >= 720) return 12_000_000;
            const downlink = conn?.downlink;
            if (downlink && downlink > 0) {
              return Math.min(3_000_000, Math.max(600_000, downlink * 800_000));
            }
            return window.innerWidth > 820 ? 3_000_000 : 1_500_000;
          })(),
          limitRenditionByPlayerDimensions: false,
          useDevicePixelRatio: true,
        },
      },
      autoplay: autoPlay ? true : false,
      sources: [{ src: activeSourceUrl, type: mimeType }],
      // Tanpa tombol lompat -10/+10 dan tanpa big play bawaan
      // (permintaan user): tampilan lompat 10 detik dihapus di semua
      // player, dan tombol tengah kita adalah satu-satunya tombol
      // pause/play di tengah agar tidak bertumpuk. Lompat 10 detik
      // tetap bisa lewat double-tap kiri/kanan + pintasan keyboard.
      bigPlayButton: false,
      // Pintasan keyboard + double-tap/double-click ditangani handler
      // kita sendiri di bawah. Hotkeys bawaan Video.js hanya bekerja
      // bila player sedang fokus (klik dulu), dan doubleClick bawaannya
      // men-toggle fullscreen sehingga bentrok dengan double-tap seek
      // di HP — keduanya dimatikan agar tidak dobel/konflik.
      userActions: {
        // Klik/tap di area layar TIDAK boleh pause/play (permintaan
        // user): hanya tombol tengah (dan control bar/pintasan) yang
        // mempause/memutar. Klik di luar tombol hanya menampilkan/
        // menyembunyikan kontrol + tombol tengah (handler kita).
        click: false,
        hotkeys: false,
        doubleClick: false,
      },
    });

    // URL yang sudah berupa proxy lokal tidak berubah bila "proxy" diaktifkan,
    // jadi langkah fallback proxy dilewati dan kegagalan langsung dilaporkan
    // untuk auto-failover pindah server.
    const alreadyProxied = () =>
      srcRef.current.startsWith("/api/stream-proxy") ||
      srcRef.current.startsWith("/api/nimegami-proxy");
    let failureReported = false;
    let browserDirectTried = false;
    const reportFailure = (msg: string) => {
      if (failureReported || playbackErrorRef.current) return;
      // Berkas di balik stream-proxy bisa menolak IP datacenter Worker
      // (403 "token basi" yourdesu) padahal browser user memutarnya
      // seperti membuka tab baru: sebelum failover, coba berkas aslinya
      // langsung dari browser user di dalam player yang sama.
      if (!browserDirectTried && srcRef.current.startsWith("/api/stream-proxy")) {
        try {
          const raw = new URL(srcRef.current, window.location.href).searchParams.get("url");
          if (raw && /^https?:\/\//i.test(raw) && /\.(mp4|webm|mkv|mov)(\?|$)/i.test(new URL(raw).pathname)) {
            browserDirectTried = true;
            const techEl = containerRef.current?.querySelector("video");
            techEl?.setAttribute("referrerpolicy", "no-referrer");
            player.src({ src: raw, type: /\.(webm|mkv)(\?|$)/i.test(raw) ? "video/webm" : "video/mp4" });
            resetProgressBaseline();
            if (playIntent) void player.play()?.catch(() => {});
            return;
          }
        } catch { /* lanjut failover biasa */ }
      }
      if (
        !useProxyRef.current &&
        !alreadyProxied() &&
        !/yourdesu\.my\.id/i.test(srcRef.current)
      ) {
        console.info("Direct playback failed. Switching seamlessly to Local Streaming Proxy...");
        onToggleProxyRef.current();
        return;
      }
      failureReported = true;
      setPlaybackError({ code: 2, message: msg });
      onMetricsUpdateRef.current?.({
        currentTime: player.currentTime() || 0,
        duration: player.duration() || 0,
        bufferedAhead: 0,
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: "error",
      });
      onErrorDetectedRef.current?.(msg);
    };

    // Watchdog progres: kegagalan bisa berbentuk manifest/segmen yang retry
    // diam-diam tanpa event error, ATAU buffer sudah masuk dan status
    // "playing" tetapi currentTime tidak pernah maju dari 00:00 (layar hitam
    // diam, tanpa error/failover). Watchdog lama berhenti pada canplay/
    // playing dan hanya gagal bila readyState < 3, jadi kasus kedua lolos.
    // Sekarang: selama user bermaksud memutar dan player tidak paused,
    // posisi harus maju; 15 detik tanpa kemajuan = server ini gagal.
    let playIntent = autoPlay;
    // Resume detik terakhir: selama lompatan resume belum diterapkan,
    // laporan posisi awal (00:00) tidak boleh menimpa posisi tersimpan.
    const resumeTarget = initialTime > 5 ? initialTime : 0;
    let resumeApplied = resumeTarget === 0;
    let hasPlayed = false;
    let lastTime = 0;
    let lastAdvanceAt = Date.now();
    const resetProgressBaseline = () => {
      lastTime = player.currentTime() || 0;
      lastAdvanceAt = Date.now();
    };
    player.on("play", () => {
      playIntent = true;
      // hasPlayed = frame pertama benar-benar tampil, BUKAN tombol
      // Play ditekan: event play terpicu seketika walau masih
      // buffering hitam 00:00, dan menandainya di sini membuat
      // stall timeout pendek membunuh stream sehat yang lambat
      // dingin (manifest+segmen pertama) lalu failover prematur.
      resetProgressBaseline();
      setCenterPaused(false);
      if (centerVisibleRef.current) showCenter(false, 1200);
    });
    player.on("pause", () => {
      // Pause oleh user (atau autoplay ditolak browser) bukan kegagalan.
      playIntent = false;
      if (stallTimeoutRef.current) clearTimeout(stallTimeoutRef.current);
      // Tombol tengah berubah jadi play; sesudah pernah memutar UI
      // memudar 2,5 dtk kemudian (frame bersih), sebelum Play
      // pertama (autoplay ditolak) tetap tampil.
      if (!player.ended()) {
        showCenter(true, hasPlayed ? 2500 : undefined);
        player.userActive(true);
      }
    });
    player.on("seeking", resetProgressBaseline);
    const watchdog = setInterval(() => {
      if (!playIntent || failureReported || player.paused() || player.ended()) return;
      const cur = player.currentTime() || 0;
      if (cur > lastTime + 0.25) {
        lastTime = cur;
        lastAdvanceAt = Date.now();
        return;
      }
      if (cur < lastTime - 1) {
        // Posisi mundur (seek tanpa event seeking): mulai hitung ulang.
        resetProgressBaseline();
        return;
      }
      // Sebelum frame pertama beri waktu muat dingin lebih panjang
      // (30 dtk); sesudah pernah memutar, 15 dtk tanpa kemajuan
      // adalah macet sungguhan.
      if (Date.now() - lastAdvanceAt > (hasPlayed ? 15000 : 30000)) {
        reportFailure(
          "Posisi video tidak maju pada server ini (stream macet di " +
            `${Math.floor(cur / 60)}:${String(Math.floor(cur % 60)).padStart(2, "0")}).`,
        );
      }
    }, 1000);

    const fireEnded = () => {
      hideCenter();
      if (endedFiredRef.current) return;
      endedFiredRef.current = true;
      // Simpan posisi akhir apa adanya; resume berikutnya yang
      // memutuskan mulai dari awal karena hampir tamat.
      onMetricsUpdateRef.current?.({
        currentTime: player.currentTime() || player.duration() || 0,
        duration: player.duration() || 0,
        bufferedAhead: 0,
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: "paused",
      });
      onEndedRef.current?.();
    };

    // 1. Video.js player-level 'ended' event
    player.on("ended", fireEnded);

    // Fullscreen (tombol maupun pintasan F) di HP langsung landscape,
    // keluar fullscreen orientasi kembali normal.
    player.on("fullscreenchange", () => {
      if (player.isFullscreen()) lockLandscapeOrientation();
      else unlockOrientation();
    });

    // 2. Underlying HTML5 video native 'ended' event
    let techVideo: HTMLVideoElement | null = null;
    // Lompat 10 detik: double-tap kiri/kanan layar (HP) dan
    // double-click kiri/kanan (laptop), seperti YouTube. Handler lama
    // terpasang bubble di player.el() dengan jendela 350ms dan reset
    // sesudah seek: tap kedua kalah oleh handler tap Video.js
    // (toggle play/kontrol) dan ketukan beruntun tidak menumpuk.
    // Sekarang capture + jendela 500ms + akumulasi: 3x tap kanan =
    // +20 detik, tanpa tampilan -10/+10. Tap tunggal tetap
    // play/pause/tampil kontrol seperti biasa; keadaan play sebelum
    // tap pertama dipulihkan sesudah seek.
    let lastTapAt = 0;
    let lastTapSide: "left" | "right" | null = null;
    let tapAccum = 0;
    let wasPlayingBeforeTap = false;
    let lastTouchEndAt = 0;
    const seekBy = (delta: number) => {
      const dur = player.duration() || 0;
      const cur = player.currentTime() || 0;
      const next = Math.min(
        dur > 0 ? Math.max(0, dur - 0.5) : cur + delta,
        Math.max(0, cur + delta),
      );
      player.currentTime(next);
      resetProgressBaseline();
      return next;
    };
    const handleDoubleTap = (
      clientX: number,
      clientY: number,
      target: EventTarget | null,
    ): boolean => {
      const el = target as HTMLElement | null;
      if (el?.closest?.(".vjs-control-bar, button, a")) return false;
      const rect = player.el().getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (x < 0 || x > rect.width || y < 0 || y > rect.height - 64) return false;
      const side: "left" | "right" = x < rect.width / 2 ? "left" : "right";
      const now = Date.now();
      if (lastTapSide === side && now - lastTapAt < 500) {
        tapAccum += side === "right" ? 10 : -10;
        seekBy(side === "right" ? 10 : -10);
        if (wasPlayingBeforeTap && player.paused()) {
          void player.play()?.catch(() => {});
        }
        lastTapAt = now;
        return true;
      }
      lastTapAt = now;
      lastTapSide = side;
      tapAccum = 0;
      wasPlayingBeforeTap = !player.paused();
      return false;
    };
    const onTouchEnd = (ev: TouchEvent) => {
      const touch = ev.changedTouches[0];
      if (!touch) return;
      const el = ev.target as HTMLElement | null;
      if (el?.closest?.(".vjs-control-bar, button, a")) return;
      const rect = player.el().getBoundingClientRect();
      const y = touch.clientY - rect.top;
      if (y < 0 || y > rect.height - 64) return;
      lastTouchEndAt = Date.now();
      // Tap tunggal tidak langsung pause (susah di HP): tampilkan tombol
      // pause/play besar di tengah + control bar. Tap kedua di sisi yang
      // sama tetap double-tap seek; keadaan play dipulihkan sesudahnya.
      ev.preventDefault();
      ev.stopPropagation();
      if (handleDoubleTap(touch.clientX, touch.clientY, ev.target)) {
        if (!player.paused()) showCenter(false, 900);
        else showCenter(true, hasPlayed ? 2500 : undefined);
        return;
      }
      if (centerVisibleRef.current && !player.ended() && (!player.paused() || hasPlayed)) {
        hideCenter();
        player.userActive(false);
      } else {
        showCenter(
          player.paused(),
          player.ended() ? undefined : player.paused() ? (hasPlayed ? 2500 : undefined) : 2500,
        );
        player.userActive(true);
      }
    };
    // Sentuhan di luar tombol/control bar jangan sampai ke handler tap
    // Video.js (bisa men-toggle keadaan): cukup hentikan propagasinya,
    // scroll halaman tetap jalan karena default tidak dicegah.
    const onTouchStart = (ev: TouchEvent) => {
      const el = ev.target as HTMLElement | null;
      if (el?.closest?.(".vjs-control-bar, button, a")) return;
      const touch = ev.touches[0];
      if (!touch) return;
      const rect = player.el().getBoundingClientRect();
      if (touch.clientY - rect.top > rect.height - 64) return;
      ev.stopPropagation();
    };
    // Klik di area layar (desktop maupun klik sintetis sesudah tap)
    // TIDAK mempause/memutar: hanya menampilkan/menyembunyikan tombol
    // tengah + control bar. Pause/play hanya dari tombol tengahnya.
    const onVideoClick = (ev: MouseEvent) => {
      const el = ev.target as HTMLElement | null;
      if (el?.closest?.(".vjs-control-bar, button, a")) return;
      const rect = player.el().getBoundingClientRect();
      if (ev.clientY - rect.top > rect.height - 64) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (Date.now() - lastTouchEndAt < 700) return; // klik sintetis tap
      if (centerVisibleRef.current && !player.ended() && (!player.paused() || hasPlayed)) {
        hideCenter();
        player.userActive(false);
      } else {
        showCenter(
          player.paused(),
          player.ended() ? undefined : player.paused() ? (hasPlayed ? 2500 : undefined) : 2500,
        );
        player.userActive(true);
      }
    };
    const onDoubleClick = (ev: MouseEvent) => {
      // Double-click laptop: paksa seek (bukan menunggu tap pertama).
      const el = ev.target as HTMLElement | null;
      if (el?.closest?.(".vjs-control-bar, button, a")) return;
      const rect = player.el().getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      if (y > rect.height - 64) return;
      ev.preventDefault();
      ev.stopPropagation();
      const side: "left" | "right" = x < rect.width / 2 ? "left" : "right";
      const now = Date.now();
      tapAccum =
        lastTapSide === side && now - lastTapAt < 900
          ? tapAccum + (side === "right" ? 10 : -10)
          : side === "right"
            ? 10
            : -10;
      lastTapSide = side;
      lastTapAt = now;
      seekBy(side === "right" ? 10 : -10);
      if (!player.paused()) showCenter(false, 900);
    };

    // Pintasan keyboard laptop: bekerja di seluruh halaman watch tanpa
    // harus klik/fokus player dulu (hotkeys bawaan Video.js hanya jalan
    // saat player fokus — itu sebabnya pintasan terasa tidak bisa
    // dipakai). Tidak mengganggu saat mengetik di pencarian/komentar.
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isTypingTarget(ev.target) || isModalOpen()) return;
      const command = shortcutCommand(ev);
      if (!command) return;
      // Spasi tetap putar/jeda walau fokus tertinggal di tombol/tautan
      // sesudah klik Play/server/episode (Enter tetap mengaktifkan
      // tombol untuk navigasi keyboard). Tanpa ini spasi terasa mati.
      ev.preventDefault();
      ev.stopPropagation();
      if (command.action === "toggle") {
        if (player.paused()) void player.play()?.catch(() => {});
        else player.pause();
      } else if (command.action === "seek") {
        seekBy(command.delta);
      } else if (command.action === "volume") {
        if (command.delta > 0) player.muted(false);
        player.volume(Math.min(1, Math.max(0, (player.volume() || 0) + command.delta)));
      } else if (command.action === "mute") {
        player.muted(!player.muted());
      } else if (command.action === "fullscreen") {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else player.requestFullscreen();
      } else if (command.action === "percent") {
        const dur = player.duration() || 0;
        if (dur > 0) {
          player.currentTime(dur * command.percent);
          resetProgressBaseline();
        }
      }
      // Pintasan selain putar/jeda saat pause bersih: tampilkan UI
      // sebentar lalu memudar lagi.
      if (command.action !== "toggle" && player.paused() && hasPlayed && !player.ended()) {
        showCenter(true, 2500);
        player.userActive(true);
      }
    };
    // Pasang seketika, jangan menunggu player.ready: pintasan harus
    // bekerja sejak halaman watch tampil, tanpa klik player dulu.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    player.ready(() => {
      (player.el() as HTMLElement).addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
      (player.el() as HTMLElement).addEventListener("touchend", onTouchEnd, { passive: false, capture: true });
      (player.el() as HTMLElement).addEventListener("dblclick", onDoubleClick, { capture: true });
      (player.el() as HTMLElement).addEventListener("click", onVideoClick, { capture: true });
      // Gerak mouse menampilkan lagi UI yang memudar saat pause,
      // lalu memudar lagi bila tetap pause. Saat memutar normal
      // Video.js sendiri yang menampilkan control bar; tombol
      // tengah tidak ikut muncul.
      let lastMouseShowAt = 0;
      (player.el() as HTMLElement).addEventListener("mousemove", () => {
        const now = Date.now();
        if (now - lastMouseShowAt < 200 || player.ended()) return;
        if (player.paused() && hasPlayed) {
          lastMouseShowAt = now;
          showCenter(true, 2500);
          player.userActive(true);
        }
      });
      // Tombol tengah dirender ke dalam elemen player agar tetap tampil
      // saat fullscreen (elemen fullscreen adalah player.el()).
      setPortalEl(player.el() as HTMLElement);
      // Pill kualitas gaya embed (mis. 720p) di control bar, dari
      // tinggi video asli; disembunyikan bila belum diketahui.
      try {
        const bar = (player.el() as HTMLElement).querySelector(".vjs-control-bar");
        if (bar && !bar.querySelector(".nh-quality-pill")) {
          const pill = document.createElement("span");
          pill.className = "nh-quality-pill";
          pill.style.display = "none";
          const fsBtn = bar.querySelector(".vjs-fullscreen-control");
          if (fsBtn) bar.insertBefore(pill, fsBtn); else bar.appendChild(pill);
          const updatePill = () => {
            const h = player.videoHeight() || 0;
            pill.textContent = h > 0 ? `${h}p` : "";
            pill.style.display = h > 0 ? "inline-flex" : "none";
          };
          player.on("loadedmetadata", updatePill);
          player.on("resize", updatePill);
          player.on("playing", updatePill);
          // ABR upswitch di tengah putar tidak selalu memicu
          // resize: pill mengikuti tinggi asli lewat timeupdate
          // ter-throttle 1 dtk.
          let lastPillAt = 0;
          player.on("timeupdate", () => {
            const now = Date.now();
            if (now - lastPillAt < 1000) return;
            lastPillAt = now;
            updatePill();
          });
          updatePill();
        }
      } catch { /* pill hanya tampilan */ }
      try {
        const tech = player.tech({ IWillNotUseThisInPlugins: true }) as
          { el?: () => Element } | undefined;
        const el = tech?.el?.();
        if (el instanceof HTMLVideoElement) {
          techVideo = el;
          // Berkas langsung lintas-origin dimuat seperti tab baru
          // (tanpa Referer domain kita) agar whitelist host tidak hitam.
          techVideo.setAttribute("referrerpolicy", "no-referrer");
          techVideo.addEventListener("ended", fireEnded);
        }
      } catch {
        const queryEl = containerRef.current?.querySelector("video");
        if (queryEl) {
          techVideo = queryEl;
          techVideo.addEventListener("ended", fireEnded);
        }
      }

      // iOS Safari: fullscreen video native tidak memicu
      // fullscreenchange dokumen; coba kunci juga dari event webkit
      // (di iOS akan ditolak diam-diam, tidak mengganggu).
      if (techVideo) {
        techVideo.addEventListener("webkitbeginfullscreen", lockLandscapeOrientation);
        techVideo.addEventListener("webkitendfullscreen", unlockOrientation);
      }

      if (customSubtitleUrlRef.current) {
        try {
          player.addRemoteTextTrack(
            {
              kind: "subtitles",
              label: "Indonesia (Kustom)",
              srclang: "id",
              src: customSubtitleUrlRef.current,
              default: true,
            },
            false,
          );
          const tracks = player.textTracks();
          for (let i = 0; i < tracks.length; i++) {
            if (tracks[i].label === "Indonesia (Kustom)") {
              tracks[i].mode = "showing";
            }
          }
        } catch (e) {
          console.warn("Gagal menambahkan track subtitle:", e);
        }
      }
    });

    // Helper to calculate buffered ahead seconds
    const getBufferedAhead = (p: Player): number => {
      try {
        const cur = p.currentTime() || 0;
        const buf = p.buffered();
        if (buf && buf.length > 0) {
          for (let i = 0; i < buf.length; i++) {
            if (buf.start(i) <= cur && cur <= buf.end(i)) {
              return Math.max(0, buf.end(i) - cur);
            }
          }
        }
      } catch {
        // no-op
      }
      return 0;
    };

    // Lantai kualitas sungguhan sesuai server terpilih.
    // Mekanisme VHS (rendition-mixin.js): enabled(false) TIDAK
    // memicu fastQualityChange, hanya enabled(true) yang
    // memanggilnya dengan playlist itu. Lantai lama hanya
    // men-disable representasi rendah sesudah buffer >=4 dtk lalu
    // terkunci (locked) tanpa pernah menaikkan varian aktif:
    // upswitch ABR tergerbang forward-buffer sehingga player
    // menetap 360p di bawah label 1080p. Sekarang:
    // - dipasang sejak representasi tersedia (loadedmetadata /
    //   progress / interval), tanpa menunggu playing+buffer;
    // - representasi di bawah lantai dimatikan, target di-toggle
    //   enabled(false)->enabled(true) = fastQualityChange ke
    //   varian target seketika;
    // - tidak pernah "locked": ditegakkan ulang berkala dan saat
    //   preferredHeight berubah (ganti kualitas URL sama), sampai
    //   tinggi video asli terbukti >= lantai;
    // - manifest tanpa RESOLUTION: lantai dari bandwidth
    //   (varian bitrate tertinggi untuk >=1080);
    // - turun hanya stall terbukti berulang, satu tingkat
    //   (1080->720), backoff 45 dtk lalu naik lagi; pelepasan
    //   ini jalan sebelum watchdog failover meninggalkan server;
    // - Save-Data: lantai tidak dipasang, pill jujur apa adanya.
    type VhsRep = {
      height?: number;
      bandwidth?: number;
      enabled: (value?: boolean) => boolean;
    };
    let qualityStepDownUntil = 0;
    let qualityStallCount = 0;
    let qualityLastStallAt = 0;
    let qualityFloorPreferred = preferredHeightRef.current;
    let qualityFloorAppliedFor = -1;
    const saveDataOn = () =>
      Boolean(
        (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
          ?.saveData,
      );
    const vhsRepresentations = (): VhsRep[] => {
      try {
        const tech = player.tech({ IWillNotUseThisInPlugins: true }) as
          | { vhs?: { representations?: () => VhsRep[] } }
          | undefined;
        return tech?.vhs?.representations?.() ?? [];
      } catch {
        return [];
      }
    };
    const enforceQualityFloor = (force = false) => {
      const preferred = preferredHeightRef.current;
      if (preferred !== qualityFloorPreferred) {
        // Ganti kualitas pada URL yang sama: lantai lama tidak
        // boleh membeku, tegakkan target baru dari awal.
        qualityFloorPreferred = preferred;
        qualityFloorAppliedFor = -1;
        qualityStepDownUntil = 0;
        qualityStallCount = 0;
        force = true;
      }
      if (preferred < 720 || saveDataOn()) return;
      if (player.ended()) return;
      const reps = vhsRepresentations();
      if (reps.length < 2) return;
      const steppedDown = Date.now() < qualityStepDownUntil;
      const floorWanted = steppedDown && preferred >= 1080 ? 720 : preferred;
      const withHeight = reps.filter((r) => (r.height ?? 0) > 0);
      let target: VhsRep | undefined;
      if (withHeight.length > 0) {
        const byHeightAsc = [...withHeight].sort(
          (a, b) => (a.height ?? 0) - (b.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0),
        );
        if (steppedDown) {
          // Satu tingkat di bawah preferred (1080 -> 720 bila ada,
          // kalau tidak ada varian tertinggi di bawahnya).
          const below = byHeightAsc.filter((r) => (r.height ?? 0) < preferred);
          target = below.length > 0 ? below[below.length - 1] : byHeightAsc[0];
        } else {
          target =
            byHeightAsc.filter((r) => (r.height ?? 0) === floorWanted).at(-1) ??
            byHeightAsc.find((r) => (r.height ?? 0) > floorWanted) ??
            byHeightAsc[byHeightAsc.length - 1];
        }
      } else {
        // Tanpa RESOLUTION: bitrate tertinggi = varian terbaik;
        // step-down memilih bitrate tertinggi berikutnya.
        const sorted = [...reps].sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
        target = steppedDown && sorted.length > 1 ? sorted[1] : sorted[0];
      }
      if (!target) return;
      const floorHeight = target.height ?? 0;
      const floorBandwidth = target.bandwidth ?? 0;
      let changed = false;
      for (const rep of reps) {
        const below =
          floorHeight > 0
            ? (rep.height ?? 0) > 0 &&
              ((rep.height ?? 0) < floorHeight ||
                (steppedDown && (rep.height ?? 0) > floorHeight))
            : (rep.bandwidth ?? 0) < floorBandwidth ||
              (steppedDown && (rep.bandwidth ?? 0) > floorBandwidth);
        if (below && rep.enabled()) {
          rep.enabled(false);
          changed = true;
        } else if (!below && rep !== target && !rep.enabled()) {
          rep.enabled(true);
          changed = true;
        }
      }
      const actualHeight = player.videoHeight() || 0;
      const proven =
        floorHeight > 0 ? actualHeight >= floorHeight : qualityFloorAppliedFor === floorWanted;
      if ((force || changed || !proven) && qualityFloorAppliedFor !== floorWanted) {
        // Paksa naik sekarang: toggle target memicu
        // fastQualityChange_(targetPlaylist) di VHS.
        try {
          target.enabled(false);
          target.enabled(true);
        } catch {
          // representasi belum siap; interval berikutnya mencoba lagi
        }
        qualityFloorAppliedFor = floorWanted;
      } else if (!proven && floorHeight > 0 && actualHeight > 0 && actualHeight < floorHeight) {
        // Varian aktif terbukti masih di bawah lantai (mis. ABR
        // turun lagi): paksa naik ulang, jangan terkunci diam.
        try {
          target.enabled(false);
          target.enabled(true);
        } catch {
          // abaikan
        }
      }
    };
    player.on("loadedmetadata", () => enforceQualityFloor(true));
    player.on("progress", () => enforceQualityFloor());
    player.on("playing", () => enforceQualityFloor());
    const qualityFloorTimer = setInterval(() => enforceQualityFloor(), 2000);
    player.on("waiting", () => {
      if (preferredHeightRef.current < 720 || saveDataOn()) return;
      if (!hasPlayed || getBufferedAhead(player) >= 4) return;
      // Turun hanya sesudah stall terbukti berulang (2x/30 dtk),
      // satu tingkat + backoff; sesudah itu lantai naik lagi
      // sendiri lewat interval. Watchdog failover (12 dtk macet)
      // tidak mendahului pelepasan ini untuk stall kualitas.
      const now = Date.now();
      qualityStallCount = now - qualityLastStallAt < 30_000 ? qualityStallCount + 1 : 1;
      qualityLastStallAt = now;
      if (qualityStallCount < 2) return;
      qualityStallCount = 0;
      qualityStepDownUntil = Date.now() + 45_000;
      qualityFloorAppliedFor = -1;
      enforceQualityFloor(true);
    });

    // 3. Timeupdate & Live metrics reporting (dibatasi 1x/detik agar
    // parent tidak render ulang 4x/detik; event play/pause/waiting tetap
    // melaporkan seketika)
    let lastMetricsAt = 0;
    player.on("timeupdate", () => {
      enforceQualityFloor();
      const dur = player.duration() || 0;
      const cur = player.currentTime() || 0;
      if (dur > 5 && cur >= dur - 0.35) {
        fireEnded();
      }
      if (!resumeApplied && cur < resumeTarget - 5) return;
      const now = Date.now();
      if (now - lastMetricsAt < 1000) return;
      lastMetricsAt = now;

      onMetricsUpdateRef.current?.({
        currentTime: cur,
        duration: dur,
        bufferedAhead: getBufferedAhead(player),
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: player.paused() ? "paused" : "playing",
      });
    });

    // Seek (termasuk geser seek bar / double-tap) langsung tersimpan,
    // tidak menunggu timeupdate berkala berikutnya.
    player.on("seeked", () => {
      if (player.paused() && hasPlayed && !player.ended()) {
        showCenter(true, 2500);
        player.userActive(true);
      }
      if (!resumeApplied && (player.currentTime() || 0) < resumeTarget - 5) return;
      onMetricsUpdateRef.current?.({
        currentTime: player.currentTime() || 0,
        duration: player.duration() || 0,
        bufferedAhead: getBufferedAhead(player),
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: player.paused() ? "paused" : "playing",
      });
    });

    // Buffering & Stall Monitoring
    player.on("waiting", () => {
      onMetricsUpdateRef.current?.({
        currentTime: player.currentTime() || 0,
        duration: player.duration() || 0,
        bufferedAhead: getBufferedAhead(player),
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: "buffering",
      });

      if (stallTimeoutRef.current) clearTimeout(stallTimeoutRef.current);
      const armStall = (ms: number) => {
        stallTimeoutRef.current = setTimeout(() => {
          if (player.paused() || player.ended()) return;
          // Buffer masih tumbuh / data cukup untuk lanjut: stream
          // sehat tapi lambat, jangan ditinggalkan. Periksa lagi
          // sesudah jeda pendek, bukan langsung failover.
          const bufferedAhead = getBufferedAhead(player);
          if (bufferedAhead > 1 || player.readyState() >= 3) {
            armStall(5000);
            return;
          }
          reportFailure("Buffer macet berkepanjangan pada server ini.");
        }, ms);
      };
      // Belum pernah tampil frame: muat dingin manifest+segmen
      // pertama bisa lambat, beri 25 dtk. Di tengah putar 12 dtk.
      armStall(hasPlayed ? 12000 : 25000);
    });

    player.on("playing", () => {
      hasPlayed = true;
      setPlaybackError(null);
      if (stallTimeoutRef.current) clearTimeout(stallTimeoutRef.current);
      onMetricsUpdateRef.current?.({
        currentTime: player.currentTime() || 0,
        duration: player.duration() || 0,
        bufferedAhead: getBufferedAhead(player),
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: "playing",
      });
    });

    player.on("pause", () => {
      onMetricsUpdateRef.current?.({
        currentTime: player.currentTime() || 0,
        duration: player.duration() || 0,
        bufferedAhead: getBufferedAhead(player),
        videoWidth: player.videoWidth() || 0,
        videoHeight: player.videoHeight() || 0,
        playerState: "paused",
      });
    });

    // Error handling with automated fallback and notification
    player.on("error", () => {
      const err = player.error();
      const errDetail =
        err?.message ||
        `Kesalahan media (Kode: ${err?.code || "Unknown"}) - Koneksi upstream ditolak`;
      console.warn("Video playback error encountered:", errDetail);

      reportFailure(errDetail);
    });

    // Resume: ganti server/failover/buka ulang langsung loncat ke
    // detik terakhir, tidak mengulang 00:00. Episode hampir tamat
    // (sisa <30 dtk atau >95%) mulai dari awal secara jujur.
    if (resumeTarget > 0) {
      const applyResume = () => {
        if (resumeApplied) return;
        const dur = player.duration() || 0;
        if (dur > 0 && (dur - resumeTarget < 30 || resumeTarget / dur > 0.95)) {
          resumeApplied = true;
          return;
        }
        try { player.currentTime(resumeTarget); } catch { /* metadata belum siap */ }
        if (Math.abs((player.currentTime() || 0) - resumeTarget) <= 5 || dur === 0) {
          resumeApplied = true;
          resetProgressBaseline();
        }
      };
      player.one("loadedmetadata", applyResume);
      player.one("canplay", applyResume);
      // Player tidak pernah memberi metadata: jangan tahan laporan
      // posisi selamanya, posisi asli yang berjalan yang tersimpan.
      setTimeout(() => { resumeApplied = true; }, 20000);
    }

    // Programmatic autoplay handling
    if (autoPlay) {
      player.ready(() => {
        const playPromise = player.play();
        if (playPromise !== undefined) {
          playPromise.catch((err) => {
            console.warn("Unmuted autoplay restricted by browser policy:", err);
            player.muted(true);
            const mutedPromise = player.play();
            if (mutedPromise !== undefined) {
              mutedPromise
                .then(() => {
                  setIsMutedAutoplay(true);
                })
                .catch(() => {
                  setAutoplayFailed(true);
                });
            } else {
              setAutoplayFailed(true);
            }
          });
        }
      });
    }

    playerRef.current = player;

    cleanup = () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      try {
        (player.el() as HTMLElement).removeEventListener("touchstart", onTouchStart, { capture: true });
        (player.el() as HTMLElement).removeEventListener("touchend", onTouchEnd, { capture: true });
        (player.el() as HTMLElement).removeEventListener("dblclick", onDoubleClick, { capture: true });
        (player.el() as HTMLElement).removeEventListener("click", onVideoClick, { capture: true });
      } catch {
        // player sudah ter-dispose
      }
      clearInterval(watchdog);
      clearInterval(qualityFloorTimer);
      if (stallTimeoutRef.current) clearTimeout(stallTimeoutRef.current);
      if (techVideo) {
        techVideo.removeEventListener("ended", fireEnded);
        techVideo.removeEventListener("webkitbeginfullscreen", lockLandscapeOrientation);
        techVideo.removeEventListener("webkitendfullscreen", unlockOrientation);
      }
      setPortalEl(null);
      hideCenter();
      player.dispose();
      playerRef.current = null;
    };
    }).catch(() => {
      onErrorDetectedRef.current?.("Player direct gagal dimuat. Mencoba server lain bila tersedia...");
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
    // Sengaja hanya URL sumber + autoPlay: callback parent dibaca lewat ref
    // (lihat catatan di atas) agar player tidak dibuat ulang tiap re-render.
  }, [activeSourceUrl, autoPlay]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      const tracks = player.remoteTextTracks();
      for (let i = tracks.length - 1; i >= 0; i--) {
        if (tracks[i].label === "Indonesia (Kustom)") {
          player.removeRemoteTextTrack(tracks[i]);
        }
      }
      if (customSubtitleUrl) {
        player.addRemoteTextTrack(
          {
            kind: "subtitles",
            label: "Indonesia (Kustom)",
            srclang: "id",
            src: customSubtitleUrl,
            default: true,
          },
          false,
        );
        const allTracks = player.textTracks();
        for (let i = 0; i < allTracks.length; i++) {
          if (allTracks[i].label === "Indonesia (Kustom)") {
            allTracks[i].mode = "showing";
          }
        }
      }
    } catch {
      // ignore
    }
  }, [customSubtitleUrl]);

  // Ukuran font + offset subtitle kustom benar-benar diterapkan:
  // dulu state-nya ada tapi tidak pernah sampai ke track/CSS.
  const cueOriginalsRef = useRef(new WeakMap<object, { start: number; end: number }>());
  useEffect(() => {
    const player = playerRef.current;
    const container = containerRef.current;
    if (container) {
      const size = subtitleFontSize === "sm" ? "14px" : subtitleFontSize === "lg" ? "24px" : "18px";
      container.querySelectorAll<HTMLElement>(".vjs-text-track-display").forEach((el) => {
        el.style.fontSize = size;
      });
    }
    if (!player) return;
    try {
      const tracks = player.textTracks();
      for (let i = 0; i < tracks.length; i++) {
        if (tracks[i].label !== "Indonesia (Kustom)") continue;
        const cues = tracks[i].cues;
        if (!cues) continue;
        for (let j = 0; j < cues.length; j++) {
          const cue = cues[j] as unknown as { startTime: number; endTime: number };
          let orig = cueOriginalsRef.current.get(cue as object);
          if (!orig) {
            orig = { start: cue.startTime, end: cue.endTime };
            cueOriginalsRef.current.set(cue as object, orig);
          }
          cue.startTime = Math.max(0, orig.start + subtitleOffset);
          cue.endTime = Math.max(cue.startTime + 0.1, orig.end + subtitleOffset);
        }
      }
    } catch {
      // track belum siap; effect jalan lagi saat offset/font berubah
    }
  }, [subtitleFontSize, subtitleOffset, customSubtitleUrl]);

  const handleUnmute = () => {
    if (playerRef.current) {
      playerRef.current.muted(false);
      playerRef.current.volume(1);
      setIsMutedAutoplay(false);
    }
  };

  const handleCenterToggle = () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.paused()) {
      setCenterPaused(false);
      void player.play()?.catch(() => {});
      showCenter(false, 1200);
    } else {
      player.pause();
      // Event pause menjadwalkan fade bersih 2,5 dtk (bila sudah
      // pernah memutar); tampilkan dulu agar tidak berkedip hilang.
      showCenter(true, 2500);
      player.userActive(true);
    }
  };

  const handleManualPlay = () => {
    if (playerRef.current) {
      setAutoplayFailed(false);
      playerRef.current.muted(false);
      playerRef.current.volume(1);
      playerRef.current.play();
    }
  };

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" data-vjs-player />

      {/* Tombol pause/play besar di tengah: tap layar menampilkannya,
          pencet untuk pause/play. Di-portal ke elemen player supaya
          tetap ada saat fullscreen landscape di HP. */}
      {!autoplayFailed &&
        !playbackError &&
        (() => {
          const btn = (
            <button
              type="button"
              aria-label={centerPaused ? "Putar video" : "Jeda video"}
              aria-hidden={!centerVisible}
              tabIndex={centerVisible ? 0 : -1}
              onClick={handleCenterToggle}
              className={`absolute left-1/2 top-1/2 m-0 flex h-[72px] w-[72px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white/45 bg-[linear-gradient(135deg,rgba(99,102,241,0.95),rgba(59,130,246,0.92))] p-0 leading-none text-white shadow-[0_2px_18px_rgba(0,0,0,0.5)] backdrop-blur-sm transition-opacity duration-300 active:scale-95 ${centerVisible ? "opacity-100" : "pointer-events-none opacity-0"}`}
              style={{ zIndex: 30, width: 72, height: 72, borderRadius: "9999px", background: "linear-gradient(135deg, rgba(99,102,241,0.95), rgba(59,130,246,0.92))", border: "2px solid rgba(255,255,255,0.65)" }}
            >
              {centerPaused ? (
                // Segitiga play: bbox path x7-19 pada viewBox 24 (pusat
                // 13, geser optik +1 unit = +1,4px pada ikon 34px) dan
                // ikon dipaku absolut di tengah tombol (margin -17px =
                // setengah 34px), jadi pas di tengah lingkaran 72px.
                <svg
                  viewBox="0 0 24 24"
                  width="34"
                  height="34"
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  className="absolute left-1/2 top-1/2 -ml-[17px] -mt-[17px] block shrink-0"
                  aria-hidden="true"
                >
                  <path d="M7 4.5v15l12-7.5z" />
                </svg>
              ) : (
                // Pause dua batang simetris (x5-10 & x14-19, pusat 12):
                // dipaku absolut di tengah tanpa geser optik.
                <Pause className="absolute left-1/2 top-1/2 -ml-[17px] -mt-[17px] block h-[34px] w-[34px] shrink-0 fill-current" />
              )}
            </button>
          );
          return portalEl ? createPortal(btn, portalEl) : btn;
        })()}

      {/* Muted autoplay notification */}
      {isMutedAutoplay && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-full bg-black/85 backdrop-blur-md border border-white/20 px-3.5 py-1.5 text-xs text-white shadow-2xl animate-in fade-in slide-in-from-top-2 duration-300">
          <VolumeX className="h-4 w-4 text-amber-400 shrink-0 animate-pulse" />
          <span className="font-medium text-[11px] sm:text-xs">
            Diputar tanpa suara (kebijakan browser)
          </span>
          <button
            type="button"
            onClick={handleUnmute}
            className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 font-bold text-[11px] text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer shrink-0"
          >
            <Volume2 className="h-3 w-3" />
            <span>Aktifkan Suara</span>
          </button>
        </div>
      )}

      {/* Proxy Streaming Status Indicator */}
      {useProxy && !playbackError && (
        <div className={`absolute top-3 right-3 z-10 hidden sm:flex items-center gap-1.5 rounded-full bg-black/75 backdrop-blur-md border border-emerald-500/30 px-2.5 py-1 text-[10px] font-semibold text-emerald-400 shadow-md transition-opacity duration-300 ${centerVisible ? "opacity-100" : "pointer-events-none opacity-0"}`}>
          <Radio className="h-3 w-3 animate-pulse" />
          <span>Proxy Lokal Aktif (HTTP Range)</span>
        </div>
      )}

      {/* Autoplay-Failed Fallback Overlay */}
      {autoplayFailed && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 backdrop-blur-xs p-4 text-center animate-in fade-in duration-200">
          <div className="rounded-2xl border border-white/20 bg-black/95 p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/25 text-primary border border-primary/40 animate-pulse">
              <Play className="h-7 w-7 fill-current ml-0.5" />
            </div>

            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/20 border border-primary/30 px-3 py-0.5 text-[11px] font-bold text-primary">
                <FastForward className="h-3 w-3" />
                <span>Episode Berikutnya Siap</span>
              </div>
              <h4 className="font-display font-bold text-white text-base truncate">
                {nextEpisode
                  ? nextEpisode.title || `Episode ${nextEpisode.number}`
                  : "Episode Berikutnya"}
              </h4>
              <p className="text-xs text-muted-foreground">
                Browser membatasi pemutaran otomatis. Klik tombol di bawah untuk melanjutkan.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleManualPlay}
                className="press-soft w-full inline-flex items-center justify-center gap-2 rounded-xl bg-primary py-3 px-5 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition-all shadow-lg shadow-primary/25 cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Putar Episode Berikutnya</span>
              </button>

              {onPlayNext && (
                <button
                  type="button"
                  onClick={onPlayNext}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/10 py-3 px-4 text-xs font-semibold text-white hover:bg-white/20 transition-colors cursor-pointer"
                >
                  <span>Lanjut</span>
                  <FastForward className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Main VideoPlayer Component.
 *
 * Features:
 * 1. Automated Error-Handling Layer: Detects playback failures and automatically switches to the next available server URL.
 * 2. Diagnostic Overlay: Displays active streaming source, content-type, HTTP range support, and buffer health.
 * 3. Local HTTP Range Proxy Fallback for zero-buffering seeking.
 * 4. MEGA Client-side decrypted embed with sandbox protection.
 */
export function VideoPlayer({
  src,
  onToggleTheater,
  isTheater = false,
  onEnded,
  autoPlay = false,
  episodeTitle,
  isLoading = false,
  nextEpisode,
  onPlayNext,
  servers = [],
  activeServerId,
  activeServerTitle,
  onSelectServer,
  isResolvingServer = false,
  autoFailoverEnabled = true,
  onToggleAutoFailover,
  failedServerList = [],
  onRecordFailedServer,
  onResetFailedServers,
  onMetricsUpdate,
  resumeKey,
  initialTime = 0,
  activeQuality,
}: {
  src: string | null;
  onToggleTheater?: () => void;
  isTheater?: boolean;
  onEnded?: () => void;
  autoPlay?: boolean;
  episodeTitle?: string;
  isLoading?: boolean;
  nextEpisode?: NextEpisodeMeta | null;
  onPlayNext?: () => void;
  servers?: StreamServerOption[];
  activeServerId?: string | null;
  activeServerTitle?: string;
  onSelectServer?: (serverId: string) => void;
  isResolvingServer?: boolean;
  autoFailoverEnabled?: boolean;
  onToggleAutoFailover?: () => void;
  failedServerList?: FailedServerLog[];
  onRecordFailedServer?: (serverId: string, reason?: string) => void;
  onResetFailedServers?: () => void;
  onMetricsUpdate?: (metrics: {
    currentTime: number;
    duration: number;
    bufferedAhead: number;
    videoWidth: number;
    videoHeight: number;
    playerState: "playing" | "paused" | "buffering" | "error" | "idle";
  }) => void;
  resumeKey?: string;
  initialTime?: number;
  activeQuality?: string;
}) {
  const [hasError, setHasError] = useState(false);
  // Status memutar dari native (metrics) dan iframe (postMessage
  // helper); reset tiap ganti server/episode di bawah. Wake lock
  // sendiri langsung aktif selama berada di player (lihat hook).
  const [, setIsPlaying] = useState(false);
  // Status jujur: Memuat -> Siap (durasi nyata >0) -> Memutar
  // (posisi benar-benar maju). Bukan label statis jenis sumber.
  const [playbackPhase, setPlaybackPhase] = useState<"memuat" | "siap" | "memutar">("memuat");
  const phasePosRef = useRef(0);
  const readyAtRef = useRef(0);
  const lastAdvanceAtRef = useRef(0);
  const playIntentRef = useRef(false);
  const notePlayback = useCallback((pos: number, dur: number, playing: boolean) => {
    if (playing) playIntentRef.current = true;
    if (dur > 0) {
      if (!readyAtRef.current) readyAtRef.current = Date.now();
      setPlaybackPhase((prev) => (prev === "memuat" ? "siap" : prev));
    }
    if (pos > phasePosRef.current + 0.25) {
      phasePosRef.current = pos;
      lastAdvanceAtRef.current = Date.now();
      setPlaybackPhase("memutar");
    } else if (pos < phasePosRef.current - 1) {
      phasePosRef.current = pos;
      lastAdvanceAtRef.current = Date.now();
    }
  }, []);
  const lastExplicitPauseAtRef = useRef(0);
  useScreenWakeLock();
  const [adShieldActive, setAdShieldActive] = useState(true);
  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [isDiagnosticOpen, setIsDiagnosticOpen] = useState(false);
  const [isSubtitleModalOpen, setIsSubtitleModalOpen] = useState(false);
  const [customSubtitleUrl, setCustomSubtitleUrl] = useState<string | null>(null);
  const [customSubtitleName, setCustomSubtitleName] = useState<string | null>(null);
  const [subtitleFontSize, setSubtitleFontSize] = useState<"sm" | "base" | "lg">("base");
  const [subtitleOffset, setSubtitleOffset] = useState<number>(0);

  const handleUploadSubtitle = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (!content) return;
      let vttContent = content;
      if (file.name.toLowerCase().endsWith(".srt")) {
        vttContent = "WEBVTT\n\n" + content.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
      }
      const blob = new Blob([vttContent], { type: "text/vtt" });
      const url = URL.createObjectURL(blob);
      setCustomSubtitleUrl(url);
      setCustomSubtitleName(file.name);
    };
    reader.readAsText(file);
  }, []);

  const handleRemoveSubtitle = useCallback(() => {
    if (customSubtitleUrl) {
      URL.revokeObjectURL(customSubtitleUrl);
    }
    setCustomSubtitleUrl(null);
    setCustomSubtitleName(null);
  }, [customSubtitleUrl]);

  const isCurrentServerSubIndo = useMemo(() => {
    // Hanya klaim "Sub Indo Aktif" bila server aktif memang berlabel
    // [SUB INDO] dari resolver; judul tanpa label bahasa (mis. "Server
    // Bawaan") tidak boleh diklaim Sub Indo.
    return Boolean(activeServerTitle?.includes("[SUB INDO]"));
  }, [activeServerTitle]);

  const subIndoServer = useMemo(() => {
    return servers.find((s) => s.title.includes("[SUB INDO]"));
  }, [servers]);

  // Automated Failover State
  const [autoFailoverState, setAutoFailoverState] = useState<{
    isTriggering: boolean;
    nextServerId: string | null;
    nextServerTitle: string | null;
    countdownSec: number;
    reason: string;
  } | null>(null);

  // Cadangan umum host penolak datacenter: bila embed lewat
  // embed-proxy gagal (stream-error/watchdog), iframe URL embed
  // asli langsung dari browser user sekali sebelum failover —
  // pola yang sama dengan kotakanimeid/embed sumber, berlaku
  // untuk host embed mana pun yang hidup di tab baru tetapi
  // menolak IP Worker. Sandbox anti-popup tetap dipasang.
  const [directEmbedSrc, setDirectEmbedSrc] = useState<string | null>(null);
  const directEmbedTriedRef = useRef<string | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastPositionRef = useRef(initialTime > 5 ? initialTime : 0);

  // --- Resume detik terakhir (semua player) ---
  // Posisi asli dilaporkan native lewat metrics dan iframe lewat
  // postMessage helper (nimehub-position / CURRENT_TIME). Selama
  // lompatan resume ke detik tersimpan belum terbukti diterapkan,
  // laporan posisi awal iframe (00:00) tidak diteruskan ke riwayat
  // agar tidak menimpa posisi tersimpan, dan perintah seek-to
  // dikirim ulang terbatas sampai posisi player mendekati target.
  const onMetricsUpdateRef = useRef(onMetricsUpdate);
  onMetricsUpdateRef.current = onMetricsUpdate;
  const embedIframeRef2 = useRef<HTMLIFrameElement | null>(null);
  const lastDurationRef = useRef(0);
  const latestMetricsRef = useRef<{
    currentTime: number;
    duration: number;
    playerState: "playing" | "paused" | "buffering" | "error" | "idle";
  } | null>(null);
  const resumeTargetRef = useRef(initialTime > 5 ? initialTime : 0);
  const resumeDoneRef = useRef(resumeTargetRef.current === 0);
  const resumeAttemptsRef = useRef(0);
  const resumeSentAtRef = useRef(0);
  const resumeStartedAtRef = useRef(Date.now());

  const sendResumeSeek = useCallback(() => {
    const target = resumeTargetRef.current;
    if (resumeDoneRef.current || target <= 5) return;
    if (resumeAttemptsRef.current >= 8) return;
    const now = Date.now();
    if (now - resumeSentAtRef.current < 1500) return;
    const frame = embedIframeRef2.current;
    if (!frame?.contentWindow) return;
    resumeAttemptsRef.current += 1;
    resumeSentAtRef.current = now;
    try {
      frame.contentWindow.postMessage(
        { type: "nimehub-player-command", action: "seek-to", time: target },
        "*",
      );
    } catch {
      // iframe belum siap: percobaan berikut saat player-ready/posisi
    }
  }, []);

  const reportPosition = useCallback(
    (
      currentTime: number,
      duration: number,
      playerState: "playing" | "paused" | "buffering" | "error" | "idle",
      explicitSeek = false,
    ) => {
      if (!Number.isFinite(currentTime) || currentTime < 0) return;
      if (Number.isFinite(duration) && duration > 0) lastDurationRef.current = duration;
      const dur = lastDurationRef.current;
      if (!resumeDoneRef.current) {
        const target = resumeTargetRef.current;
        if (currentTime >= target - 3 || explicitSeek || Date.now() - resumeStartedAtRef.current > 25000) {
          resumeDoneRef.current = true;
        } else {
          sendResumeSeek();
          return;
        }
      }
      lastPositionRef.current = currentTime;
      latestMetricsRef.current = { currentTime, duration: dur, playerState };
      onMetricsUpdateRef.current?.({
        currentTime,
        duration: dur,
        bufferedAhead: 0,
        videoWidth: 0,
        videoHeight: 0,
        playerState,
      });
    },
    [sendResumeSeek],
  );

  // Flush posisi terakhir saat halaman ditutup/disembunyikan/pindah
  // episode: detik terakhir tidak hilang menunggu laporan berkala.
  const flushPosition = useCallback(() => {
    const m = latestMetricsRef.current;
    if (!m || (m.currentTime <= 0 && m.duration <= 0)) return;
    onMetricsUpdateRef.current?.({
      currentTime: m.currentTime,
      duration: m.duration,
      bufferedAhead: 0,
      videoWidth: 0,
      videoHeight: 0,
      playerState: m.playerState === "playing" ? "paused" : m.playerState,
    });
  }, []);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushPosition();
    };
    window.addEventListener("pagehide", flushPosition);
    window.addEventListener("beforeunload", flushPosition);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushPosition);
      window.removeEventListener("beforeunload", flushPosition);
      document.removeEventListener("visibilitychange", onVisibility);
      flushPosition();
    };
  }, [flushPosition]);

  useEffect(() => {
    lastPositionRef.current = initialTime > 5 ? initialTime : 0;
    resumeTargetRef.current = lastPositionRef.current;
    resumeDoneRef.current = resumeTargetRef.current === 0;
    resumeAttemptsRef.current = 0;
    resumeSentAtRef.current = 0;
    resumeStartedAtRef.current = Date.now();
    latestMetricsRef.current = null;
    lastDurationRef.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeKey]);

  // Live Metrics State for Diagnostic HUD
  const [metrics, setMetrics] = useState<{
    currentTime: number;
    duration: number;
    bufferedAhead: number;
    videoWidth: number;
    videoHeight: number;
    playerState: "playing" | "paused" | "buffering" | "error" | "idle";
  }>({
    currentTime: 0,
    duration: 0,
    bufferedAhead: 0,
    videoWidth: 0,
    videoHeight: 0,
    playerState: "idle",
  });

  const clearFailoverCountdown = useCallback(() => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setAutoFailoverState(null);
  }, []);

  // Reset error states when server/src changes
  useEffect(() => {
    setHasError(false);
    setIsPlaying(false);
    setPlaybackPhase("memuat");
    phasePosRef.current = 0;
    readyAtRef.current = 0;
    lastAdvanceAtRef.current = 0;
    playIntentRef.current = false;
    setDirectEmbedSrc(null);
    clearFailoverCountdown();
    // Ganti server/failover episode yang sama: server baru langsung
    // loncat ke posisi terakhir server sebelumnya.
    if (lastPositionRef.current > 5) {
      resumeTargetRef.current = lastPositionRef.current;
      resumeDoneRef.current = false;
      resumeAttemptsRef.current = 0;
      resumeSentAtRef.current = 0;
      resumeStartedAtRef.current = Date.now();
    }
    return () => flushPosition();
  }, [src, activeServerId, clearFailoverCountdown, flushPosition]);

  // Clean up timer on unmount
  useEffect(() => {
    return () => {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, []);

  // Diisi setelah triggerAutomatedFailover terdefinisi, dipakai listener di bawah
  const failoverRef = useRef<((reason: string) => void) | null>(null);
  const embedIframeRef = embedIframeRef2;
  const playerShellRef = useRef<HTMLDivElement | null>(null);
  const embedAliveRef = useRef(false);

  // Listen for iframe postMessage player events (ended, completed, stream-error)
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      // Hanya percaya pesan dari iframe pemutar kita sendiri, bukan
      // frame iklan/skrip lain yang kebetulan mengirim postMessage.
      if (!embedIframeRef.current || e.source !== embedIframeRef.current.contentWindow) {
        return;
      }
      try {
        const data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
        if (data?.type === "nimehub-playing-state" || data?.type === "play" || data?.type === "pause") {
          embedAliveRef.current = true;
          const playing = data?.type === "play" ? true : data?.type === "pause" ? false : Boolean(data.playing);
          if (!playing) { lastExplicitPauseAtRef.current = Date.now(); playIntentRef.current = false; }
          setIsPlaying(playing);
          notePlayback(Number(data?.currentTime ?? data?.time ?? data?.position) || 0, Number(data?.duration) || 0, playing);
          const pos = Number(data?.currentTime ?? data?.time ?? data?.position);
          if (Number.isFinite(pos)) {
            reportPosition(pos, Number(data?.duration) || 0, playing ? "playing" : "paused", Boolean(data?.seeked));
          }
          return;
        }
        if (data?.type === "nimehub-position") {
          embedAliveRef.current = true;
          const playing = Boolean(data.playing);
          if (playing) setIsPlaying(true);
          notePlayback(Number(data.currentTime) || 0, Number(data.duration) || 0, playing);
          reportPosition(
            Number(data.currentTime) || 0,
            Number(data.duration) || 0,
            playing ? "playing" : "paused",
            Boolean(data.seeked),
          );
          return;
        }
        if (
          data?.event === "PLAYER_READY" ||
          data?.event === "CURRENT_TIME" ||
          data?.type === "player-ready" ||
          data?.type === "player-time"
        ) {
          embedAliveRef.current = true;
          // Laporan posisi berjalan = video memutar (embed tanpa
          // helper). Abaikan sesaat sesudah pause eksplisit agar
          // laporan lama tidak mengubah status jadi memutar.
          if (
            (data?.event === "CURRENT_TIME" || data?.type === "player-time") &&
            Date.now() - lastExplicitPauseAtRef.current > 2000
          ) {
            setIsPlaying(true);
          }
          if (data?.event === "PLAYER_READY" || data?.type === "player-ready") {
            const readyDur = Number(data?.duration ?? data?.data?.duration) || 0;
            if (readyDur > 0) notePlayback(0, readyDur, false);
            else if (!readyAtRef.current) readyAtRef.current = Date.now();
            sendResumeSeek();
          }
          const pos = Number(
            data?.currentTime ?? data?.time ?? data?.position ?? data?.data?.currentTime ?? data?.data?.time,
          );
          if (Number.isFinite(pos) && (data?.event === "CURRENT_TIME" || data?.type === "player-time")) {
            reportPosition(
              pos,
              Number(data?.duration ?? data?.data?.duration) || 0,
              Date.now() - lastExplicitPauseAtRef.current > 2000 ? "playing" : "paused",
            );
          }
          return;
        }
        // Embed langsung (kotakanimeid/xtwap/embed sumber) tanpa
        // helper kita: sebagian player host mengirim posisi lewat
        // postMessage format mereka sendiri. Terima bentuk generik
        // apa pun dari iframe player kita (sumber sudah diverifikasi
        // di atas) agar detik terakhir tetap tersimpan.
        {
          const gp = Number(data?.currentTime ?? data?.time ?? data?.position ?? data?.data?.currentTime ?? data?.data?.time ?? data?.data?.position);
          const gd = Number(data?.duration ?? data?.data?.duration);
          if (Number.isFinite(gp) && gp > 0 && Number.isFinite(gd) && gd > 0 && gp <= gd + 5) {
            embedAliveRef.current = true;
            reportPosition(gp, gd, "playing");
            return;
          }
        }
        if (data?.type === "stream-error") {
          setIsPlaying(false);
          failoverRef.current?.(
            typeof data.message === "string" ? data.message : "Server embed gagal memutar video",
          );
          return;
        }
        if (
          data?.event === "ended" ||
          data?.type === "ended" ||
          data === "ended" ||
          data?.event === "finish" ||
          data?.status === "complete"
        ) {
          setIsPlaying(false);
          const pos = Number(data?.currentTime ?? data?.time ?? data?.position);
          const dur = Number(data?.duration) || lastDurationRef.current;
          if (Number.isFinite(pos) && pos > 0) reportPosition(pos, dur, "paused", true);
          else if (dur > 0) reportPosition(dur, dur, "paused", true);
          onEnded?.();
        }
      } catch {
        // no-op
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onEnded, reportPosition, sendResumeSeek, notePlayback]);

  // Fullscreen player iframe (clean player/embed/Nimegami/MEGA):
  // fullscreen dari dalam iframe tetap memicu fullscreenchange di
  // dokumen parent dengan elemen iframe sebagai fullscreenElement,
  // jadi parent bisa mengunci landscape di HP dan melepasnya saat
  // keluar. Jalur native juga tercakup di sini sebagai pengaman.
  useEffect(() => {
    const onFullscreenChange = () => {
      const fsEl = document.fullscreenElement;
      if (fsEl && playerShellRef.current?.contains(fsEl)) lockLandscapeOrientation();
      else if (!fsEl) unlockOrientation();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  // Pintasan keyboard untuk player iframe (embed/clean player):
  // halaman watch tidak perlu klik iframe dulu — perintah dikirim ke
  // iframe lewat postMessage dan helper di dalamnya menjalankannya ke
  // elemen <video>. Bila fokus sedang di dalam iframe, helper yang
  // sama menangani keydown di sana. Player native ditangani terpisah
  // di NativePlayer.
  useEffect(() => {
    if (!src || isDirectSource(src) || isExternalStorageHost(src)) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isTypingTarget(ev.target) || isModalOpen()) return;
      const command = shortcutCommand(ev);
      if (!command) return;
      // Player kita (clean/Blogger/embed-proxy/Nimegami) menerima
      // perintah lewat postMessage. Embed langsung lintas-origin
      // (kotakanimeid/xtwap/embed sumber/MEGA) tidak punya helper:
      // seek/play/volume jujur tidak terjangkau dari luar, tetapi
      // F tetap bisa fullscreen shell kita dan spasi/panah tidak
      // menggeser halaman.
      const proxied = formatIframeAutoplayUrl(src, autoPlay, Number((activeQuality || "").match(/(\d{3,4})\s*p/i)?.[1] ?? 0));
      const reachable =
        !directEmbedSrc &&
        (proxied.startsWith("/api/embed-proxy") ||
          proxied.startsWith("/api/blogger-proxy") ||
          proxied.startsWith("/api/nimegami-proxy"));
      ev.preventDefault();
      ev.stopPropagation();
      if (!reachable) {
        if (command.action === "fullscreen") {
          try {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
            else void playerShellRef.current?.requestFullscreen?.().catch(() => {});
          } catch { /* fullscreen ditolak browser */ }
        }
        return;
      }
      try {
        embedIframeRef.current?.contentWindow?.postMessage(
          { type: "nimehub-player-command", ...command },
          "*",
        );
      } catch {
        // iframe belum siap: abaikan
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [src, autoPlay, directEmbedSrc, activeQuality]);

  useEffect(() => {
    if (!onToggleTheater) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (isTypingTarget(ev.target)) return;
      // Modal/dialog terbuka: pintasan player tidak boleh ikut bekerja.
      if (isModalOpen() || ev.repeat) return;
      if (ev.key.toLowerCase() === "t") onToggleTheater();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onToggleTheater]);

  const isDirect = src ? isDirectSource(src) : false;
  const isMega = src ? isMegaSource(src) : false;
  const isExternalStorage = src ? isExternalStorageHost(src) : false;
  const proxiedIframeSrc = src ? formatIframeAutoplayUrl(src, autoPlay, Number((activeQuality || "").match(/(\d{3,4})\s*p/i)?.[1] ?? 0)) : "";
  const iframeSrc = directEmbedSrc && src && directEmbedTriedRef.current === src ? directEmbedSrc : proxiedIframeSrc;
  // Embed langsung lintas-origin (kotakanimeid/xtwap/embed sumber/
  // cadangan iframe langsung) tidak punya helper: posisi asli hanya
  // diterima bila host mengirim postMessage posisi (ditangani di
  // listener pesan di atas). TIDAK ada estimator waktu dinding di
  // sini: pause/dialog resume di dalam embed tidak terlihat dari
  // luar dan iframe tetap fokus saat jeda, sehingga hitungan dari
  // klik masuk iframe terbukti membuat riwayat terus naik melewati
  // posisi jeda asli dan ikut naik sesudah reload tanpa Play.
  // Posisi riwayat hanya boleh berubah dari laporan asli video
  // yang benar-benar memutar di halaman ini (native timeupdate,
  // helper embed-proxy/Nimegami, atau postMessage host).
  const tryDirectEmbedFallback = useCallback((): boolean => {
    if (!src || !/^https?:\/\//i.test(src)) return false;
    if (
      !proxiedIframeSrc.startsWith("/api/embed-proxy") &&
      !proxiedIframeSrc.startsWith("/api/blogger-proxy")
    )
      return false;
    if (/megaplay\.buzz|tryembed\.us\.cc|vidnest\.fun|vkspeed\.com|berkasdrive\.com|nimegami\.id/i.test(src)) return false;
    if (directEmbedTriedRef.current === src) return false;
    directEmbedTriedRef.current = src;
    setDirectEmbedSrc(src);
    return true;
  }, [src, proxiedIframeSrc]);

  // Helper: Find next unfailed server in the available server list
  const findNextAvailableServer = useCallback((): StreamServerOption | null => {
    if (!servers || servers.length === 0) return null;
    const failedIds = new Set(failedServerList.map((f) => f.id));
    if (activeServerId) {
      failedIds.add(activeServerId);
    }
    // Anti-loop: serverId memuat URL bertoken yang berganti tiap
    // daftar di-fetch ulang, jadi server yang sudah gagal bisa
    // muncul lagi dengan id baru dan failover berputar kembali
    // ke server rusak yang sama (Aishiteru Ep6: Embed Sumber
    // terlarang framing dicoba berulang, MegaPlay tidak pernah
    // tercapai). Judul dasar yang sudah gagal ikut dikecualikan.
    const baseTitle = (t: string) =>
      t
        .toLowerCase()
        .replace(/\[sub (indo|eng)\]/g, "")
        .replace(/\((sedang diproses|tidak bisa ditampilkan|server error)\)/g, "")
        .replace(/\(\d+\)\s*$/, "")
        .replace(/\s+/g, " ")
        .trim();
    const failedTitles = new Set(failedServerList.map((f) => baseTitle(f.title)));
    if (activeServerTitle) failedTitles.add(baseTitle(activeServerTitle));

    // Rantai failover lintas SEMUA grup kualitas/bahasa dengan
    // urutan Sub Indo dulu, lalu tanpa label, terakhir Sub Eng
    // (MegaPlay/TryEmbed cadangan): tidak berhenti di grup aktif
    // dan tidak melewatkan server terbukti memutar hanya karena
    // posisinya sebelum server aktif dalam daftar datar.
    const rank = (t: string) =>
      // Server berlabel Sedang Diproses / Tidak Bisa Ditampilkan
      // (halaman proses / terlarang framing) paling akhir
      // failover, di bawah Sub Eng yang memutar.
      (/diproses|tidak bisa ditampilkan|server error/i.test(t) ? 3 : /sub\s*indo/i.test(t) ? 0 : /sub\s*eng/i.test(t) ? 2 : 1) * 10000 -
      Number(t.match(/(1080|720|480|360)/)?.[1] ?? 0);
    const ordered = servers
      .map((srv, idx) => ({ srv, idx }))
      // Bobot server dari backend adalah urutan terbukti memutar:
      // Sub Indo sehat > MegaPlay > jalur rusak (Nimegami timeout,
      // yourdesu token, framing, halaman proses). Failover tidak
      // mencoba jalur rusak sebelum server terbukti memutar.
      .sort(
        (a, b) =>
          (b.srv.weight ?? -rank(b.srv.title)) - (a.srv.weight ?? -rank(a.srv.title)) ||
          a.idx - b.idx,
      );
    for (const { srv } of ordered) {
      if (!failedIds.has(srv.serverId) && !failedTitles.has(baseTitle(srv.title))) return srv;
    }
    return null;
  }, [servers, failedServerList, activeServerId, activeServerTitle]);

  // Core Automated Error-Handling Layer
  const failoverFiredForRef = useRef<string | null>(null);
  useEffect(() => {
    failoverFiredForRef.current = null;
  }, [src, activeServerId]);
  const triggerAutomatedFailover = useCallback(
    (reason: string) => {
      // Satu failover per aktivasi server: error/watchdog berulang
      // dari player lama tidak boleh menandai server berikutnya
      // gagal sebelum sempat dicoba (rantai berhenti palsu).
      const activationKey = `${activeServerId ?? ""}|${src ?? ""}`;
      if (failoverFiredForRef.current === activationKey) return;
      failoverFiredForRef.current = activationKey;
      setHasError(true);
      setIsPlaying(false);
      if (activeServerId) {
        onRecordFailedServer?.(activeServerId, reason);
      }

      if (!autoFailoverEnabled || !onSelectServer) {
        return;
      }

      const next = findNextAvailableServer();
      if (!next) {
        // All servers exhausted!
        console.warn("Automated failover: All available servers have failed.");
        setAutoFailoverState(null);
        return;
      }

      console.info(
        `Automated failover triggered: ${activeServerTitle || "Server"} failed. Auto-switching to next server: ${next.title}...`,
      );

      // Start seamless 2.5s countdown before switching
      let count = 2;
      setAutoFailoverState({
        isTriggering: true,
        nextServerId: next.serverId,
        nextServerTitle: next.title,
        countdownSec: count,
        reason,
      });

      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = setInterval(() => {
        count -= 1;
        if (count <= 0) {
          if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
          setAutoFailoverState(null);
          setHasError(false);
          onSelectServer(next.serverId);
        } else {
          setAutoFailoverState((prev) => (prev ? { ...prev, countdownSec: count } : null));
        }
      }, 1000);
    },
    [
      activeServerId,
      activeServerTitle,
      autoFailoverEnabled,
      findNextAvailableServer,
      onRecordFailedServer,
      onSelectServer,
      src,
    ],
  );

  failoverRef.current = (reason: string) => {
    // Embed terproxy gagal bisa berarti host menolak IP datacenter
    // Worker padahal hidup dari browser user: coba iframe langsung
    // sekali di server yang sama sebelum pindah server.
    if (tryDirectEmbedFallback()) return;
    triggerAutomatedFailover(reason);
  };

  // Watchdog embed: sebelumnya embed yang hitam/macet tidak pernah
  // failover karena hanya postMessage stream-error yang didengarkan dan
  // iframe onError hampir tidak pernah terpicu untuk halaman error.
  // Sekarang: iframe yang tidak selesai dimuat dalam 25 detik, atau
  // MegaPlay (yang terbukti mengirim PLAYER_READY) yang tidak pernah
  // ready dalam 20 detik setelah termuat, dianggap gagal dan pindah
  // server. Error eksplisit player (pesan sandbox / "Unable to load
  // video") dilaporkan embed-proxy lewat postMessage stream-error
  // seketika, jadi kasus itu failover dalam hitungan detik.
  // Host embed lain tidak dipaksa mengirim heartbeat yang
  // memang tidak mereka kirim, jadi tidak ada failover palsu.
  const [embedLoadedSrc, setEmbedLoadedSrc] = useState<string | null>(null);
  useEffect(() => {
    embedAliveRef.current = false;
    setEmbedLoadedSrc(null);
  }, [iframeSrc]);
  useEffect(() => {
    if (!src || isDirect || isExternalStorage || !iframeSrc) return;
    // Server terlabel halaman proses / terlarang framing yang
    // dipilih manual tidak boleh membuat user menatap modal/
    // halaman error: failover cepat ke server memutar.
    if (/diproses|tidak bisa ditampilkan|server error/i.test(activeServerTitle || "")) {
      const demotedTimer = setTimeout(() => {
        failoverRef.current?.(
          "Server ini sedang diproses / error / tidak bisa ditampilkan di dalam situs. Mencoba server lain...",
        );
      }, 2500);
      return () => clearTimeout(demotedTimer);
    }
    if (embedLoadedSrc !== iframeSrc) {
      const loadTimer = setTimeout(() => {
        failoverRef.current?.(
          "Server embed tidak selesai dimuat dalam 12 detik. Mencoba server lain bila tersedia...",
        );
      }, 12000);
      return () => clearTimeout(loadTimer);
    }
    // Embed hasil proxy kita memasang helper yang mengirim
    // player-ready saat video siap: bila 15 detik setelah termuat
    // tidak ada sinyal hidup, anggap macet dan failover — berlaku
    // untuk semua embed terproxy, bukan hanya MegaPlay/TryEmbed.
    if (
      (iframeSrc.startsWith("/api/embed-proxy") ||
        iframeSrc.startsWith("/api/blogger-proxy") ||
        iframeSrc.startsWith("/api/nimegami-proxy") ||
        /megaplay\.buzz|vidnest\.fun|tryembed\.us\.cc/i.test(iframeSrc)) &&
      !embedAliveRef.current
    ) {
      const readyTimer = setTimeout(() => {
        if (!embedAliveRef.current) {
          failoverRef.current?.(
            "Player server ini tidak pernah siap (layar hitam/macet). Mencoba server lain bila tersedia...",
          );
        }
      }, 10000);
      return () => clearTimeout(readyTimer);
    }
  }, [src, isDirect, isExternalStorage, iframeSrc, embedLoadedSrc, activeServerTitle]);

  // Siap-palsu: player mengaku ready/berniat memutar tetapi
  // posisi tidak maju 8 detik (durasi 0 / layar hitam) -> failover.
  // Pause eksplisit mematikan niat putar sehingga tidak failover.
  useEffect(() => {
    if (!src || isExternalStorage) return;
    const timer = setInterval(() => {
      if (!playIntentRef.current || playbackPhase === "memutar") return;
      const since = Math.max(readyAtRef.current, lastAdvanceAtRef.current);
      if (since > 0 && Date.now() - since > 8000) {
        failoverRef.current?.(
          "Player mengaku siap tetapi posisi tidak maju (layar hitam). Mencoba server lain bila tersedia...",
        );
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [src, isExternalStorage, playbackPhase]);

  const handleExecuteImmediateSwitch = () => {
    if (autoFailoverState?.nextServerId && onSelectServer) {
      const nextId = autoFailoverState.nextServerId;
      clearFailoverCountdown();
      setHasError(false);
      onSelectServer(nextId);
    }
  };

  const handleCancelFailover = () => {
    failoverFiredForRef.current = null;
    clearFailoverCountdown();
  };

  const currentServerIndex = servers.findIndex((s) => s.serverId === activeServerId);

  // Diagnostic Payload
  const diagnosticData: DiagnosticData = {
    url: src || "",
    sourceMode: proxyEnabled ? "proxy" : isDirect ? "direct" : isMega ? "mega" : "iframe",
    serverTitle: activeServerTitle || "Server Utama",
    serverId: activeServerId,
    serverIndex: currentServerIndex >= 0 ? currentServerIndex : 0,
    totalServers: servers.length,
    currentTime: metrics.currentTime,
    duration: metrics.duration,
    bufferedAhead: metrics.bufferedAhead,
    videoWidth: metrics.videoWidth,
    videoHeight: metrics.videoHeight,
    playerState: metrics.playerState,
    errorMessage: hasError ? "Koneksi stream ditolak atau gagal memuat" : null,
    autoFailoverEnabled,
    failedServers: failedServerList,
  };

  const allServersFailed =
    servers.length > 0 &&
    servers.every((srv) => failedServerList.some((f) => f.id === srv.serverId));

  return (
    <div className="space-y-2">
      <div
        ref={playerShellRef}
        className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl watch-player-shell"
      >
        {/* Loading Screen */}
        {isLoading || isResolvingServer || !src ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-4 text-sm text-ink-dim bg-black/95 p-4 text-center">
            <div className="buffer-loader" aria-label="Memuat stream">
              {Array.from({ length: 12 }).map((_, i) => (
                <span key={i} />
              ))}
            </div>
            <div className="space-y-1">
              <span className="font-medium text-xs sm:text-sm text-ink">
                {isResolvingServer
                  ? "Menghubungkan ke server terpilih..."
                  : isLoading
                    ? "Menyiapkan stream video..."
                    : "Memilih server terbaik..."}
              </span>
              <p className="text-[11px] text-ink-faint max-w-xs">
                Mempersiapkan jalur streaming dan verifikasi failover otomatis...
              </p>
            </div>
          </div>
        ) : isDirect ? (
          /* Native Player (HTML5 / Video.js) */
          <NativePlayer
            src={proxyEnabled ? getProxiedStreamUrl(src) : src}
            onEnded={() => {
              setIsPlaying(false);
              onEnded?.();
            }}
            autoPlay={autoPlay}
            nextEpisode={nextEpisode}
            onPlayNext={onPlayNext}
            serverTitle={activeServerTitle}
            servers={servers}
            activeServerId={activeServerId}
            onSelectServer={onSelectServer}
            onMetricsUpdate={(m) => {
              setMetrics(m);
              notePlayback(m.currentTime, m.duration, m.playerState === "playing");
              if (m.playerState === "paused") playIntentRef.current = false;
              if (m.playerState === "playing") setIsPlaying(true);
              else if (m.playerState === "paused" || m.playerState === "error" || m.playerState === "idle") setIsPlaying(false);
              reportPosition(m.currentTime, m.duration, m.playerState);
            }}
            initialTime={lastPositionRef.current}
            onErrorDetected={triggerAutomatedFailover}
            useProxy={proxyEnabled}
            onToggleProxy={() => setProxyEnabled((prev) => !prev)}
            customSubtitleUrl={customSubtitleUrl}
            subtitleFontSize={subtitleFontSize}
            subtitleOffset={subtitleOffset}
            preferredHeight={Number((activeQuality || "").match(/(\d{3,4})\s*p/i)?.[1] ?? 0)}
          />
        ) : isMega ? (
          /* MEGA Encrypted Player with Client-side Decryption */
          <div className="relative h-full w-full bg-black">
            <div className="absolute top-2 left-2 right-2 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/85 backdrop-blur-md border border-white/20 px-3 py-1.5 text-xs text-white shadow-xl">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
                <span className="font-bold text-[11px]">
                  Server MEGA (Dekripsi End-to-End di Browser)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-white/25 transition-colors"
                >
                  <ExternalLink className="h-3 w-3" />
                  Buka di MEGA
                </a>
              </div>
            </div>

            <iframe
              key={`mega-${iframeSrc}-${adShieldActive}`}
              ref={embedIframeRef}
              src={iframeSrc}
              title={episodeTitle || "MEGA Video Player"}
              className="h-full w-full border-0 pt-8"
              allowFullScreen
              allow="autoplay; encrypted-media; fullscreen; screen-wake-lock"
              sandbox={adShieldActive ? embedSandboxTokens(iframeSrc) : undefined}
              referrerPolicy="origin"
              onLoad={() => setEmbedLoadedSrc(iframeSrc)}
              onError={() => triggerAutomatedFailover("Server MEGA menolak memuat iframe")}
            />
          </div>
        ) : isExternalStorage ? (
          /* External Cloud Storage Host Player Card (TeraBox / UsersDrive) */
          <div className="relative h-full w-full flex flex-col items-center justify-center p-6 text-center bg-radial from-slate-900/95 to-black text-white select-none">
            <div className="max-w-md w-full space-y-4 rounded-2xl border border-white/15 bg-black/80 p-5 sm:p-6 backdrop-blur-xl shadow-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-400">
                <Server className="h-3.5 w-3.5" />
                <span>Server Cloud Storage Eksternal</span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
                  {activeServerTitle || "TeraBox / UsersDrive"}
                </h3>
                <p className="text-xs text-white/70 leading-relaxed">
                  Penyedia streaming meng-host file ini di cloud storage eksternal (TeraBox /
                  UsersDrive). Anda dapat langsung membuka pemutar atau mengunduh video dengan
                  lancar:
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-primary px-5 text-xs font-bold text-primary-foreground shadow-lg shadow-primary/20 hover:opacity-90 transition-all cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Buka & Putar di Server</span>
                  <ExternalLink className="h-3.5 w-3.5 opacity-70" />
                </a>

                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/15 transition-all cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh File</span>
                </a>
              </div>

              {servers && servers.length > 1 && onSelectServer ? (
                <div className="pt-2 border-t border-white/10">
                  <p className="text-[11px] text-white/50 mb-2">
                    Tersedia {servers.length} server alternatif untuk anime ini:
                  </p>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {servers.slice(0, 4).map((s) => (
                      <button
                        key={s.serverId}
                        type="button"
                        onClick={() => onSelectServer(s.serverId)}
                        className={cn(
                          "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer",
                          s.serverId === activeServerId
                            ? "bg-primary text-primary-foreground font-bold shadow-xs"
                            : "bg-white/10 text-white/80 hover:bg-white/20",
                        )}
                      >
                        {s.title.replace(/^\[SUB INDO\]\s*/i, "")}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          /* Standard Embed Player */
          <iframe
            key={`${iframeSrc}-${adShieldActive}`}
            ref={embedIframeRef}
            src={iframeSrc}
            title={episodeTitle || "Pemutar video"}
            className="h-full w-full border-0"
            allowFullScreen
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen; screen-wake-lock"
            sandbox={adShieldActive ? embedSandboxTokens(iframeSrc) : undefined}
            referrerPolicy={directEmbedSrc === iframeSrc || /xtwap\.top/i.test(iframeSrc) || isRefererRestrictedEmbedHost(iframeSrc) || isSourceEmbedHost(iframeSrc) || isKotakanimeidEmbedHost(iframeSrc) ? "no-referrer" : "origin"}
            onLoad={() => {
              setEmbedLoadedSrc(iframeSrc);
              sendResumeSeek();
            }}
            onError={() => failoverRef.current?.("Server Embed menolak koneksi frame")}
          />
        )}

        {/* AUTOMATED FAILOVER COUNTDOWN OVERLAY BANNER */}
        {autoFailoverState?.isTriggering && (
          <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 rounded-2xl bg-black/90 backdrop-blur-md border border-primary/50 p-3 text-white shadow-2xl animate-in slide-in-from-top-4 duration-300">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/20 text-primary border border-primary/30 shrink-0">
                <Server className="h-5 w-5 animate-pulse" />
              </div>
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-xs text-white">
                    Mengalihkan Otomatis ke: {autoFailoverState.nextServerTitle}
                  </span>
                  <span className="rounded-full bg-primary/25 border border-primary/40 px-2 py-0.2 text-[10px] font-bold text-primary">
                    {autoFailoverState.countdownSec}s
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground truncate max-w-xs sm:max-w-md">
                  Server {activeServerTitle || "saat ini"} mengalami kendala. Mengalihkan tanpa
                  intervensi manual...
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleExecuteImmediateSwitch}
                className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition cursor-pointer shadow-sm"
              >
                <span>Beralih Sekarang</span>
                <ArrowRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={handleCancelFailover}
                className="rounded-xl border border-white/20 bg-white/10 p-1.5 text-white/80 hover:text-white hover:bg-white/20 transition cursor-pointer"
                title="Batalkan peralihan otomatis"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ALL SERVERS FAILED OR PLAYBACK HALTED ERROR CARD */}
        {hasError && !autoFailoverState?.isTriggering && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/90 backdrop-blur-xs p-4 sm:p-6 text-center animate-in fade-in duration-200">
            <div className="rounded-2xl border border-destructive/40 bg-black/95 p-6 max-w-lg w-full space-y-4 shadow-2xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/20 text-destructive border border-destructive/30">
                <AlertTriangle className="h-6 w-6" />
              </div>

              <div className="space-y-1.5">
                <h4 className="font-display font-bold text-white text-base">
                  {allServersFailed
                    ? "Semua Server Telah Dicoba & Gagal"
                    : "Kendala Pemutaran Server"}
                </h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {allServersFailed
                    ? "Sistem telah mencoba seluruh server video yang tersedia untuk episode ini namun semuanya ditolak atau tidak merespons."
                    : "Server ini sedang mengalami gangguan dari penyedia. Anda dapat memilih server lain di bawah atau membuka diagnostik."}
                </p>
              </div>

              {/* Quick Actions */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {allServersFailed && onResetFailedServers && servers.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      onResetFailedServers();
                      setHasError(false);
                      if (servers[0] && onSelectServer) {
                        onSelectServer(servers[0].serverId);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition cursor-pointer shadow-sm"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Coba Ulang Semua Server
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setHasError(false);
                      setProxyEnabled((prev) => !prev);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition cursor-pointer shadow-sm"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {proxyEnabled ? "Coba Stream Langsung" : "Coba Lewat Proxy Lokal"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsDiagnosticOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 transition cursor-pointer"
                >
                  <Activity className="h-3.5 w-3.5 text-emerald-400" />
                  Buka Diagnostik Stream
                </button>

                {src && (
                  <a
                    href={src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 transition"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Buka Tab Baru
                  </a>
                )}
              </div>

              {/* Alternative Server Grid Switcher */}
              {servers.length > 0 && onSelectServer && (
                <div className="pt-3 border-t border-white/15 space-y-2">
                  <p className="text-[11px] font-semibold text-muted-foreground flex items-center justify-center gap-1.5">
                    <Server className="h-3.5 w-3.5 text-primary" />
                    <span>Pilih server alternatif:</span>
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {servers.map((srv) => {
                      const isCurrent = srv.serverId === activeServerId;
                      const hasFailed = failedServerList.some((f) => f.id === srv.serverId);
                      return (
                        <button
                          key={srv.serverId}
                          type="button"
                          onClick={() => {
                            setHasError(false);
                            onSelectServer(srv.serverId);
                          }}
                          className={cn(
                            "rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer",
                            isCurrent
                              ? "bg-primary/30 text-primary border border-primary/50"
                              : hasFailed
                                ? "bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30"
                                : "bg-white/10 text-white hover:bg-primary hover:text-primary-foreground",
                          )}
                        >
                          <span>{srv.title}</span>
                          {hasFailed && <span className="ml-1 text-[9px] opacity-70">(Gagal)</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* REAL-TIME DIAGNOSTIC OVERLAY MODAL */}
        <StreamDiagnosticOverlay
          isOpen={isDiagnosticOpen}
          onClose={() => setIsDiagnosticOpen(false)}
          data={diagnosticData}
          isProxyActive={proxyEnabled}
          onToggleProxy={() => setProxyEnabled((prev) => !prev)}
          onToggleAutoFailover={onToggleAutoFailover}
          onRetryCurrentServer={() => {
            setHasError(false);
            if (activeServerId && onSelectServer) {
              onSelectServer(activeServerId);
            }
          }}
          onSwitchToNextServer={() => {
            const next = findNextAvailableServer();
            if (next && onSelectServer) {
              setHasError(false);
              onSelectServer(next.serverId);
            }
          }}
        />
      </div>

      {/* Control & Indicator Toolbar Beneath Player */}
      {src ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-dim">
          <div className="flex flex-wrap items-center gap-3">
            {/* Status Dot & Stream Mode */}
            <span className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-ink-dim">
              <span className={`h-1.5 w-1.5 rounded-full ${playbackPhase === "memutar" ? "bg-emerald-400" : playbackPhase === "siap" ? "bg-sky-400" : "bg-amber-400 animate-pulse"}`} />
              {playbackPhase === "memutar"
                ? "Memutar"
                : playbackPhase === "siap"
                  ? "Siap"
                  : "Memuat"}
              {isDirect && proxyEnabled ? " · Proxy Lokal" : isMega ? " · MEGA" : ""}
            </span>

            {/* Direct Proxy Toggle */}
            {isDirect && (
              <button
                type="button"
                onClick={() => setProxyEnabled((prev) => !prev)}
                title={
                  proxyEnabled
                    ? "Streaming menggunakan backend proxy lokal dengan dukungan HTTP Range Request"
                    : "Klik untuk mengaktifkan Proxy Lokal jika video buffering atau menolak koneksi"
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                  proxyEnabled
                    ? "bg-primary/20 text-primary border border-primary/30"
                    : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <Zap className="h-3 w-3" />
                <span>{proxyEnabled ? "Proxy Aktif" : "Gunakan Proxy"}</span>
              </button>
            )}

            {/* Auto-Failover Status Badge */}
            {onToggleAutoFailover && (
              <button
                type="button"
                onClick={onToggleAutoFailover}
                title="Lapisan penanganan error otomatis: Otomatis berpindah ke server berikutnya jika playback gagal tanpa intervensi manual"
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                  autoFailoverEnabled
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                    : "bg-muted text-muted-foreground hover:bg-accent",
                )}
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>Auto-Failover: {autoFailoverEnabled ? "On" : "Off"}</span>
              </button>
            )}

            {/* Ad Shield Toggle for Iframes */}
            {!isDirect && !isMega && (
              <button
                type="button"
                onClick={() => setAdShieldActive((prev) => !prev)}
                title={
                  adShieldActive
                    ? "Ad Shield Aktif: Pop-up iklan dan pengalihan otomatis diblokir"
                    : "Ad Shield Nonaktif: Klik untuk mengaktifkan perlindungan iklan"
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                  adShieldActive
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                    : "bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20",
                )}
              >
                {adShieldActive ? (
                  <>
                    <ShieldCheck className="h-3 w-3" />
                    <span>Anti-Iklan Aktif</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-3 w-3" />
                    <span>Anti-Iklan Mati</span>
                  </>
                )}
              </button>
            )}

            {/* Subtitle / Takarir Button */}
            <button
              type="button"
              onClick={() => setIsSubtitleModalOpen(true)}
              title="Buka status dan pengaturan Subtitle Indonesia / Takarir"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                isCurrentServerSubIndo
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30",
              )}
            >
              <Subtitles className="h-3 w-3" />
              <span>
                {customSubtitleName
                  ? "Sub Kustom Aktif"
                  : isCurrentServerSubIndo
                    ? "Sub Indo Aktif"
                    : "Sub Eng (Atur Sub)"}
              </span>
            </button>

            {/* Quick Switch to Sub Indo if current server is English and Sub Indo is available */}
            {!isCurrentServerSubIndo && subIndoServer && onSelectServer && (
              <button
                type="button"
                onClick={() => onSelectServer(subIndoServer.serverId)}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40 px-2 py-0.5 text-[11px] font-bold hover:bg-emerald-500/30 transition-colors cursor-pointer animate-pulse"
                title="Beralih langsung ke server Subtitle Indonesia"
              >
                <span>Ganti ke Sub Indo</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* DIAGNOSTIC OVERLAY TOGGLE BUTTON */}
            <button
              type="button"
              onClick={() => setIsDiagnosticOpen((prev) => !prev)}
              title="Buka panel diagnostik stream: Memantau sumber aktif, content-type, HTTP Range, latensi, dan riwayat failover"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-card-foreground transition cursor-pointer",
                isDiagnosticOpen
                  ? "border-primary bg-primary/20 text-primary font-bold"
                  : "border-border bg-card hover:bg-accent",
              )}
            >
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              <span>Diagnostik</span>
            </button>

            {onToggleTheater ? (
              <button
                type="button"
                onClick={onToggleTheater}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-card-foreground transition hover:bg-accent cursor-pointer"
              >
                {isTheater ? (
                  <Minimize className="h-3.5 w-3.5" />
                ) : (
                  <Maximize className="h-3.5 w-3.5" />
                )}
                {isTheater ? "Normal" : "Bioskop"}
              </button>
            ) : null}

            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-card-foreground transition hover:bg-accent hover:text-primary"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Buka Tab Baru
            </a>
          </div>
        </div>
      ) : null}

      {/* SUBTITLE SETTINGS MODAL */}
      <SubtitleModal
        isOpen={isSubtitleModalOpen}
        onClose={() => setIsSubtitleModalOpen(false)}
        isSubIndo={isCurrentServerSubIndo}
        activeServerTitle={activeServerTitle}
        customSubtitleName={customSubtitleName}
        onUploadSubtitle={handleUploadSubtitle}
        onRemoveSubtitle={handleRemoveSubtitle}
        subtitleFontSize={subtitleFontSize}
        onChangeFontSize={setSubtitleFontSize}
        subtitleOffset={subtitleOffset}
        onChangeOffset={setSubtitleOffset}
        onSwitchToSubIndoServer={
          subIndoServer && onSelectServer ? () => onSelectServer(subIndoServer.serverId) : undefined
        }
        hasSubIndoServerAvailable={Boolean(subIndoServer)}
      />
    </div>
  );
}
