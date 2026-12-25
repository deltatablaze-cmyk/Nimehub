import { isInternalOrPrivateHost, resolvesToPrivateAddress } from "./stream-proxy.server";
import { decodeStreamUrl } from "./sources/nontonanime.server";
import { playerErrorReporterScript, playerShellCss, playerShellHtml, playerShellJs } from "./player-shell.server";
import { extractBloggerMedia, invalidateBloggerMedia } from "./blogger-media.server";

/**
 * Pemutar HTML5 bersih untuk URL stream langsung. HLS (.m3u8) tidak bisa
 * diputar native oleh Chrome/Firefox ("Unable to play media"), jadi untuk
 * manifest dipakai hls.js; Safari yang mendukung HLS native tetap memakai
 * src langsung. Kegagalan fatal dilaporkan ke parent lewat postMessage
 * {type:"stream-error"} agar auto-failover situs bisa pindah server.
 */
function cleanPlayerHtml(proxiedStreamUrl: string, title: string, posterUrl = "", preferredHeight = 0): string {
  // Paksa angka: interpolasi mentah pernah menghasilkan literal
  // tak valid di skrip inline dan mematikan semua clean player.
  const safeHeight = Math.min(2160, Math.max(0, Math.floor(Number(preferredHeight) || 0)));
  const isHls = /\.m3u8(\?|&|$)/i.test(decodeURIComponent(proxiedStreamUrl));
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${title}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #000; font-family: "Nunito Sans", system-ui, sans-serif; }
    .player-container { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
    ${playerShellCss()}
    video { width: 100%; height: 100%; object-fit: contain; outline: none; }

    #msg { position: absolute; inset: auto 12px 12px 12px; color: #fff; background: rgba(120,20,20,.92);
      border-radius: 10px; padding: 10px 12px; font-size: 13px; text-align: center; display: none; }
  </style>
  ${playerErrorReporterScript()}
  ${isHls ? '<script src="https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js"></script>' : ""}
</head>
<body>
  <div class="player-container">
    <video id="video" autoplay playsinline webkit-playsinline crossorigin="anonymous"${posterUrl ? ` poster="${posterUrl.replace(/"/g, "&quot;")}"` : ""}></video>
    ${playerShellHtml()}
  </div>
  <div id="msg"></div>
  <script>
    const v = document.getElementById("video");
    const src = ${JSON.stringify(proxiedStreamUrl)};
    const isHls = ${isHls ? "true" : "false"};
    let reported = false;
    function fail(message) {
      if (reported) return;
      reported = true;
      const box = document.getElementById("msg");
      box.textContent = message;
      box.style.display = "block";
      try { window.parent.postMessage({ type: "stream-error", message: message }, "*"); } catch(e) {}
    }
    v.addEventListener("ended", () => {
      try { window.parent.postMessage({ type: "nimehub-position", currentTime: v.currentTime || v.duration || 0, duration: v.duration || 0, playing: false, seeked: true }, "*"); } catch(e) {}
      try { window.parent.postMessage({ type: "nimehub-playing-state", playing: false }, "*"); } catch(e) {}
      try { window.parent.postMessage({ type: "ended" }, "*"); } catch(e) {}
    });
    // Sinyal memutar/jeda untuk Screen Wake Lock di halaman induk:
    // layar HP tidak mati saat video jalan, lepas saat pause.
    v.addEventListener("playing", () => {
      try { window.parent.postMessage({ type: "nimehub-playing-state", playing: true }, "*"); } catch(e) {}
    });
    v.addEventListener("pause", () => {
      try { window.parent.postMessage({ type: "nimehub-playing-state", playing: false }, "*"); } catch(e) {}
    });
    // Siap hanya bila durasi nyata sudah diketahui; canplay tanpa
    // durasi (layar hitam 0:00) bukan bukti player siap.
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

    // Watchdog progres: buffer masuk tetapi posisi tidak maju (hitam diam)
    // harus dilaporkan sebagai gagal agar parent bisa failover, bukan diam.
    let lastTime = 0;
    let lastAdvanceAt = Date.now();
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
    v.addEventListener("error", () => {
      if (v.error) fail("Video gagal dimuat di server ini. Mencoba server lain bila tersedia...");
    });
    if (isHls && window.Hls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        // Mulai varian rendah-sedang lalu naik (estimasi awal hls.js
        // sudah konservatif), buffer lebih dalam supaya stall jarang,
        // Tanpa cap ukuran player: varian 1080p harus bisa dicapai
        // walau player di halaman lebih kecil dari 1920px (cap lama
        // membuat HLS tidak pernah naik ke 1080p di laptop/HP).
        // Estimasi awal mengikuti downlink nyata (cap 12 Mbps)
        // agar varian 1080p tercapai; tanpa data koneksi mulai
        // 4 Mbps. ABR tetap turun sendiri bila stall terbukti.
        // preferredHeight dari server terpilih (parameter
        // embed-proxy): laptop >=1080 lantai estimasi 12000000
        // (ambang varian 1080p peak 7,88 Mbps x variance 1,2 =
        // 9,45 Mbps; estimasi lama 4-8 Mbps menetap 360/720p),
        // >=720 lantai 6000000. HP tetap 1500000, saveData 800000.
        // Lantai kualitas ditegakkan eksplisit di bawah (bukan
        // mengandalkan ABR): estimasi awal tinggi agar ambang naik
        // varian 1080p terlampaui juga di HP (upFactor lama 0,7
        // membuat estimasi 10 Mbps tidak lolos ambang naik
        // 11,26 Mbps). Save-Data perangkat menang: estimasi kecil
        // dan lantai tidak dipasang sama sekali.
        abrBandWidthFactor: 0.95,
        abrBandWidthUpFactor: 0.95,
        abrEwmaDefaultEstimate: (() => {
          const conn = navigator.connection;
          if (conn && conn.saveData) return 800000;
          const preferredHeight = ${safeHeight};
          if (preferredHeight >= 1080) return 16000000;
          if (preferredHeight >= 720) return 8000000;
          const dl = conn && conn.downlink;
          if (dl && dl > 0) return Math.min(12000000, Math.max(600000, dl * 1200000));
          return window.innerWidth > 820 ? 4000000 : 1500000;
        })(),
        capLevelToPlayerSize: false,
        maxBufferLength: 60,
        maxMaxBufferLength: 120,
        backBufferLength: 30,
      });
      hls.loadSource(src);
      hls.attachMedia(v);
      // Lantai kualitas clean HLS ditegakkan ULANG, bukan sekali:
      // ABR bebas turun lagi sesudah nextLevel sekali (akar pill
      // 360p). Target = varian tertinggi setinggi preferredHeight
      // (seri: bitrate tertinggi); manifest tanpa RESOLUTION ->
      // target dari bitrate tertinggi. Setiap LEVEL_SWITCHED /
      // FRAG_LOADED / interval yang menemukan level di bawah
      // target menaikkan lagi (currentLevel bila buffer tipis
      // agar segmen berikutnya langsung varian target). Turun
      // hanya stall terbukti berulang, satu tingkat, backoff
      // 45 dtk lalu naik lagi. Save-Data: lantai tidak dipasang.
      (function() {
        var preferredHeight = ${safeHeight};
        var conn = navigator.connection;
        if (preferredHeight < 720 || (conn && conn.saveData)) return;
        var stepDownUntil = 0;
        var stallCount = 0;
        var lastStallAt = 0;
        function bufferedAhead() {
          try {
            var cur = v.currentTime || 0;
            for (var i = 0; i < v.buffered.length; i++) {
              if (v.buffered.start(i) <= cur && cur <= v.buffered.end(i)) {
                return Math.max(0, v.buffered.end(i) - cur);
              }
            }
          } catch (e) {}
          return 0;
        }
        function targetLevel() {
          var levels = hls.levels || [];
          if (levels.length < 1) return -1;
          var best = -1;
          for (var i = 0; i < levels.length; i++) {
            var h = levels[i].height || 0;
            if (h > 0 && h <= preferredHeight) {
              if (best < 0 || h > (levels[best].height || 0) ||
                  (h === (levels[best].height || 0) && (levels[i].bitrate || 0) > (levels[best].bitrate || 0))) best = i;
            }
          }
          if (best < 0) {
            // Tanpa RESOLUTION: bitrate tertinggi adalah varian
            // terbaik yang manifest tawarkan.
            for (var j = 0; j < levels.length; j++) {
              if (best < 0 || (levels[j].bitrate || 0) > (levels[best].bitrate || 0)) best = j;
            }
          }
          if (Date.now() < stepDownUntil && best > 0) {
            // Satu tingkat di bawah target selama backoff stall:
            // tingkat = varian tertinggi di bawah target.
            var lower = -1;
            for (var k = 0; k < levels.length; k++) {
              if (k === best) continue;
              var kh = levels[k].height || 0;
              var bh = levels[best].height || 0;
              var below = bh > 0 ? kh > 0 && kh < bh : (levels[k].bitrate || 0) < (levels[best].bitrate || 0);
              if (below && (lower < 0 || (levels[k].bitrate || 0) > (levels[lower].bitrate || 0))) lower = k;
            }
            if (lower >= 0) return lower;
          }
          return best;
        }
        function enforceFloor(immediate) {
          try {
            if (v.ended) return;
            var target = targetLevel();
            if (target < 0) return;
            var levels = hls.levels || [];
            var current = hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel;
            if (current === target) return;
            var curH = current >= 0 ? (levels[current].height || 0) : 0;
            var tgtH = levels[target].height || 0;
            var below = current < 0 || (tgtH > 0 ? curH < tgtH : (levels[current].bitrate || 0) < (levels[target].bitrate || 0));
            if (!below && Date.now() >= stepDownUntil) return;
            if (immediate || bufferedAhead() < 6) hls.currentLevel = target;
            else hls.nextLevel = target;
          } catch (e) {}
        }
        hls.on(Hls.Events.MANIFEST_PARSED, function() { enforceFloor(true); });
        hls.on(Hls.Events.LEVEL_SWITCHED, function() { enforceFloor(false); });
        hls.on(Hls.Events.FRAG_LOADED, function() { enforceFloor(false); });
        var floorTimer = setInterval(function() { enforceFloor(false); }, 1500);
        v.addEventListener("ended", function() { clearInterval(floorTimer); });
        v.addEventListener("waiting", function() {
          if (bufferedAhead() >= 4) return;
          var now = Date.now();
          stallCount = now - lastStallAt < 30000 ? stallCount + 1 : 1;
          lastStallAt = now;
          if (stallCount < 2) return;
          stallCount = 0;
          // Turun satu tingkat + backoff, lalu lantai naik lagi
          // sendiri sesudah 45 dtk (interval di atas).
          stepDownUntil = Date.now() + 45000;
          enforceFloor(true);
        });
        v.addEventListener("playing", function() {
          if (Date.now() - lastStallAt > 30000) stallCount = 0;
        });
      })();
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data && data.fatal) {
          fail("Stream HLS gagal dimuat di server ini. Mencoba server lain bila tersedia...");
        }
      });
    } else {
      v.src = src;
    }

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
      // Tap tunggal hanya menampilkan/menyembunyikan kontrol shell
      // bersama; pause/play hanya tombol tengah/control bar.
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

    ${playerShellJs()}
    const playPromise = v.play();
    if (playPromise) playPromise.catch(() => { /* autoplay diblokir: user menekan Play */ });
  </script>
</body>
</html>`;
}

function cleanPlayerResponse(proxiedStreamUrl: string, title: string, posterUrl = "", preferredHeight = 0): Response {
  return new Response(cleanPlayerHtml(proxiedStreamUrl, title, posterUrl, preferredHeight), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Content-Security-Policy": "frame-ancestors *",
      "Cache-Control": "public, max-age=60, must-revalidate",
    },
  });
}

/**
 * Blogger video.g (Anoboy/Server 1): iframe langsung Google player
 * memutar, tetapi tidak pernah melaporkan posisi ke halaman induk
 * (lintas-origin tanpa helper), jadi menit terakhir tidak tersimpan
 * dan resume mulai 0:00 — padahal Blogger kini default Sub Indo di
 * mayoritas episode terbaru (sapuan 21 Des 2026: 8/12). Jalur
 * posisi asli: halaman video.g diekstrak di Worker (format
 * googlevideo itag 22/720p atau 18/360p + cookie NID; terbukti
 * Range 206 dengan cookie itu), berkasnya di-stream lewat Worker
 * (URL googlevideo terikat IP peminta halaman + sig, jadi browser
 * user tidak bisa memutar URL hasil ekstraksi Worker secara
 * langsung), dan clean shell kita melaporkan posisi asli +
 * menerima seek-to resume. Tanpa estimator waktu dinding.
 * Bila jalur ini gagal, VideoPlayer jatuh ke iframe Blogger
 * langsung sekali sebelum failover (memutar tanpa resume).
 */
export async function handleBloggerProxyRequest(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);
  const targetUrl = reqUrl.searchParams.get("url") || "";
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return new Response("Invalid url", { status: 400 });
  }
  if (
    !/(^|\.)blogger\.com$/i.test(parsed.hostname) ||
    !/\/video\.g$/i.test(parsed.pathname)
  ) {
    return new Response("Restricted host", { status: 403 });
  }
  if (reqUrl.searchParams.get("raw") !== "1") {
    const preferredHeight = Math.min(2160, Math.max(0, Number(reqUrl.searchParams.get("preferredHeight")) || 0));
    return cleanPlayerResponse(
      `/api/blogger-proxy?url=${encodeURIComponent(targetUrl)}&raw=1`,
      "Player",
      "",
      preferredHeight,
    );
  }
  const range = request.headers.get("range") || "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { media } = await extractBloggerMedia(targetUrl);
      if (!media) break;
      const upstream = await fetch(media.mediaUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Referer: "https://www.blogger.com/",
          ...(media.cookie ? { Cookie: media.cookie } : {}),
          ...(range ? { Range: range } : {}),
        },
        signal: AbortSignal.timeout(20000),
      });
      if (upstream.status === 403 && attempt === 0) {
        // URL googlevideo terikat IP/sig: ekstrak ulang sekali
        // dengan halaman + cookie segar sebelum menyerah.
        invalidateBloggerMedia(targetUrl);
        continue;
      }
      if (!upstream.ok && upstream.status !== 206) {
        return new Response("Blogger media unavailable", { status: 502 });
      }
      const headers = new Headers();
      for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
        const v = upstream.headers.get(h);
        if (v) headers.set(h, v);
      }
      if (!headers.has("content-type")) headers.set("content-type", "video/mp4");
      headers.set("Access-Control-Allow-Origin", "*");
      headers.set("Cache-Control", "no-store");
      return new Response(upstream.body, { status: upstream.status, headers });
    } catch {
      if (attempt === 0) {
        invalidateBloggerMedia(targetUrl);
        continue;
      }
    }
  }
  return new Response("Blogger media unavailable", { status: 502 });
}

/**
 * Unpacker untuk skrip p.a.c.k.e.r (eval(function(p,a,c,k,e,d){...}))
 * yang dipakai player vkspeed untuk menyembunyikan konfigurasi JWPlayer,
 * termasuk daftar sumber MP4 aslinya.
 */
function unpackPackedScript(html: string): string {
  const match = html.match(
    /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)\)\)/,
  );
  if (!match) return "";
  let payload = match[1].replace(/\\'/g, "'");
  const radix = Number(match[2]);
  let count = Number(match[3]);
  const words = match[4].split("|");
  const digits = "0123456789abcdefghijklmnopqrstuvwxyz";
  const encode = (n: number): string => {
    if (n === 0) return "0";
    let out = "";
    while (n > 0) {
      out = digits[n % radix] + out;
      n = Math.floor(n / radix);
    }
    return out;
  };
  while (count > 0) {
    count -= 1;
    if (words[count]) {
      payload = payload.replace(
        new RegExp(`\\b${encode(count)}\\b`, "g"),
        words[count].replace(/\$/g, "$$$$"),
      );
    }
  }
  return payload;
}

/**
 * vkspeed: iframe langsung memang lolos whitelist domain dengan
 * no-referrer, tetapi JWPlayer-nya memasang overlay iklan yang
 * mem-pause video pada play pertama (tombol skip hitung mundur di atas
 * kotak iklan kosong) sehingga di dalam halaman video tidak pernah
 * jalan. Sumber aslinya MP4 polos di sto.vkcdn5.com yang melayani
 * Range request lewat stream-proxy kita dengan Referer vkspeed.com,
 * jadi ekstrak sumbernya dan putar native tanpa iklan sama sekali.
 */
async function handleVkspeedEmbed(targetUrl: string, preferredHeight = 0): Promise<Response | null> {
  const headers: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
  };
  // Tanpa Referer halaman embed dilayani penuh; Referer domain kita
  // (dan bahkan vkspeed.com sendiri) dibalas "restricted". Bila cara
  // pertama ditolak, coba Referer samehadaku.io yang masuk whitelist.
  let html = "";
  for (const referer of ["", "https://samehadaku.io/"]) {
    try {
      const upstream = await fetch(targetUrl, {
        headers: referer ? { ...headers, Referer: referer } : headers,
        signal: AbortSignal.timeout(8000),
      });
      const text = await upstream.text();
      if (text.length > 500 && !text.includes("Video embed restricted")) {
        html = text;
        break;
      }
    } catch {
      // coba cara berikutnya
    }
  }
  if (!html) return null;

  const unpacked = unpackPackedScript(html);
  const haystack = `${unpacked}\n${html}`;
  const sources: { url: string; quality: number }[] = [];
  for (const m of haystack.matchAll(
    /file\s*:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']\s*,\s*label\s*:\s*["'](\d+)p["']/gi,
  )) {
    sources.push({ url: m[1], quality: Number(m[2]) });
  }
  if (sources.length === 0) {
    for (const m of haystack.matchAll(/https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*/gi)) {
      sources.push({ url: m[0], quality: 0 });
    }
  }
  if (sources.length === 0) return null;
  sources.sort((a, b) => b.quality - a.quality);
  const poster = haystack.match(/image\s*:\s*["'](https?:\/\/[^"']+\.jpg[^"']*)["']/i)?.[1] || "";
  const proxiedStreamUrl = `/api/stream-proxy?url=${encodeURIComponent(sources[0].url)}&ref=${encodeURIComponent("https://vkspeed.com/")}&pv=2`;
  const response = cleanPlayerResponse(proxiedStreamUrl, "Player", poster, preferredHeight);
  // Path MP4 vkspeed mengandung token yang berputar antar-fetch,
  // jadi halaman pemutarnya jangan di-cache agar token selalu segar.
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function handleEmbedProxyRequest(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);
  const targetUrl = reqUrl.searchParams.get("url") || "";
  const referer = reqUrl.searchParams.get("ref") || "";
  const preferredHeight = Math.min(
    2160,
    Math.max(0, Number(reqUrl.searchParams.get("preferredHeight")) || 0),
  );

  if (!targetUrl) {
    return new Response("Missing target url parameter", { status: 400 });
  }

  // Preflight CORS untuk API embed raw (TryEmbed bootstrap POST dengan
  // header kustom + credentials include dari origin opaque "null"):
  // tanpa ini browser memblokir fetch-nya sebelum sampai ke proxy.
  if (request.method === "OPTIONS" && reqUrl.searchParams.get("raw") === "1") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":
          request.headers.get("access-control-request-headers") ||
          "Content-Type, X-TryEmbed-Bootstrap, X-TryEmbed-Pow, X-TryEmbed-Env, X-Embed-Nonce",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return new Response("Invalid protocol", { status: 400 });
    }
    if (
      isInternalOrPrivateHost(parsed.hostname) ||
      (await resolvesToPrivateAddress(parsed.hostname))
    ) {
      return new Response("Restricted host", { status: 403 });
    }

    // Special handling for YoreDesu / Blogger / NontonAnime stream URLs: render clean HTML5 bypass player
    const decodedDirect = decodeStreamUrl(targetUrl);
    if (decodedDirect) {
      const proxiedStreamUrl = `/api/stream-proxy?url=${encodeURIComponent(decodedDirect)}&ref=${encodeURIComponent(referer || "https://nontonanime.id/")}&pv=2`;
      return cleanPlayerResponse(proxiedStreamUrl, "Player", "", preferredHeight);
    }

    // vkspeed: ekstrak MP4 asli dan putar native (lihat handleVkspeedEmbed)
    if (parsed.hostname === "vkspeed.com" || parsed.hostname.endsWith(".vkspeed.com")) {
      const clean = await handleVkspeedEmbed(targetUrl, preferredHeight);
      if (clean) return clean;
    }

    const effectiveReferer =
      referer ||
      (parsed.hostname.includes("megaplay") || parsed.hostname.includes("aniwatch")
        ? "https://aniwatch.cx/"
        : `${parsed.origin}/`);

    const isRawApi = reqUrl.searchParams.get("raw") === "1";
    const forwardHeaders: Record<string, string> = {};
    if (isRawApi) {
      for (const h of [
        "content-type",
        "x-tryembed-bootstrap",
        "x-tryembed-pow",
        "x-tryembed-env",
        "x-embed-nonce",
      ]) {
        const v = request.headers.get(h);
        if (v) forwardHeaders[h] = v;
      }
    }
    const upstream = await fetch(targetUrl, {
      method: isRawApi ? request.method : "GET",
      body:
        isRawApi && request.method !== "GET" && request.method !== "HEAD"
          ? await request.arrayBuffer()
          : undefined,
      headers: {
        ...forwardHeaders,
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Referer: effectiveReferer,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
        // raw=1 dipakai helper pemutar MegaPlay untuk mengambil
        // getSources lewat proxy kita (CORS preflight ke megaplay.buzz
        // gagal dari origin kita); endpoint itu hanya melayani AJAX.
        ...(reqUrl.searchParams.get("raw") === "1"
          ? { "X-Requested-With": "XMLHttpRequest" }
          : {}),
      },
      signal: AbortSignal.timeout(8000),
    });

    const contentType = upstream.headers.get("content-type") || "text/html";
    if (!contentType.includes("text/html")) {
      // Chunk JS VidNest (Next.js) memuat detektor sandbox di chunk
      // halaman yang sama dengan player-nya, jadi chunk tidak bisa
      // dibuang utuh seperti app.main.js MegaPlay. Chunk itu diarahkan
      // lewat proxy ini (lihat rewrite script src di bawah) dan fungsi
      // penampil pesan "Please Disable Sandbox" dinetralkan di sini;
      // URL popunder iklannya (hai8g/chiripaethenes) juga dimatikan.
      if (
        parsed.hostname.includes("vidnest.fun") &&
        (/javascript|ecmascript/.test(contentType) || parsed.pathname.endsWith(".js"))
      ) {
        let js = await upstream.text();
        js = js
          .replace(
            /([A-Za-z_$][\w$]*\s*=\s*\(\)\s*=>\s*\{)document\.body\.innerHTML='[^']*Please Disable Sandbox[^']*';?\}/g,
            "$1}",
          )
          .replace(/https:\/\/hai8g\.com[^"'\s]*/g, "about:blank")
          .replace(/https:\/\/bb\.chiripaethenes\.com[^"'\s]*/g, "about:blank");
        return new Response(js, {
          status: upstream.status,
          headers: {
            "Content-Type": contentType,
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }
      const buffer = await upstream.arrayBuffer();
      return new Response(buffer, {
        status: upstream.status,
        headers: {
          "Content-Type": contentType,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control":
            reqUrl.searchParams.get("raw") === "1" ? "no-store" : "public, max-age=3600",
        },
      });
    }

    let html = await upstream.text();

    // Upstream embed membalas error (404/403/410/5xx, mis. player
    // mirror kotakanimeid.link): jangan sajikan halaman errornya
    // sebagai player — iframe termuat cepat sehingga watchdog muat
    // tidak pernah terpicu dan user menatap spinner/halaman 404.
    // Laporkan stream-error seketika agar failover pindah server.
    if (!upstream.ok && !isRawApi) {
      const errorHtml = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Server gagal</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#fff;font-family:"Nunito Sans",system-ui,sans-serif;text-align:center;padding:20px}</style></head><body><div><h3>Server ini tidak tersedia</h3><p style="color:#ccc;margin-top:8px">Mencoba server lain bila tersedia...</p></div><script>try{window.parent.postMessage({type:"stream-error",message:"Server embed membalas HTTP ${upstream.status}. Mencoba server lain bila tersedia..."},"*")}catch(e){}</script></body></html>`;
      return new Response(errorHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Content-Security-Policy": "frame-ancestors *",
          "Cache-Control": "no-store",
        },
      });
    }

    // Special handling for BerkasDrive / Nimegami: render clean HTML5 bypass player
    if (parsed.hostname.includes("berkasdrive.com") || parsed.hostname.includes("nimegami")) {
      const match =
        html.match(/data-(?:src|video|url)=["']([^"']+)["']/i) ||
        html.match(/<(?:source|video)[^>]+src=["']([^"']+\.(?:mp4|m3u8)[^"']*)["']/i) ||
        html.match(/(https?:\/\/[^"'\s<>]+\.mp4[^"'\s<>]*)/i);

      const mediaUrl = match?.[1] || targetUrl;
      const proxiedStreamUrl = `/api/nimegami-proxy?url=${encodeURIComponent(mediaUrl)}&raw=1`;
      return cleanPlayerResponse(proxiedStreamUrl, "Nimegami Player Bypass", "", preferredHeight);
    }

    // Special handling for Aniwatch episode page: extract the clean player stream if present.
    // Halaman episode Aniwatch saat ini membawa JSON data-mq-watch
    // ({"ep":1,"token":"<base64 epId:hash>","al":<anilistId>,...});
    // pola lama currentHianimeEpId/anilistId sudah hilang. Tanpa parsing
    // ini cabang ini jatuh ke penyajian HTML penuh di bawah dan pemutar
    // menampilkan seluruh situs Aniwatch di dalam iframe.
    if (parsed.hostname.includes("aniwatch.cx") && parsed.pathname.includes("/episode/")) {
      let epId = "";
      let anilistId: string | undefined;
      let epNumMatch =
        (parsed.pathname.match(/-(\d+)-/) ?? parsed.pathname.match(/-(\d+)$/))?.[1] ?? "1";

      const mqMatch = html.match(/data-mq-watch="([^"]+)"/);
      if (mqMatch?.[1]) {
        try {
          const mq = JSON.parse(
            mqMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"),
          ) as { ep?: number; token?: string; al?: number };
          if (mq.al) anilistId = String(mq.al);
          if (mq.ep) epNumMatch = String(mq.ep);
          if (mq.token) {
            const decoded = Buffer.from(
              mq.token.replace(/-/g, "+").replace(/_/g, "/"),
              "base64",
            )
              .toString("utf8")
              .split(":")[0];
            if (decoded && /^\d+$/.test(decoded)) epId = decoded;
          }
        } catch {
          // abaikan JSON rusak, lanjut ke pola lama
        }
      }

      if (!epId) {
        const hianimeMatch = html.match(/currentHianimeEpId\s*=\s*['"]([^'"]+)['"]/);
        if (hianimeMatch?.[1]) {
          try {
            const decoded = Buffer.from(
              hianimeMatch[1].replace(/-/g, "+").replace(/_/g, "/"),
              "base64",
            )
              .toString("utf8")
              .split(":")[0];
            if (decoded && /^\d+$/.test(decoded)) epId = decoded;
          } catch {
            // ignore token decode error
          }
        }
      }
      if (!anilistId) {
        anilistId = html.match(/anilistId\s*=\s*(\d+)/)?.[1];
      }

      const playerUrl = epId
        ? `https://megaplay.buzz/stream/s-2/${epId}/sub`
        : anilistId
          ? `https://vidnest.fun/anime/${anilistId}/${epNumMatch}/sub`
          : null;

      if (!playerUrl) {
        // Jangan pernah sajikan halaman situs Aniwatch utuh sebagai
        // "pemutar". Laporkan gagal ke parent agar auto-failover jalan.
        const errorHtml = `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Player tidak tersedia</title>
<style>*{margin:0;box-sizing:border-box}body{height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#fff;font-family:"Nunito Sans",system-ui,sans-serif;padding:20px;text-align:center}</style>
</head><body><div><h3>Server ini tidak menyediakan player</h3>
<p style="margin-top:8px;color:#ccc">Mencoba server lain bila tersedia...</p></div>
<script>try{window.parent.postMessage({type:"stream-error",message:"Server Aniwatch tidak menyediakan player untuk episode ini"},"*")}catch(e){}</script>
</body></html>`;
        return new Response(errorHtml, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
            "Content-Security-Policy": "frame-ancestors *",
            "Cache-Control": "no-store",
          },
        });
      }

      if (playerUrl && !reqUrl.searchParams.has("raw")) {
        // Player sejati (MegaPlay/VidNest) jangan di-iframe langsung
        // dengan sandbox: detektor sandbox MegaPlay memblokirnya.
        // Arahkan ke embed-proxy kita sendiri, yang membuang detektor
        // + iklan; sandbox frame anak tanpa allow-same-origin/popups.
        const proxiedPlayerUrl = `/api/embed-proxy?bypass_host=1&url=${encodeURIComponent(playerUrl)}${preferredHeight ? `&preferredHeight=${preferredHeight}` : ""}`;
        const cleanPlayerHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Aniwatch Player Bypass</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #000; }
    iframe { width: 100%; height: 100%; border: 0; display: block; }
  </style>
</head>
<body>
  <iframe
    id="nhChild"
    src="${proxiedPlayerUrl}"
    allowfullscreen
    allow="autoplay; encrypted-media; fullscreen; screen-wake-lock"
    sandbox="allow-scripts allow-presentation allow-pointer-lock allow-orientation-lock"
    referrerpolicy="origin"
  ></iframe>
  <script>
    // Fullscreen dari frame anak di HP langsung landscape.
    document.addEventListener('fullscreenchange', function() {
      try {
        if (document.fullscreenElement) {
          if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && screen.orientation && screen.orientation.lock) {
            var lp = screen.orientation.lock('landscape');
            if (lp && lp.catch) lp.catch(function(){});
          }
        } else if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch(e) {}
    });
    // Relay dua arah: PLAYER_READY/stream-error/posisi dari frame anak
    // ke parent situs (yang hanya memercayai iframe langsungnya), dan
    // perintah pintasan/resume dari parent ke frame anak. Sebelumnya
    // perintah parent ikut dipantulkan balik ke parent sehingga
    // shortcut/resume tidak pernah sampai ke player Bypass.
    var child = document.getElementById('nhChild');
    window.addEventListener('message', function(ev) {
      var d = ev.data;
      try {
        if (d && d.type === 'nimehub-player-command' && ev.source === window.parent) {
          if (child && child.contentWindow) child.contentWindow.postMessage(d, '*');
        } else if (child && ev.source === child.contentWindow) {
          window.parent.postMessage(d, '*');
        }
      } catch(e) {}
    });
    // Fokus di dokumen luar (bukan iframe anak): teruskan pintasan.
    document.addEventListener('keydown', function(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var t = e.target;
      if (t && t.closest && t.closest("textarea, select, [contenteditable]")) return;
      if (t && t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|submit|reset)$/i.test(t.type || 'text')) return;
      var k = e.key, lower = String(k).toLowerCase(), cmd = null;
      var digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code || '');
      if (k === ' ' || k === 'Spacebar' || e.code === 'Space' || lower === 'k') { if (!e.repeat) cmd = { action: 'toggle' }; }
      else if (k === 'ArrowRight' || lower === 'l') cmd = { action: 'seek', delta: 10 };
      else if (k === 'ArrowLeft' || lower === 'j') cmd = { action: 'seek', delta: -10 };
      else if (k === 'ArrowUp') cmd = { action: 'volume', delta: 0.1 };
      else if (k === 'ArrowDown') cmd = { action: 'volume', delta: -0.1 };
      else if (lower === 'm') { if (!e.repeat) cmd = { action: 'mute' }; }
      else if (lower === 'f') { if (!e.repeat) cmd = { action: 'fullscreen' }; }
      else if (digit) cmd = { action: 'percent', percent: Number(digit[1]) / 10 };
      if (!cmd) return;
      e.preventDefault(); e.stopPropagation();
      try { if (child && child.contentWindow) child.contentWindow.postMessage(Object.assign({ type: 'nimehub-player-command' }, cmd), '*'); } catch(err) {}
    }, true);
  </script>
</body>
</html>`;
        return new Response(cleanPlayerHtml, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
            "Content-Security-Policy": "frame-ancestors *",
            "Cache-Control": "public, max-age=60, must-revalidate",
          },
        });
      }
    }

    // 1. Inject base tag so relative URLs (/lib/..., /images/...) resolve to target origin
    const baseTag = `<base href="${parsed.origin}/">`;
    if (html.includes("<head")) {
      html = html.replace(/<head[^>]*>/i, `$&${baseTag}`);
    } else {
      html = baseTag + html;
    }

    // 2. Remove all frame-busting scripts (top !== self, window.top, top.location)
    // Hanya skrip yang benar-benar menavigasi frame atas yang dibuang.
    // Pola lama yang juga mencocokkan window.top menghapus script
    // bootstrap TryEmbed (cek sandbox-nya memakai window.top===window),
    // sehingga flag TRYEMBED_SANDBOX_PLAYBACK_ENABLED dan payload-nya
    // hilang dan player menampilkan "Sandbox Detected".
    // Script frame-busting TIDAK dibuang utuh: pola Abyss
    // if (top !== self) { top.location = ... } else { initPlayer() }
    // membuat penghapusan script/blok if ikut menghapus
    // inisialisasi player cabang else. Kondisinya saja yang
    // dinetralkan jadi if (false) sehingga cabang else (player)
    // tetap jalan, dan penugasan top.location di bawah dibuang.
    html = html.replace(
      /if\s*\(\s*(?:window\.)?top\s*!==?\s*(?:window\.)?self\s*\)/gi,
      "if (false)",
    );
    html = html.replace(
      /if\s*\(\s*(?:window\.)?self\s*!==?\s*(?:window\.)?top\s*\)/gi,
      "if (false)",
    );
    html = html.replace(/window\.top\.location(?:\.href)?\s*=\s*[^;]+;/gi, "");
    html = html.replace(/top\.location(?:\.href)?\s*=\s*[^;]+;/gi, "");

    // 3. Buang detektor sandbox + pemuat iklan MegaPlay. Keduanya ada
    // di /lib/app.main.js eksternal (SandboxDetector yang memblokir
    // iframe tersandbox apa pun + addScriptDynamically nekostream),
    // jadi menghapus teks pesannya saja tidak cukup — skripnya yang
    // dibuang. Player sejati ada di e1-player/jw_player/newclient.
    html = html.replace(
      /<script[^>]+src=["'][^"']*(?:\/lib\/app\.main\.js|statlytic\.net)[^"']*["'][^>]*>\s*<\/script>/gi,
      "",
    );
    html = html.replace(
      /const n="Opss! Sandboxed our player is not allowed[^;]+;/gi,
      'const n="";',
    );
    // TryEmbed: izinkan pemutaran tersandbox dan matikan iklannya
    // lewat flag bawaannya sendiri.
    html = html
      .replace(/TRYEMBED_SANDBOX_PLAYBACK_ENABLED\s*=\s*false/g, "TRYEMBED_SANDBOX_PLAYBACK_ENABLED=true")
      .replace(/TRYEMBED_ADS_ENABLED\s*=\s*true/g, "TRYEMBED_ADS_ENABLED=false");

    // 3a. VidNest: arahkan chunk JS Next.js lewat embed-proxy raw agar
    // detektor sandbox + popunder di chunk halaman bisa dinetralkan
    // server-side (lihat cabang non-HTML di atas). CSS/font tetap
    // langsung dari host asalnya.
    if (parsed.hostname.includes("vidnest.fun")) {
      html = html.replace(
        /(<script[^>]+src=["'])([^"']+\.js(?:\?[^"']*)?)(["'])/gi,
        (m, pre: string, src: string, post: string) => {
          try {
            const abs = new URL(src, `${parsed.origin}/`);
            if (!abs.hostname.includes("vidnest.fun")) return m;
            // Absolut ke origin kita: <base href> host embed membuat
            // URL relatif /api/... terselesaikan ke vidnest.fun (404).
            return `${pre}${reqUrl.origin}/api/embed-proxy?bypass_host=1&raw=1&url=${encodeURIComponent(abs.href)}${post}`;
          } catch {
            return m;
          }
        },
      );
    }

    // 3b. Buang skrip iklan/popunder yang dikenal dan meta-refresh
    // redirect dari HTML embed hasil proxy. MegaPlay terbukti memuat
    // nekostream.site/mt/3p.js -> llvpn.com/tag.min.js (popunder);
    // host sejenis tidak punya alasan sah di dalam pemutar.
    html = html.replace(
      /<script[^>]+src=["'][^"']*(?:nekostream\.site|llvpn\.com|adsterra|propellerads|monetag|hilltopads|clickadu|exoclick|juicyads|trafficjunky|popads|popcash)[^"']*["'][^>]*>\s*<\/script>/gi,
      "",
    );
    html = html.replace(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*>/gi, "");

    // 4. Helper anti-popup + shim + rewrite XHR, disuntik sebelum skrip
    // player mana pun jalan:
    // - window.open dikunci, klik tautan _blank/_top dicegah.
    // - localStorage/sessionStorage di-shim in-memory: iframe hasil
    //   proxy ber-origin opaque (sandbox tanpa allow-same-origin),
    //   akses storage aslinya melempar SecurityError dan mematikan
    //   player MegaPlay sebelum sempat memutar.
    // - Khusus MegaPlay/TryEmbed: XHR/fetch getSources diarahkan ke
    //   embed-proxy raw kita (preflight CORS ke megaplay.buzz gagal
    //   dari origin kita), dan XHR/fetch stream lain (manifest,
    //   segmen, subtitle) ke stream-proxy kita dengan Referer host
    //   embed — CDN segmen membalas 403 untuk Referer selain itu.
    // - Error eksplisit player dilaporkan ke parent seketika lewat
    //   postMessage stream-error agar auto-failover cepat, bukan
    //   menunggu watchdog.
    const isSandboxDetectorHost = /megaplay\.buzz|tryembed\.us\.cc|vidnest\.fun/i.test(
      parsed.hostname,
    );
    const helperScript = `
<script>
  try {
    Object.defineProperty(document, 'referrer', {
      get: function() { return ${JSON.stringify(effectiveReferer)}; },
      configurable: true
    });
  } catch(e) {}
  try {
    Object.defineProperty(window, 'open', {
      value: function() { return null; },
      writable: false,
      configurable: false
    });
  } catch(e) {}
  try {
    ['pushState', 'replaceState'].forEach(function(k) {
      var orig = history[k].bind(history);
      history[k] = function() { try { return orig.apply(null, arguments); } catch(e) {} };
    });
  } catch(e) {}
  (function() {
    function mem() {
      var m = {};
      return {
        getItem: function(k) { return k in m ? m[k] : null; },
        setItem: function(k, v) { m[k] = String(v); },
        removeItem: function(k) { delete m[k]; },
        clear: function() { m = {}; },
        key: function(i) { return Object.keys(m)[i] || null; },
        get length() { return Object.keys(m).length; }
      };
    }
    ['localStorage', 'sessionStorage'].forEach(function(n) {
      try { void window[n]; } catch(e) {
        try { Object.defineProperty(window, n, { value: mem(), configurable: true }); } catch(_) {}
      }
    });
  })();
  (function() {
    // Tombol disamaratakan sejauh player embed mengizinkan: ikon
    // skip/rewind host disembunyikan (tidak ada tampilan -10/+10),
    // tombol tengah kita gaya sama dengan player native muncul
    // setelah video siap (klik pertama host tidak dicegat), tap
    // tunggal sesudah siap hanya menampilkan/menyembunyikan tombol
    // tengah, double-tap lompat 10 detik tanpa tampilan. Control
    // bar bawah tetap milik host (JW/Video.js) dengan ikon skip
    // disembunyikan.
    try {
      var nhStyle = document.createElement('style');
      nhStyle.textContent = [
        '.jw-icon-rewind,.jw-icon-forward,.vjs-skip-backward-10,.vjs-skip-forward-10,.vjs-skip-backward,.vjs-skip-forward{display:none!important}',
        '.jw-display-icon-container,.vjs-big-play-button{opacity:0!important;pointer-events:none!important}',
        '#nhCenter{position:fixed;left:50%;top:50%;width:72px;height:72px;margin:-36px 0 0 -36px;border-radius:9999px;padding:0;border:2px solid rgba(255,255,255,.45);background:linear-gradient(135deg,rgba(99,102,241,.95),rgba(59,130,246,.92));color:#fff;box-shadow:0 2px 18px rgba(0,0,0,.5);backdrop-filter:blur(4px);cursor:pointer;z-index:2147483000;transition:transform .12s ease,opacity .2s ease}',
        '.jw-controlbar,.vjs-control-bar{background:linear-gradient(transparent,rgba(0,0,0,.82))!important;font-family:"Nunito Sans",system-ui,sans-serif!important}',
        // Tombol perbesar host (JW/Video.js/Plyr) selalu pojok kanan
        // bawah: didorong margin otomatis jadi elemen paling kanan
        // control bar, target sentuh minimal 44px.
        '.jw-controlbar .jw-icon-fullscreen,.vjs-control-bar .vjs-fullscreen-control,.plyr__controls [data-plyr="fullscreen"]{margin-left:auto!important;order:99!important;min-width:44px!important;min-height:44px!important}',
        '.jw-progress,.vjs-play-progress{background:linear-gradient(to right,#6366f1,#3b82f6)!important}',
        '.jw-knob,.vjs-play-progress:before{color:#fff!important}',
        '#nhCenter:active{transform:scale(.95)}',
        '#nhCenter svg{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;display:block}',
        '#nhCenter.nh-hidden{opacity:0!important;pointer-events:none!important}',
        // Bersih saat pause: control bar host (JW/Video.js/Plyr)
        // ikut memudar bersama tombol tengah kita.
        '.jw-controlbar,.vjs-control-bar,.plyr__controls{transition:opacity .35s ease,visibility .35s ease!important}',
        '.nh-ui-clean .jw-controlbar,.nh-ui-clean .vjs-control-bar,.nh-ui-clean .plyr__controls{opacity:0!important;visibility:hidden!important;pointer-events:none!important}',
        '.nh-ui-clean,.nh-ui-clean *{cursor:none!important}'
      ].join('');
      (document.head || document.documentElement).appendChild(nhStyle);
    } catch(e) {}
    var nhCenter = null, nhCenterReady = false, nhHideTimer = null, nhHasPlayed = false;
    var NH_PAUSE_FADE_MS = 2500;
    function nhPauseFadeMs() { return nhHasPlayed ? NH_PAUSE_FADE_MS : 0; }
    var NH_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';
    var NH_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>';
    function nhRender() {
      var v = vid(); if (!nhCenter || !v) return;
      nhCenter.innerHTML = v.paused || v.ended ? NH_PLAY : NH_PAUSE; nhCenter.title = v.paused || v.ended ? 'Putar' : 'Jeda'; nhCenter.setAttribute('aria-label', v.paused || v.ended ? 'Putar video' : 'Jeda video');
    }
    function nhHide() {
      if (nhCenter) nhCenter.classList.add('nh-hidden');
      document.documentElement.classList.add('nh-ui-clean');
      if (nhHideTimer) clearTimeout(nhHideTimer);
    }
    function nhShow(ms) {
      if (!nhCenter) return;
      nhCenter.classList.remove('nh-hidden');
      document.documentElement.classList.remove('nh-ui-clean');
      nhRender();
      if (nhHideTimer) clearTimeout(nhHideTimer);
      if (ms) nhHideTimer = setTimeout(function() {
        // Memudar juga saat pause sesudah pernah memutar (frame
        // bersih); ended tetap tampil.
        var v = vid(); if (v && !v.ended && (!v.paused || nhHasPlayed)) nhHide();
      }, ms);
    }
    function nhEnsureCenter() {
      var v = vid(); if (!v || nhCenter) return;
      if (!(v.readyState >= 2 || v.currentTime > 0)) return;
      nhCenter = document.createElement('button');
      nhCenter.type = 'button'; nhCenter.id = 'nhCenter';
      nhCenter.setAttribute('aria-label', 'Putar atau jeda video'); nhCenter.title = 'Putar';
      nhCenter.addEventListener('click', function(ev) {
        ev.preventDefault(); ev.stopPropagation();
        var vv = vid(); if (!vv) return;
        if (vv.paused || vv.ended) { var pp = vv.play(); if (pp && pp.catch) pp.catch(function(){}); nhShow(1200); }
        else { vv.pause(); nhShow(nhPauseFadeMs()); }
        nhRender();
      }, true);
      (document.body || document.documentElement).appendChild(nhCenter);
      nhCenterReady = true;
      nhShow(v.paused ? 0 : 2500);
    }
    document.addEventListener('canplay', nhEnsureCenter, true);
    document.addEventListener('playing', function() { nhHasPlayed = true; nhEnsureCenter(); if (nhCenter && !nhCenter.classList.contains('nh-hidden')) nhShow(2500); nhRender(); }, true);
    document.addEventListener('pause', function() { nhEnsureCenter(); nhShow(nhPauseFadeMs()); }, true);
    document.addEventListener('ended', function() { nhEnsureCenter(); nhShow(0); }, true);
    document.addEventListener('seeked', function() { var v = vid(); if (v && v.paused && nhHasPlayed && !v.ended) nhShow(NH_PAUSE_FADE_MS); }, true);
    // Gerak mouse menampilkan lagi UI yang memudar saat pause,
    // lalu memudar lagi bila tetap pause.
    var nhLastMouseShowAt = 0;
    document.addEventListener('mousemove', function() {
      var now = Date.now();
      if (now - nhLastMouseShowAt < 200) return;
      var v = vid();
      if (!v || v.ended || !nhCenter) return;
      if (v.paused && nhHasPlayed) { nhLastMouseShowAt = now; nhShow(NH_PAUSE_FADE_MS); }
    }, true);
    var nhPoll = setInterval(function() { nhEnsureCenter(); if (nhCenterReady) clearInterval(nhPoll); }, 1000);
    setTimeout(function() { clearInterval(nhPoll); }, 60000);
    // Double-tap/double-click kiri-kanan = lompat 10 detik +
    // pintasan keyboard + perintah postMessage dari halaman watch.
    // Jendela 500ms + akumulasi (3x tap kanan = +20), capture agar
    // tap kedua tidak kalah oleh toggle play player embed.
    var lastTapAt = 0, lastTapSide = null, wasPlaying = false, tapAccum = 0;
    function vid() { return document.querySelector('video'); }
    // Sinyal memutar/jeda untuk Screen Wake Lock di halaman induk.
    // Capture phase menangkap event media yang tidak bubble, termasuk
    // video yang dibuat player embed belakangan.
    var lastPlayingState = null;
    function reportPlayingState(playing) {
      if (lastPlayingState === playing) return;
      lastPlayingState = playing;
      try { window.parent.postMessage({ type: 'nimehub-playing-state', playing: playing }, '*'); } catch(e) {}
    }
    document.addEventListener('playing', function() { reportPlayingState(true); }, true);
    document.addEventListener('pause', function() { reportPlayingState(false); }, true);
    document.addEventListener('ended', function() { reportPlayingState(false); }, true);
    // Laporan posisi asli ke induk (capture: menangkap video yang
    // dibuat player embed belakangan): detik terakhir tersimpan di
    // riwayat, resume otomatis saat dibuka lagi. Embed yang tidak
    // pernah membuat <video> terjangkau tidak melaporkan apa pun.
    var lastPosReportAt = 0;
    function reportPos(v, seeked) {
      if (!v) return;
      try {
        window.parent.postMessage({
          type: 'nimehub-position',
          currentTime: v.currentTime || 0,
          duration: v.duration || 0,
          playing: !v.paused && !v.ended,
          seeked: !!seeked,
          videoHeight: v.videoHeight || 0,
          videoWidth: v.videoWidth || 0
        }, '*');
      } catch(e) {}
    }
    document.addEventListener('timeupdate', function(ev) {
      var now = Date.now();
      if (now - lastPosReportAt < 2000) return;
      lastPosReportAt = now;
      reportPos(ev.target, false);
    }, true);
    document.addEventListener('pause', function(ev) { reportPos(ev.target, false); }, true);
    document.addEventListener('seeked', function(ev) { reportPos(ev.target, true); }, true);
    document.addEventListener('ended', function(ev) { reportPos(ev.target, true); }, true);
    window.addEventListener('pagehide', function() { reportPos(vid(), false); });
    // Resume seek-to dari induk: diterapkan saat video/metadata siap,
    // dicoba lagi terbatas karena player embed bisa membuat ulang
    // elemen video atau mengulang posisi saat play pertama.
    var pendingResume = 0, pendingResumeUntil = 0, resumeApplying = false;
    function applyResume() {
      if (!pendingResume || Date.now() > pendingResumeUntil) { pendingResume = 0; return; }
      var v = vid(); if (!v) return;
      var dur = v.duration || 0;
      if (dur > 0 && (dur - pendingResume < 30 || pendingResume / dur > 0.95)) { pendingResume = 0; return; }
      if (v.readyState >= 1 && Math.abs((v.currentTime || 0) - pendingResume) > 3) {
        resumeApplying = true;
        try { v.currentTime = pendingResume; } catch(e) {}
        setTimeout(function() { resumeApplying = false; }, 800);
      }
      if (Math.abs((v.currentTime || 0) - pendingResume) <= 3) pendingResume = 0;
    }
    document.addEventListener('loadedmetadata', applyResume, true);
    document.addEventListener('canplay', applyResume, true);
    document.addEventListener('playing', applyResume, true);
    function seekBy(delta) {
      var v = vid(); if (!v) return;
      var dur = v.duration || 0, cur = v.currentTime || 0;
      try { v.currentTime = Math.min(dur > 0 ? Math.max(0, dur - 0.5) : cur + delta, Math.max(0, cur + delta)); } catch(e) {}
    }
    function playerCommand(cmd) {
      if (!cmd) return;
      if (cmd.action === 'seek-to') {
        var t = Number(cmd.time) || 0;
        if (t > 5) { pendingResume = t; pendingResumeUntil = Date.now() + 30000; applyResume(); }
        return;
      }
      var v = vid(); if (!v) return;
      if (cmd.action === 'toggle') { if (v.paused) { var pp = v.play(); if (pp && pp.catch) pp.catch(function(){}); } else v.pause(); }
      else if (cmd.action === 'seek') { seekBy(cmd.delta || 0); }
      else if (cmd.action === 'volume') { v.muted = false; v.volume = Math.min(1, Math.max(0, (v.volume || 0) + (cmd.delta || 0))); }
      else if (cmd.action === 'mute') { v.muted = !v.muted; }
      else if (cmd.action === 'seek-to') { var t = Number(cmd.time) || 0; if (t > 5) { pendingResume = t; pendingResumeUntil = Date.now() + 30000; applyResume(); } }
      else if (cmd.action === 'percent') { var d = v.duration || 0; if (d > 0) { try { v.currentTime = d * (cmd.percent || 0); } catch(e) {} } }
      else if (cmd.action === 'fullscreen') {
        try {
          if (document.fullscreenElement) document.exitFullscreen();
          else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
          else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
        } catch(e) {}
      }
    }
    // Fullscreen di HP langsung landscape, keluar kembali normal.
    document.addEventListener('fullscreenchange', function() {
      try {
        if (document.fullscreenElement) {
          if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && screen.orientation && screen.orientation.lock) {
            var lp = screen.orientation.lock('landscape');
            if (lp && lp.catch) lp.catch(function(){});
          }
        } else if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch(e) {}
    });
    window.addEventListener('message', function(e) {
      var d = e.data;
      if (d && d.type === 'nimehub-player-command') playerCommand(d);
    });
    document.addEventListener('keydown', function(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var t = e.target;
      if (t && t.closest && t.closest("textarea, select, [contenteditable]")) return;
      if (t && t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|submit|reset)$/i.test(t.type || 'text')) return;
      var k = e.key, lower = String(k).toLowerCase(), cmd = null;
      var digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code || '');
      if (k === ' ' || k === 'Spacebar' || e.code === 'Space' || lower === 'k') { if (!e.repeat) cmd = { action: 'toggle' }; }
      else if (k === 'ArrowRight' || lower === 'l') cmd = { action: 'seek', delta: 10 };
      else if (k === 'ArrowLeft' || lower === 'j') cmd = { action: 'seek', delta: -10 };
      else if (k === 'ArrowUp') cmd = { action: 'volume', delta: 0.1 };
      else if (k === 'ArrowDown') cmd = { action: 'volume', delta: -0.1 };
      else if (lower === 'm') { if (!e.repeat) cmd = { action: 'mute' }; }
      else if (lower === 'f') { if (!e.repeat) cmd = { action: 'fullscreen' }; }
      else if (digit) cmd = { action: 'percent', percent: Number(digit[1]) / 10 };
      else if (/^[0-9]$/.test(k)) cmd = { action: 'percent', percent: Number(k) / 10 };
      if (!cmd) return;
      e.preventDefault(); e.stopPropagation();
      playerCommand(cmd);
      var vv = vid();
      if (cmd.action !== 'toggle' && vv && vv.paused && nhHasPlayed && !vv.ended) nhShow(NH_PAUSE_FADE_MS);
    }, true);
    function handleTap(clientX, clientY, target) {
      var v = vid();
      if (!v) return false;
      if (target && target.closest && target.closest('button, a, .jw-controlbar, .vjs-control-bar, #nhCenter')) return false;
      var r = v.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom - 64) return false;
      var side = clientX - r.left < r.width / 2 ? 'left' : 'right';
      var now = Date.now();
      if (lastTapSide === side && now - lastTapAt < 500) {
        tapAccum += side === 'right' ? 10 : -10;
        seekBy(side === 'right' ? 10 : -10);
        if (wasPlaying && v.paused) { var pp = v.play(); if (pp && pp.catch) pp.catch(function(){}); }
        else if (!wasPlaying && !v.paused) v.pause();
        lastTapAt = now;
        return true;
      }
      lastTapAt = now; lastTapSide = side; tapAccum = 0; wasPlaying = !v.paused;
      // Sesudah video siap, tap tunggal hanya menampilkan/
      // menyembunyikan tombol tengah kita (tidak pause/play).
      // Sebelum siap, klik pertama dibiarkan ke player host.
      if (nhCenterReady && nhCenter) {
        if (!nhCenter.classList.contains('nh-hidden') && !v.ended && (!v.paused || nhHasPlayed)) nhHide();
        else nhShow(v.ended ? 0 : v.paused ? nhPauseFadeMs() : 2500);
        return true;
      }
      return false;
    }
    document.addEventListener('touchend', function(ev) {
      var t = ev.changedTouches && ev.changedTouches[0];
      if (!t) return;
      if (handleTap(t.clientX, t.clientY, ev.target)) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, { passive: false, capture: true });
    document.addEventListener('dblclick', function(ev) {
      var v = vid(); if (!v) return;
      var target = ev.target;
      if (target && target.closest && target.closest('button, a, .jw-controlbar, .vjs-control-bar, #nhCenter')) return;
      var r = v.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY > r.bottom - 64) return;
      var side = ev.clientX - r.left < r.width / 2 ? 'left' : 'right';
      var now = Date.now();
      tapAccum = lastTapSide === side && now - lastTapAt < 900 ? tapAccum + (side === 'right' ? 10 : -10) : (side === 'right' ? 10 : -10);
      lastTapSide = side; lastTapAt = now;
      seekBy(side === 'right' ? 10 : -10);
      ev.preventDefault(); ev.stopPropagation();
    }, true);
  })();
  document.addEventListener('click', function(ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[target="_blank"], a[target="_top"], a[target="_parent"]') : null;
    if (a) { ev.preventDefault(); ev.stopPropagation(); }
  }, true);
  ${
    isSandboxDetectorHost
      ? `(function() {
    var ownOrigin = ${JSON.stringify(reqUrl.origin)};
    var embedReferer = ${JSON.stringify(`${parsed.origin}/`)};
    function rw(u) {
      try {
        var x = new URL(u, location.href);
        if (x.hostname === 'megaplay.buzz' && /getSources/.test(x.pathname)) {
          return ownOrigin + '/api/embed-proxy?bypass_host=1&raw=1&url=' + encodeURIComponent(x.href);
        }
        if (x.hostname === 'tryembed.us.cc' && x.pathname.indexOf('/api/') === 0) {
          return ownOrigin + '/api/embed-proxy?bypass_host=1&raw=1&url=' + encodeURIComponent(x.href);
        }
        if (
          x.protocol.indexOf('http') === 0 &&
          x.origin !== ownOrigin &&
          !/google|gstatic|plausible|jwpltx|promox\.vidnest\.fun|upcloud\.animanga\.fun|api\.ani\.zip|anixtv\.pro|cloudflareinsights|tryembed\.us\.cc/.test(x.hostname)
        ) {
          // Token master.m3u8 MegaPlay membuat CDN men-tarpit
          // permintaan dari IP Cloudflare Worker (hang >30 detik,
          // terbukti), sedangkan master yang sama tanpa token
          // dilayani normal lewat proxy dengan Referer megaplay.
          if (/\\.m3u8$/i.test(x.pathname)) x.searchParams.delete('token');
          return ownOrigin + '/api/stream-proxy?pv=2&ref=' + encodeURIComponent(embedReferer) + '&url=' + encodeURIComponent(x.href);
        }
      } catch(e) {}
      return u;
    }
    var xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(m, u) {
      var method = String(m || 'GET').toUpperCase();
      return xo.apply(this, [m, method === 'GET' || method === 'HEAD' ? rw(String(u)) : u].concat([].slice.call(arguments, 2)));
    };
    if (window.fetch) {
      var f = window.fetch;
      window.fetch = function(a, b) {
        var method = String((b && b.method) || (a && a.method) || 'GET').toUpperCase();
        var rawUrl = typeof a === 'string' ? a : a && a.url;
        if (method === 'GET' || method === 'HEAD' || String(rawUrl || '').indexOf('tryembed.us.cc/api/') !== -1) {
          if (typeof a === 'string') a = rw(a);
          else if (a && a.url) { var r = rw(a.url); if (r !== a.url) a = new Request(r, a); }
        }
        return f.call(this, a, b);
      };
    }
  })();`
      : ""
  }
  (function() {
    var reported = false;
    function check() {
      if (reported || !document.body) return;
      var t = document.body.innerText || '';
      if (/Sandboxed our player|Sandbox Detected|Please Disable Sandbox|disable sandbox|Unable to load video|Playback failed|Playback error|Try a VPN|ISP may be blocking|Error Code:\\s*\\d+|No video source available|Video source.*(?:not available|unavailable)|This video is unavailable|Failed to load (?:video|stream|media)|Application error: a client-side exception|UPSTREAM_ERROR|FAILED TO FETCH/i.test(t)) {
        reported = true;
        try {
          window.parent.postMessage(
            { type: 'stream-error', message: 'Player server ini gagal memutar video. Mencoba server lain bila tersedia...' },
            '*'
          );
        } catch(e) {}
      }
    }
    try {
      new MutationObserver(check).observe(document.documentElement, {
        childList: true, subtree: true, characterData: true
      });
    } catch(e) {}
    document.addEventListener('DOMContentLoaded', check);
    // Sebagian player mengganti teks error tanpa mutasi yang tertangkap
    // observer (mis. overlay JWPlayer MegaPlay "Playback failed ...
    // Error Code: 233429" saat segmen CDN membalas 429): poll singkat
    // 90 detik pertama supaya failover tetap hitungan detik.
    var poll = setInterval(check, 750);
    setTimeout(function() { clearInterval(poll); }, 90000);
    check();
    // Sinyal hidup untuk watchdog parent + deteksi macet: video yang
    // siap/bergerak melaporkan player-ready; video berdurasi yang
    // readyState-nya 0 terus selama 20 detik (segmen 429/macet)
    // dilaporkan gagal agar failover lanjut, tidak berhenti di sini.
    var readySent = false;
    var stuckSince = 0;
    var vpollStart = Date.now();
    var vpoll = setInterval(function() {
      var v = document.querySelector('video');
      if (!v) {
        if (!reported && Date.now() - vpollStart > 12000 && /LOADING/i.test(document.body ? document.body.innerText || '' : '')) {
          reported = true;
          try {
            window.parent.postMessage(
              { type: 'stream-error', message: 'Player server ini macet di loading. Mencoba server lain bila tersedia...' },
              '*'
            );
          } catch(e) {}
          clearInterval(vpoll);
        }
        return;
      }
      if (!readySent && v.duration > 0 && (v.readyState >= 2 || v.currentTime > 0)) {
        readySent = true;
        try { window.parent.postMessage({ type: 'player-ready', duration: v.duration || 0 }, '*'); } catch(e) {}
      }
      if (reported || readySent) { clearInterval(vpoll); return; }
      if (v.duration > 0 && v.readyState === 0) {
        if (!stuckSince) stuckSince = Date.now();
        else if (Date.now() - stuckSince > 10000) {
          reported = true;
          try {
            window.parent.postMessage(
              { type: 'stream-error', message: 'Video server ini macet sebelum memutar. Mencoba server lain bila tersedia...' },
              '*'
            );
          } catch(e) {}
          clearInterval(vpoll);
        }
      } else {
        stuckSince = 0;
      }
    }, 1000);
    setTimeout(function() { clearInterval(vpoll); }, 120000);
  })();
  (function() {
    // Lantai kualitas embed generik: preferredHeight server terpilih
    // diteruskan ke helper (dulu hilang di sini). Terapkan ke player
    // host bila API-nya terekspos: JWPlayer (getQualityLevels /
    // setCurrentQuality), Video.js/VHS (representations: matikan di
    // bawah lantai lalu toggle target agar fastQualityChange jalan),
    // hls.js terekspos (window.hls dkk). Embed langsung lintas-origin
    // tidak lewat sini dan tidak diklaim terkunci (grupnya Auto).
    // Save-Data perangkat menang atas lantai. Tinggi asli dilaporkan
    // ke induk lewat nimehub-position (videoHeight).
    var NH_PREFERRED_HEIGHT = ${Math.min(2160, Math.max(0, Math.floor(Number(preferredHeight) || 0)))};
    if (NH_PREFERRED_HEIGHT < 720) return;
    try {
      var nhConn = navigator.connection;
      if (nhConn && nhConn.saveData) return;
    } catch (e) {}
    var nhStepDownUntil = 0, nhStallCount = 0, nhLastStallAt = 0;
    function nhBufferedAhead(v) {
      try {
        var cur = v.currentTime || 0;
        for (var i = 0; i < v.buffered.length; i++) {
          if (v.buffered.start(i) <= cur && cur <= v.buffered.end(i)) return Math.max(0, v.buffered.end(i) - cur);
        }
      } catch (e) {}
      return 0;
    }
    function nhTargetHeight() {
      return Date.now() < nhStepDownUntil && NH_PREFERRED_HEIGHT >= 1080 ? 720 : NH_PREFERRED_HEIGHT;
    }
    function nhApplyJw() {
      try {
        if (typeof window.jwplayer !== 'function') return false;
        var jw = window.jwplayer();
        if (!jw || !jw.getQualityLevels || !jw.setCurrentQuality) return false;
        var levels = jw.getQualityLevels() || [];
        var target = -1, targetH = 0;
        for (var i = 0; i < levels.length; i++) {
          var h = Number(levels[i].height) || Number(String(levels[i].label || '').match(/(\d{3,4})/)?.[1]) || 0;
          if (h > 0 && h <= nhTargetHeight() && h >= targetH) { target = i; targetH = h; }
        }
        if (target >= 0 && jw.getCurrentQuality && jw.getCurrentQuality() !== target) {
          jw.setCurrentQuality(target);
        }
        return levels.length > 0;
      } catch (e) { return false; }
    }
    function nhApplyVideoJs() {
      try {
        var vjs = window.videojs;
        if (!vjs || !vjs.getPlayers) return false;
        var players = vjs.getPlayers() || {};
        var applied = false;
        Object.keys(players).forEach(function(key) {
          var player = players[key];
          if (!player || !player.tech) return;
          var tech = player.tech({ IWillNotUseThisInPlugins: true });
          var reps = tech && tech.vhs && tech.vhs.representations ? tech.vhs.representations() : [];
          if (!reps || reps.length < 2) return;
          var withH = reps.filter(function(r) { return (r.height || 0) > 0; });
          var pool = withH.length ? withH : reps;
          var target = null;
          pool.forEach(function(r) {
            var h = r.height || 0;
            if (withH.length && h > nhTargetHeight()) return;
            if (!target || h > (target.height || 0) || (h === (target.height || 0) && (r.bandwidth || 0) > (target.bandwidth || 0))) target = r;
          });
          if (!target) return;
          var floor = target.height || 0;
          reps.forEach(function(r) {
            var below = floor > 0 ? (r.height || 0) > 0 && (r.height || 0) < floor : (r.bandwidth || 0) < (target.bandwidth || 0);
            if (below && r.enabled()) r.enabled(false);
            if (!below && r !== target && !r.enabled()) r.enabled(true);
          });
          var v = document.querySelector('video');
          if (v && floor > 0 && (v.videoHeight || 0) < floor) {
            // Toggle target memicu fastQualityChange VHS; disable
            // saja tidak pernah menaikkan varian aktif.
            target.enabled(false); target.enabled(true);
          }
          applied = true;
        });
        return applied;
      } catch (e) { return false; }
    }
    function nhApplyHls() {
      try {
        var candidates = [window.hls, window.HlsPlayer, window.hlsPlayer, window.player && window.player.hls];
        for (var c = 0; c < candidates.length; c++) {
          var hls = candidates[c];
          if (!hls || !hls.levels || !hls.levels.length) continue;
          var target = -1;
          for (var i = 0; i < hls.levels.length; i++) {
            var h = hls.levels[i].height || 0;
            if (h > 0 && h <= nhTargetHeight()) {
              if (target < 0 || h > (hls.levels[target].height || 0) ||
                  (h === (hls.levels[target].height || 0) && (hls.levels[i].bitrate || 0) > (hls.levels[target].bitrate || 0))) target = i;
            }
          }
          if (target < 0) {
            for (var j = 0; j < hls.levels.length; j++) {
              if (target < 0 || (hls.levels[j].bitrate || 0) > (hls.levels[target].bitrate || 0)) target = j;
            }
          }
          if (target >= 0 && hls.currentLevel !== target) hls.currentLevel = target;
          return true;
        }
      } catch (e) {}
      return false;
    }
    function nhEnforce() { nhApplyJw(); nhApplyVideoJs(); nhApplyHls(); }
    var nhTimer = setInterval(nhEnforce, 2000);
    setTimeout(function() { clearInterval(nhTimer); }, 10 * 60 * 1000);
    document.addEventListener('loadedmetadata', nhEnforce, true);
    document.addEventListener('playing', nhEnforce, true);
    document.addEventListener('waiting', function(ev) {
      var v = ev.target;
      if (!v || nhBufferedAhead(v) >= 4) return;
      var now = Date.now();
      nhStallCount = now - nhLastStallAt < 30000 ? nhStallCount + 1 : 1;
      nhLastStallAt = now;
      if (nhStallCount < 2) return;
      nhStallCount = 0;
      nhStepDownUntil = Date.now() + 45000;
      nhEnforce();
    }, true);
  })();
</script>
`;
    // Halaman tanpa penanda player sama sekali (bukan video/iframe/
    // JWPlayer/Video.js/HLS/player JS): ini halaman error/situs utuh,
    // bukan pemutar. Laporkan gagal seketika, jangan spinner.
    if (
      !isRawApi &&
      !/<video|<iframe|jwplayer|videojs|hls\.js|megaplay|tryembed|vidnest|player|\.m3u8|\.mp4/i.test(html)
    ) {
      const errorHtml = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Server gagal</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#fff;font-family:"Nunito Sans",system-ui,sans-serif;text-align:center;padding:20px}</style></head><body><div><h3>Server ini tidak menyediakan player</h3><p style="color:#ccc;margin-top:8px">Mencoba server lain bila tersedia...</p></div><script>try{window.parent.postMessage({type:"stream-error",message:"Server embed tidak menyediakan player. Mencoba server lain bila tersedia..."},"*")}catch(e){}</script></body></html>`;
      return new Response(errorHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Content-Security-Policy": "frame-ancestors *",
          "Cache-Control": "no-store",
        },
      });
    }

    html = html.replace(/<head[^>]*>/i, `$&${helperScript}`);

    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Content-Security-Policy": "frame-ancestors *",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    // Timeout/jaringan ke host embed: halaman error + stream-error
    // agar failover seketika, bukan 502 polos yang membuat spinner.
    return new Response(
      `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Server gagal</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#fff;font-family:"Nunito Sans",system-ui,sans-serif;text-align:center;padding:20px}</style></head><body><div><h3>Gagal memuat embed video</h3><p style="color:#ccc;margin-top:8px">Mencoba server lain bila tersedia...</p></div><script>try{window.parent.postMessage({type:"stream-error",message:"Server embed tidak merespons. Mencoba server lain bila tersedia..."},"*")}catch(e){}</script></body></html>`,
      {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Content-Security-Policy": "frame-ancestors *",
          "Cache-Control": "no-store",
        },
      },
    );
  }
}
