/**
 * Dedicated CORS-Bypass Proxy Service & Stream Inspector for Nimegami & BerkasDrive.
 *
 * Fulfills security checks by setting upstream Referer, Origin, and User-Agent headers,
 * supports RFC 7233 HTTP Range requests (seeking/buffering), and eliminates CORS
 * restrictions so Nimegami streams play smoothly in HTML5 / Video.js.
 */

import { assertPublicHttpUrl } from "./sources/token.server";
import { playerErrorReporterScript, playerShellCss, playerShellHtml, playerShellJs } from "./player-shell.server";

const NIMEGAMI_DOMAINS = [
  "nimegami.id",
  "berkasdrive.com",
  "vsys-srv.berkasdrive.com",
  "direct-stor.berkasdrive.com",
  "usersdrive.com",
];

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Quick in-memory cache for resolved direct MP4 URLs from vsys-srv embed pages (TTL: 1 hour)
const resolvedMediaCache = new Map<string, { url: string; expiresAt: number }>();

export function isNimegamiOrBerkasDriveUrl(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return NIMEGAMI_DOMAINS.some((domain) => lower.includes(domain));
}

export function buildNimegamiProxyUrl(
  targetUrl: string,
  options?: { format?: "embed" | "stream" },
): string {
  if (!targetUrl) return "";
  if (targetUrl.startsWith("/api/nimegami-proxy")) return targetUrl;
  const param = encodeURIComponent(targetUrl);
  const fmt = options?.format ? `&format=${options.format}` : "";
  return `/api/nimegami-proxy?url=${param}${fmt}`;
}

/**
 * Resolves a Nimegami / vsys-srv.berkasdrive.com embed URL to its actual direct video storage URL.
 */
export async function resolveNimegamiDirectMediaUrl(embedUrl: string): Promise<string> {
  if (!embedUrl) return "";

  // If already a direct media URL
  if (
    embedUrl.includes("direct-stor.berkasdrive.com") ||
    embedUrl.includes("videoplayback") ||
    embedUrl.includes("googlevideo.com") ||
    /\.(mp4|m3u8|webm)(\?|$)/i.test(embedUrl)
  ) {
    return embedUrl;
  }

  // Check memory cache
  const cached = resolvedMediaCache.get(embedUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  try {
    const upstream = await fetch(embedUrl, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_UA,
        Referer: "https://nimegami.id/",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(7000),
    });

    const html = await upstream.text();

    // Look for video element src, data-src, or script videoURL
    const match =
      html.match(/<(?:source|video)[^>]+src=["']([^"']+)["']/i) ||
      html.match(/data-(?:src|video|url)=["']([^"']+)["']/i) ||
      html.match(/videoURL\s*=\s*["']([^"']+)["']/i) ||
      html.match(
        /src=["'](https?:\/\/[^"']*(?:videoplayback|googlevideo|\.mp4|\.m3u8)[^"']*)["']/i,
      ) ||
      html.match(/(https?:\/\/[^"'\s<>]+\.(?:mp4|m3u8)[^"'\s<>]*)/i) ||
      html.match(/(https?:\/\/[^"'\s<>]*videoplayback[^"'\s<>]*)/i);

    if (match?.[1]) {
      let directUrl = match[1].replace(/&amp;/g, "&");
      try {
        directUrl = new URL(directUrl, embedUrl).toString();
      } catch {
        // biarkan apa adanya
      }
      resolvedMediaCache.set(embedUrl, {
        url: directUrl,
        expiresAt: Date.now() + 60 * 60 * 1000,
      });
      return directUrl;
    }
  } catch (err) {
    console.warn("Failed to extract direct media URL from Nimegami page:", err);
  }

  return embedUrl;
}

/**
 * Returns standard permissive CORS headers for Nimegami streaming.
 */
function getCorsHeaders(request: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers":
      "Range, Content-Type, Accept, Origin, User-Agent, X-Requested-With",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Content-Type",
    Vary: "Origin",
  };
}

/**
 * Generates a clean, modern responsive HTML5 video bypass player for iframe embed scenarios.
 */
function renderNimegamiBypassPlayerHtml(
  proxiedStreamUrl: string,
  title?: string,
  preferredHeight = 0,
): string {
  const safeTitle = (title || "Nimegami Player").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const safeHeight = Math.min(2160, Math.max(0, Math.floor(Number(preferredHeight) || 0)));
  // HLS lewat hls.js + lantai kualitas yang sama dengan clean
  // player embed-proxy; dulu format=embed memasang manifest
  // langsung sebagai src <video> (Chrome tidak bisa memutarnya
  // dan tidak ada lantai kualitas sama sekali).
  const isHls = /\.m3u8(\?|&|$)/i.test(decodeURIComponent(proxiedStreamUrl));
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${safeTitle} - NimeHub Bypass</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #000; font-family: "Nunito Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .player-container { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #000; }
    video { width: 100%; height: 100%; object-fit: contain; background: #000; outline: none; }
    ${playerShellCss()}
  </style>
  ${playerErrorReporterScript()}
  ${isHls ? '<script src="https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js"></script>' : ""}
</head>
<body>
  <div class="player-container">
    <video
      id="videoPlayer"
      playsinline
      webkit-playsinline
      autoplay
      preload="auto"
      crossorigin="anonymous"
      ${isHls ? "" : `src="${proxiedStreamUrl}"`}
    >
      ${isHls ? "" : `<source src="${proxiedStreamUrl}" type="video/mp4" />`}
      Browser Anda tidak mendukung pemutar video HTML5.
    </video>
    ${playerShellHtml()}
  </div>
  <script>
    const v = document.getElementById("videoPlayer");
    let reported = false;
    function fail(message) {
      if (reported) return;
      reported = true;
      try { window.parent.postMessage({ type: "stream-error", message: message }, "*"); } catch(e) {}
    }
    v.addEventListener("play", () => {
      try { window.parent.postMessage({ type: "play" }, "*"); } catch(e) {}
    });
    // Sinyal memutar/jeda untuk Screen Wake Lock di halaman induk.
    v.addEventListener("playing", () => {
      try { window.parent.postMessage({ type: "nimehub-playing-state", playing: true }, "*"); } catch(e) {}
    });
    v.addEventListener("pause", () => {
      try { window.parent.postMessage({ type: "nimehub-playing-state", playing: false }, "*"); } catch(e) {}
    });
    function reportReady() {
      if ((v.duration || 0) > 0) {
        try { window.parent.postMessage({ type: "player-ready", duration: v.duration || 0 }, "*"); } catch(e) {}
      }
    }
    v.addEventListener("canplay", reportReady);
    v.addEventListener("loadedmetadata", reportReady);
    v.addEventListener("durationchange", reportReady);
    // Laporan posisi asli ke halaman induk: detik terakhir tersimpan
    // di riwayat dan resume otomatis saat episode dibuka lagi.
    let lastReportAt = 0;
    function reportPosition(seeked) {
      try {
        window.parent.postMessage({
          type: "nimehub-position",
          currentTime: v.currentTime || 0,
          duration: v.duration || 0,
          playing: !v.paused && !v.ended,
          seeked: !!seeked,
          videoHeight: v.videoHeight || 0,
          videoWidth: v.videoWidth || 0,
        }, "*");
      } catch(e) {}
    }
    v.addEventListener("timeupdate", () => {
      const now = Date.now();
      if (now - lastReportAt < 2000) return;
      lastReportAt = now;
      reportPosition(false);
    });
    v.addEventListener("pause", () => reportPosition(false));
    v.addEventListener("seeked", () => reportPosition(true));
    v.addEventListener("playing", () => reportPosition(false));
    window.addEventListener("pagehide", () => reportPosition(false));
    // Resume: perintah seek-to dari induk diterapkan saat metadata
    // siap; episode hampir tamat tidak diloncatkan ke akhir.
    let pendingResume = 0;
    function applyResume() {
      if (!pendingResume) return;
      const dur = v.duration || 0;
      if (dur > 0 && (dur - pendingResume < 30 || pendingResume / dur > 0.95)) { pendingResume = 0; return; }
      if (v.readyState >= 1) {
        try { v.currentTime = pendingResume; } catch(e) {}
        lastTime = v.currentTime || 0; lastAdvanceAt = Date.now();
        pendingResume = 0;
      }
    }
    v.addEventListener("loadedmetadata", applyResume);
    v.addEventListener("canplay", applyResume);

    v.addEventListener("ended", () => {
      try { window.parent.postMessage({ type: "nimehub-position", currentTime: v.currentTime || v.duration || 0, duration: v.duration || 0, playing: false, seeked: true }, "*"); } catch(e) {}
      try { window.parent.postMessage({ type: "nimehub-playing-state", playing: false }, "*"); } catch(e) {}
      try { window.parent.postMessage({ type: "ended" }, "*"); } catch(e) {}
    });
    v.addEventListener("error", () => {
      if (v.error) fail("Video gagal dimuat di server ini. Mencoba server lain bila tersedia...");
    }, true);
    let lastTime = 0;
    let lastAdvanceAt = Date.now();
    // Lompat 10 detik lewat double-tap kiri/kanan layar + pintasan
    // keyboard. Tanpa tombol/tampilan -10/+10 (permintaan user);
    // kontrol bawaan <video> yang menangani pause/play.
    function seekBy(delta) {
      var dur = v.duration || 0;
      var cur = v.currentTime || 0;
      v.currentTime = Math.min(dur > 0 ? Math.max(0, dur - 0.5) : cur + delta, Math.max(0, cur + delta));
      lastTime = v.currentTime || 0; lastAdvanceAt = Date.now();
    }

    var lastTapAt = 0, lastTapSide = null, wasPlaying = false, tapAccum = 0;
    function handleTap(clientX, clientY, target) {
      if (target && target.closest && target.closest("button, a")) return false;
      var r = v.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY - r.top > r.height - 64) return false;
      var side = clientX - r.left < r.width / 2 ? "left" : "right";
      var now = Date.now();
      if (lastTapSide === side && now - lastTapAt < 500) {
        tapAccum += side === "right" ? 10 : -10;
        seekBy(side === "right" ? 10 : -10);
        // Pulihkan keadaan sebelum tap pertama (tap tunggal sempat
        // ditangani kontrol bawaan): memutar tetap memutar, pause
        // tetap pause.
        if (wasPlaying && v.paused) v.play().catch(function(){});
        else if (!wasPlaying && !v.paused) v.pause();
        lastTapAt = now;
        return true;
      }
      lastTapAt = now; lastTapSide = side; tapAccum = 0; wasPlaying = !v.paused;
      if (window.__nhToggleControls) window.__nhToggleControls();
      return true;
    }
    document.addEventListener("touchend", function(e) {
      var t = e.changedTouches[0]; if (!t) return;
      if (handleTap(t.clientX, t.clientY, e.target)) { e.preventDefault(); e.stopPropagation(); }
    }, { passive: false, capture: true });
    document.addEventListener("dblclick", function(e) {
      var r = v.getBoundingClientRect();
      if (e.clientY - r.top > r.height - 64) return;
      var side = e.clientX - r.left < r.width / 2 ? "left" : "right";
      var now = Date.now();
      tapAccum = lastTapSide === side && now - lastTapAt < 900 ? tapAccum + (side === "right" ? 10 : -10) : (side === "right" ? 10 : -10);
      lastTapSide = side; lastTapAt = now;
      seekBy(side === "right" ? 10 : -10);
      e.preventDefault(); e.stopPropagation();
    }, true);
    // Pintasan keyboard + perintah dari parent (halaman watch):
    // spasi/K putar-jeda, panah/J/L lompat 10 detik, panah atas/bawah
    // volume, M bisu, F layar penuh, angka 0-9 lompat persen.
    function playerCommand(cmd) {
      if (!cmd) return;
      if (cmd.action === "toggle") { if (v.paused) { var pp = v.play(); if (pp && pp.catch) pp.catch(function(){}); } else v.pause(); }
      else if (cmd.action === "seek") { seekBy(cmd.delta || 0); }
      else if (cmd.action === "volume") { v.muted = false; v.volume = Math.min(1, Math.max(0, (v.volume || 0) + (cmd.delta || 0))); }
      else if (cmd.action === "mute") { v.muted = !v.muted; }
      else if (cmd.action === "seek-to") { var t = Number(cmd.time) || 0; if (t > 5) { pendingResume = t; applyResume(); } }
      else if (cmd.action === "percent") { var d = v.duration || 0; if (d > 0) { v.currentTime = d * (cmd.percent || 0); lastTime = v.currentTime || 0; lastAdvanceAt = Date.now(); } }
      else if (cmd.action === "fullscreen") {
        try {
          if (document.fullscreenElement) document.exitFullscreen();
          else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
          else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
        } catch(e) {}
      }
    }
    // Fullscreen di HP langsung landscape, keluar kembali normal.
    // Desktop/iOS yang tidak mendukung ditelan diam-diam.
    document.addEventListener("fullscreenchange", function() {
      try {
        if (document.fullscreenElement) {
          if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches && screen.orientation && screen.orientation.lock) {
            var lp = screen.orientation.lock("landscape");
            if (lp && lp.catch) lp.catch(function(){});
          }
        } else if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch(e) {}
    });
    window.addEventListener("message", function(e) {
      var d = e.data;
      if (d && d.type === "nimehub-player-command") playerCommand(d);
    });
    document.addEventListener("keydown", function(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var t = e.target;
      // Slider range seek/volume shell bukan mengetik: panah harus
      // tetap lompat/volume, bukan langkah kecil slider.
      if (t && t.closest && t.closest("textarea, select, [contenteditable]")) return;
      if (t && t.tagName === "INPUT" && !/^(range|checkbox|radio|button|submit|reset)$/i.test(t.type || "text")) return;
      var k = e.key, lower = String(k).toLowerCase(), cmd = null;
      var digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code || "");
      if (k === " " || k === "Spacebar" || e.code === "Space" || lower === "k") { if (!e.repeat) cmd = { action: "toggle" }; }
      else if (k === "ArrowRight" || lower === "l") cmd = { action: "seek", delta: 10 };
      else if (k === "ArrowLeft" || lower === "j") cmd = { action: "seek", delta: -10 };
      else if (k === "ArrowUp") cmd = { action: "volume", delta: 0.1 };
      else if (k === "ArrowDown") cmd = { action: "volume", delta: -0.1 };
      else if (lower === "m") { if (!e.repeat) cmd = { action: "mute" }; }
      else if (lower === "f") { if (!e.repeat) cmd = { action: "fullscreen" }; }
      else if (digit) cmd = { action: "percent", percent: Number(digit[1]) / 10 };
      else if (/^[0-9]$/.test(k)) cmd = { action: "percent", percent: Number(k) / 10 };
      if (!cmd) return;
      e.preventDefault(); e.stopPropagation();
      playerCommand(cmd);
    }, true);



    // HLS Nimegami: hls.js + lantai kualitas ditegakkan ulang
    // (sama dengan clean player), Save-Data menang.
    if (${isHls ? "true" : "false"} && window.Hls && Hls.isSupported()) {
      var nhHls = new Hls({
        enableWorker: true,
        abrBandWidthFactor: 0.95,
        abrBandWidthUpFactor: 0.95,
        abrEwmaDefaultEstimate: (() => {
          const conn = navigator.connection;
          if (conn && conn.saveData) return 800000;
          const pref = ${safeHeight};
          if (pref >= 1080) return 16000000;
          if (pref >= 720) return 8000000;
          return 4000000;
        })(),
        capLevelToPlayerSize: false,
        maxBufferLength: 60,
        maxMaxBufferLength: 120,
        backBufferLength: 30,
      });
      nhHls.loadSource(${JSON.stringify(proxiedStreamUrl)});
      nhHls.attachMedia(v);
      (function() {
        var preferredHeight = ${safeHeight};
        var conn = navigator.connection;
        if (preferredHeight < 720 || (conn && conn.saveData)) return;
        var stepDownUntil = 0, stallCount = 0, lastStallAt = 0;
        function targetLevel() {
          var levels = nhHls.levels || [];
          var best = -1;
          for (var i = 0; i < levels.length; i++) {
            var h = levels[i].height || 0;
            if (h > 0 && h <= preferredHeight) {
              if (best < 0 || h > (levels[best].height || 0) ||
                  (h === (levels[best].height || 0) && (levels[i].bitrate || 0) > (levels[best].bitrate || 0))) best = i;
            }
          }
          if (best < 0) {
            for (var j = 0; j < levels.length; j++) {
              if (best < 0 || (levels[j].bitrate || 0) > (levels[best].bitrate || 0)) best = j;
            }
          }
          if (Date.now() < stepDownUntil && best > 0) {
            var lower = -1;
            for (var k = 0; k < levels.length; k++) {
              if (k === best) continue;
              if ((levels[k].bitrate || 0) < (levels[best].bitrate || 0) &&
                  (lower < 0 || (levels[k].bitrate || 0) > (levels[lower].bitrate || 0))) lower = k;
            }
            if (lower >= 0) return lower;
          }
          return best;
        }
        function enforce(immediate) {
          try {
            var target = targetLevel();
            if (target < 0 || nhHls.currentLevel === target) return;
            if (immediate) nhHls.currentLevel = target;
            else nhHls.nextLevel = target;
          } catch (e) {}
        }
        nhHls.on(Hls.Events.MANIFEST_PARSED, function() { enforce(true); });
        nhHls.on(Hls.Events.LEVEL_SWITCHED, function() { enforce(false); });
        nhHls.on(Hls.Events.FRAG_LOADED, function() { enforce(false); });
        setInterval(function() { enforce(false); }, 1500);
        v.addEventListener("waiting", function() {
          var now = Date.now();
          stallCount = now - lastStallAt < 30000 ? stallCount + 1 : 1;
          lastStallAt = now;
          if (stallCount < 2) return;
          stallCount = 0;
          stepDownUntil = Date.now() + 45000;
          enforce(true);
        });
      })();
      nhHls.on(Hls.Events.ERROR, function(_e, data) {
        if (data && data.fatal) fail("Stream HLS gagal dimuat di server ini. Mencoba server lain bila tersedia...");
      });
    }
    ${playerShellJs()}
    v.addEventListener("play", () => { lastTime = v.currentTime || 0; lastAdvanceAt = Date.now(); });
    v.addEventListener("seeking", () => { lastTime = v.currentTime || 0; lastAdvanceAt = Date.now(); });
    setInterval(() => {
      if (v.paused || v.ended || reported) return;
      const cur = v.currentTime || 0;
      if (cur > lastTime + 0.25) { lastTime = cur; lastAdvanceAt = Date.now(); return; }
      if (cur < lastTime - 1) { lastTime = cur; lastAdvanceAt = Date.now(); return; }
      if (Date.now() - lastAdvanceAt > 15000) {
        fail("Posisi video tidak maju selama 15 detik di server ini. Mencoba server lain bila tersedia...");
      }
    }, 1000);
  </script>
</body>
</html>`;
}

/**
 * Halaman error yang melaporkan stream-error ke parent agar
 * auto-failover pindah server seketika, bukan spinner 20-25 detik
 * menunggu watchdog embed.
 */
function renderStreamErrorHtml(message: string): string {
  const safe = message.replace(/</g, "&lt;");
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Server gagal</title></head><body style="background:#000;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:16px"><p>${safe}</p><script>try{window.parent.postMessage({type:"stream-error",message:${JSON.stringify(message)}},"*")}catch(e){}</script></body></html>`;
}

function isDirectMediaTarget(url: string): boolean {
  return (
    url.includes("direct-stor.berkasdrive.com") ||
    url.includes("videoplayback") ||
    url.includes("googlevideo.com") ||
    /\.(mp4|m3u8|webm)(\?|$)/i.test(url)
  );
}

/**
 * Main HTTP handler for /api/nimegami-proxy
 */
export async function handleNimegamiStreamProxy(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...getCorsHeaders(request),
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const targetParam = reqUrl.searchParams.get("url");
  if (!targetParam) {
    return new Response(
      JSON.stringify({ error: "MISSING_URL", message: "Parameter 'url' wajib disertakan" }),
      {
        status: 400,
        headers: { "Content-Type": "application/json", ...getCorsHeaders(request) },
      },
    );
  }

  let parsedTarget: URL;
  try {
    // Daftar server lama bisa berisi path relatif Nimegami
    // ("/<slug>/streaming/..."): selesaikan terhadap nimegami.id
    // alih-alih 400 INVALID_URL yang membuat player berputar-putar.
    parsedTarget = assertPublicHttpUrl(new URL(targetParam, "https://nimegami.id").href);
    if (!/^https?:$/.test(parsedTarget.protocol)) throw new Error("bad protocol");
  } catch {
    return new Response(
      JSON.stringify({ error: "INVALID_URL", message: "URL yang diminta tidak valid" }),
      {
        status: 400,
        headers: { "Content-Type": "application/json", ...getCorsHeaders(request) },
      },
    );
  }

  const format = reqUrl.searchParams.get("format");
  const acceptHeader = request.headers.get("accept") || "";

  // If requested as embed player or if browser requests text/html directly
  if (
    format === "embed" ||
    (acceptHeader.includes("text/html") && !reqUrl.searchParams.has("raw"))
  ) {
    // Resolve direct media URL first
    const directUrl = await resolveNimegamiDirectMediaUrl(parsedTarget.toString());
    if (!isDirectMediaTarget(directUrl)) {
      // Embed tidak terurai jadi berkas media (halaman streaming
      // Nimegami timeout / BerkasDrive 403): laporkan gagal agar
      // failover jalan, jangan sajikan embed itu sendiri sebagai
      // src <video> yang hanya berputar-putar.
      return new Response(
        renderStreamErrorHtml("Server ini gagal memutar video. Mencoba server lain bila tersedia..."),
        {
          status: 502,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ...getCorsHeaders(request),
            "Content-Security-Policy": "frame-ancestors *",
            "Cache-Control": "no-store",
          },
        },
      );
    }
    const preferredHeight = Math.min(
      2160,
      Math.max(0, Number(reqUrl.searchParams.get("preferredHeight")) || 0),
    );
    // Manifest HLS lewat stream-proxy agar URI segmen/varian
    // ditulis ulang ke proxy; nimegami-proxy raw menyajikan
    // manifest apa adanya sehingga segmen relatifnya 404.
    const streamProxyUrl = /\.m3u8(\?|$)/i.test(directUrl)
      ? `/api/stream-proxy?url=${encodeURIComponent(directUrl)}&ref=${encodeURIComponent("https://nimegami.id/")}&pv=2`
      : `/api/nimegami-proxy?url=${encodeURIComponent(directUrl)}&raw=1`;
    const html = renderNimegamiBypassPlayerHtml(
      streamProxyUrl,
      parsedTarget.searchParams.get("name") || "Nimegami Stream",
      preferredHeight,
    );

    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...getCorsHeaders(request),
        "Content-Security-Policy": "frame-ancestors *",
        "Cache-Control": "public, max-age=60, must-revalidate",
      },
    });
  }

  // Resolve to direct media URL if target is an embed page
  let effectiveTarget = parsedTarget.toString();
  if (
    effectiveTarget.includes("vsys-srv.berkasdrive.com/hal/streaming") ||
    effectiveTarget.includes("/hal/streaming/") ||
    effectiveTarget.includes("workers-anime.berkasdrive.com") ||
    effectiveTarget.includes("desustream.net") ||
    effectiveTarget.includes("desudrive.com")
  ) {
    effectiveTarget = await resolveNimegamiDirectMediaUrl(effectiveTarget);
  }

  const effectiveParsed = new URL(effectiveTarget);

  // Build security headers required to satisfy target server security checks
  const clientRange = request.headers.get("range");
  const upstreamHeaders: Record<string, string> = {
    "User-Agent": BROWSER_UA,
    Accept: "*/*",
    "Accept-Encoding": "identity", // Essential so upstream won't gzip media and break byte offsets
  };

  if (clientRange) {
    upstreamHeaders["Range"] = clientRange;
  }

  // Security checks: set exact Referer and Origin for Berkasdrive & Nimegami
  if (
    effectiveParsed.hostname.includes("googlevideo.com") ||
    effectiveParsed.hostname.includes("workers-anime")
  ) {
    upstreamHeaders["Referer"] = "https://workers-anime.berkasdrive.com/";
    upstreamHeaders["Origin"] = "https://workers-anime.berkasdrive.com";
  } else if (
    effectiveParsed.hostname.includes("berkasdrive.com") ||
    effectiveParsed.hostname.includes("direct-stor") ||
    effectiveParsed.hostname.includes("vsys-srv")
  ) {
    upstreamHeaders["Referer"] = "https://vsys-srv.berkasdrive.com/";
    upstreamHeaders["Origin"] = "https://vsys-srv.berkasdrive.com";
  } else if (effectiveParsed.hostname.includes("nimegami")) {
    upstreamHeaders["Referer"] = "https://nimegami.id/";
    upstreamHeaders["Origin"] = "https://nimegami.id";
  } else {
    upstreamHeaders["Referer"] = `${effectiveParsed.protocol}//${effectiveParsed.host}/`;
  }

  try {
    const controller = new AbortController();
    // Target non-media (halaman embed/streaming) yang macet jangan
    // menahan spinner 20 detik; media besar tetap diberi 20 detik
    // untuk header pertamanya.
    const timeoutId = setTimeout(
      () => controller.abort(),
      isDirectMediaTarget(effectiveTarget) ? 20000 : 8000,
    );

    const upstreamRes = await fetch(effectiveTarget, {
      method: "GET",
      headers: upstreamHeaders,
      redirect: "follow",
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    // If upstream unexpectedly returned HTML embed page when raw stream was expected, try one more time to parse direct video
    const contentType = upstreamRes.headers.get("content-type") || "";
    if (contentType.includes("text/html") && !effectiveTarget.includes("direct-stor")) {
      const htmlText = await upstreamRes.text();
      const match =
        htmlText.match(/<(?:source|video)[^>]+src=["']([^"']+)["']/i) ||
        htmlText.match(/data-(?:src|video|url)=["']([^"']+)["']/i) ||
        htmlText.match(/videoURL\s*=\s*["']([^"']+)["']/i) ||
        htmlText.match(
          /src=["'](https?:\/\/[^"']*(?:videoplayback|googlevideo|\.mp4|\.m3u8)[^"']*)["']/i,
        ) ||
        htmlText.match(/(https?:\/\/[^"'\s<>]+\.(?:mp4|m3u8)[^"'\s<>]*)/i) ||
        htmlText.match(/(https?:\/\/[^"'\s<>]*videoplayback[^"'\s<>]*)/i);

      if (match?.[1]) {
        const nextUrl = match[1].replace(/&amp;/g, "&");
        const redirectedReq = new Request(
          `${reqUrl.origin}/api/nimegami-proxy?url=${encodeURIComponent(nextUrl)}&raw=1`,
          {
            method: request.method,
            headers: request.headers,
          },
        );
        return handleNimegamiStreamProxy(redirectedReq);
      }

      // Tidak ada video direct: laporkan stream-error agar failover
      // seketika, bukan player palsu dengan embed sebagai src video.
      return new Response(
        renderStreamErrorHtml("Server ini gagal memutar video. Mencoba server lain bila tersedia..."),
        {
          status: 502,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ...getCorsHeaders(request),
            "Content-Security-Policy": "frame-ancestors *",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      return new Response(
        JSON.stringify({
          error: "UPSTREAM_ERROR",
          status: upstreamRes.status,
          message: `Server penyedia streaming menolak koneksi (HTTP ${upstreamRes.status} ${upstreamRes.statusText})`,
        }),
        {
          status: upstreamRes.status >= 400 && upstreamRes.status < 500 ? upstreamRes.status : 502,
          headers: { "Content-Type": "application/json", ...getCorsHeaders(request) },
        },
      );
    }

    // Build client stream response headers
    const responseHeaders = new Headers();
    responseHeaders.set("Content-Type", contentType || "video/mp4");
    responseHeaders.set("Accept-Ranges", "bytes");

    for (const [k, v] of Object.entries(getCorsHeaders(request))) {
      responseHeaders.set(k, v);
    }

    responseHeaders.set("Cache-Control", "public, max-age=14400");

    if (upstreamRes.headers.has("content-range")) {
      responseHeaders.set("Content-Range", upstreamRes.headers.get("content-range")!);
    }
    if (upstreamRes.headers.has("content-length")) {
      responseHeaders.set("Content-Length", upstreamRes.headers.get("content-length")!);
    }
    if (upstreamRes.headers.has("etag")) {
      responseHeaders.set("ETag", upstreamRes.headers.get("etag")!);
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("Nimegami stream proxy error:", error);
    return new Response(
      JSON.stringify({
        error: "PROXY_FETCH_FAILED",
        message:
          error instanceof Error
            ? error.message
            : "Gagal terhubung ke server media Nimegami / BerkasDrive",
      }),
      {
        status: 502,
        headers: { "Content-Type": "application/json", ...getCorsHeaders(request) },
      },
    );
  }
}
