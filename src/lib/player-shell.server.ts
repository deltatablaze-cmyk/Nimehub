/**
 * Shell kontrol bersama untuk player milik kita (clean player +
 * Nimegami bypass): tampilan tombol disamaratakan dengan player
 * native Video.js — satu tombol tengah play/pause 72px gaya sama,
 * control bar bawah (play/pause, seek bar, waktu, volume,
 * fullscreen) gaya/ukuran/posisi sama, tanpa tampilan -10/+10.
 * Perilaku tap sama: tap layar hanya menampilkan/menyembunyikan
 * kontrol, hanya tombol tengah (dan control bar) yang pause/play,
 * double-tap kiri/kanan lompat 10 detik tanpa tampilan tombol.
 *
 * JS shell mengasumsikan `const v` (elemen video) dan fungsi
 * `seekBy(delta)` sudah didefinisikan skrip player pemanggil.
 */

// Pelapor error terpisah: dipasang SEBELUM skrip player utama
// (dan sebelum hls.js) supaya syntax/runtime error di skrip utama
// tetap dilaporkan ke parent <1 dtk untuk failover, bukan layar
// hitam diam. Satu laporan saja per halaman player.
export function playerErrorReporterScript(): string {
  return `<script>
    (function() {
      var sent = false;
      function report(msg) {
        if (sent) return; sent = true;
        try { window.parent.postMessage({ type: "stream-error", message: String(msg || "Player gagal dimuat. Mencoba server lain bila tersedia...") }, "*"); } catch(e) {}
      }
      window.__nhReportPlayerError = report;
      window.addEventListener("error", function(ev) {
        // Error muat sumber daya (poster/favicon) bukan kegagalan player.
        if (ev && ev.target && ev.target !== window && ev.target.tagName && ev.target.tagName !== "SCRIPT") return;
        report("Player server ini gagal dimuat. Mencoba server lain bila tersedia...");
      }, true);
      window.addEventListener("unhandledrejection", function() {
        report("Player server ini gagal dimuat. Mencoba server lain bila tersedia...");
      });
    })();
  </script>`;
}

export function playerShellCss(): string {
  return `
    .nh-shell { position: absolute; inset: 0; z-index: 20; pointer-events: none; }
    .nh-center {
      position: absolute; left: 50%; top: 50%; width: 72px; height: 72px;
      margin: -36px 0 0 -36px; border-radius: 9999px; padding: 0;
      border: 2px solid rgba(255,255,255,.65);
      background: linear-gradient(135deg, rgba(99,102,241,.95), rgba(59,130,246,.92));
      color: #fff; box-shadow: 0 2px 18px rgba(0,0,0,.5);
      backdrop-filter: blur(4px); cursor: pointer; pointer-events: auto;
      transition: transform .12s ease, opacity .35s ease;
    }
    .nh-center:active { transform: scale(.95); }
    .nh-center svg { position: absolute; left: 50%; top: 50%; width: 34px; height: 34px; margin: -17px 0 0 -17px; display: block; }
    .nh-bar {
      position: absolute; left: 0; right: 0; bottom: 0; min-height: 56px;
      display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; padding: 2px 10px 4px;
      background: linear-gradient(transparent, rgba(0,0,0,.82));
      color: #fff; pointer-events: auto; transition: opacity .35s ease;
      font-family: "Nunito Sans", system-ui, sans-serif;
    }
    .nh-bar button {
      width: 44px; height: 44px; flex: 0 0 44px; display: flex;
      align-items: center; justify-content: center; background: none;
      border: 0; color: #fff; cursor: pointer; padding: 0;
    }
    .nh-bar button svg { width: 22px; height: 22px; display: block; }
    /* Tombol perbesar selalu pojok kanan bawah: elemen terakhir bar
       didorong margin otomatis ke tepi kanan, pill/waktu/seek tidak
       menutupinya. Target sentuh 44px dari aturan tombol bar. */
    .nh-bar #nhFs { margin-left: auto; }
    .nh-quality { flex: 0 0 auto; font-size: 11px; font-weight: 700; line-height: 1;
      padding: 5px 9px; border-radius: 9999px; color: #fff; white-space: nowrap;
      background: linear-gradient(135deg, rgba(99,102,241,.85), rgba(59,130,246,.85));
      border: 1px solid rgba(255,255,255,.35); display: none; }
    .nh-time { font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; padding: 0 4px; }
    .nh-seek { order: -1; flex: 1 1 100%; width: 100%; min-width: 100%; margin: 6px 2px 2px; appearance: none; -webkit-appearance: none; height: 6px; border-radius: 3px; background: rgba(255,255,255,.35); outline: none; cursor: pointer; }
    .nh-seek::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; border-radius: 9999px; background: #3b82f6; border: 2px solid #fff; }
    .nh-seek::-moz-range-thumb { width: 14px; height: 14px; border-radius: 9999px; background: #3b82f6; border: 2px solid #fff; }
    .nh-vol { width: 64px; flex: 0 0 64px; appearance: none; -webkit-appearance: none; height: 5px; border-radius: 3px; background: rgba(255,255,255,.35); outline: none; cursor: pointer; }
    .nh-vol::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; border-radius: 9999px; background: #fff; border: 0; }
    .nh-vol::-moz-range-thumb { width: 12px; height: 12px; border-radius: 9999px; background: #fff; border: 0; }
    .nh-hidden { opacity: 0 !important; pointer-events: none !important; }
    /* UI bersih saat pause: kursor ikut hilang bersama kontrol. */
    .nh-ui-clean, .nh-ui-clean * { cursor: none !important; }
    .nh-spin {
      position: absolute; left: 50%; top: 50%; width: 48px; height: 48px;
      margin: -24px 0 0 -24px; border-radius: 9999px; pointer-events: none;
      border: 4px solid rgba(255,255,255,.25); border-top-color: #fff;
      animation: nh-rotate .8s linear infinite; display: none;
    }
    @keyframes nh-rotate { to { transform: rotate(360deg); } }
    @media (max-width: 767px), (pointer: coarse) and (max-width: 1024px) {
      .nh-vol, .nh-vol-btn { display: none !important; }
    }
  `;
}

export function playerShellHtml(): string {
  return `
  <div class="nh-shell" id="nhShell">
    <div class="nh-spin" id="nhSpin" aria-hidden="true"></div>
    <button type="button" class="nh-center" id="nhCenter" aria-label="Putar video"><svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg></button>
    <div class="nh-bar" id="nhBar">
      <button type="button" id="nhPlay" aria-label="Putar atau jeda"><svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg></button>
      <span class="nh-time" id="nhTime">0:00 / 0:00</span>
      <input class="nh-seek" id="nhSeek" type="range" min="0" max="1000" value="0" aria-label="Posisi video">
      <span class="nh-quality" id="nhQuality"></span>
      <button type="button" id="nhVolBtn" class="nh-vol-btn" aria-label="Bisu atau bersuara"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
      <input class="nh-vol" id="nhVol" type="range" min="0" max="100" value="100" aria-label="Volume">
      <button type="button" id="nhFs" aria-label="Layar penuh"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
    </div>
  </div>`;
}

export function playerShellJs(): string {
  return `
    // --- Shell kontrol bersama (tombol sama di semua player kita) ---
    (function() {
      var center = document.getElementById("nhCenter");
      var bar = document.getElementById("nhBar");
      var playBtn = document.getElementById("nhPlay");
      var seek = document.getElementById("nhSeek");
      var timeEl = document.getElementById("nhTime");
      var volBtn = document.getElementById("nhVolBtn");
      var vol = document.getElementById("nhVol");
      var fsBtn = document.getElementById("nhFs");
      var spin = document.getElementById("nhSpin");
      var qualityEl = document.getElementById("nhQuality");
      if (!center || !bar) return;
      var PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';
      var PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>';
      var VOL = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      var MUTE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9l6 6M22 9l-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      var FS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
      var hideTimer = null;
      var controlsVisible = true;
      // Bersih saat pause hanya sesudah pernah memutar: sebelum
      // Play pertama tombol play harus tetap terlihat.
      var hasPlayed = false;
      var PAUSE_FADE_MS = 2500;
      function pauseFadeMs() { return hasPlayed ? PAUSE_FADE_MS : 0; }
      function fmt(t) {
        t = Math.max(0, Math.floor(t || 0));
        var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
        var mm = h > 0 && m < 10 ? "0" + m : String(m);
        var ss = s < 10 ? "0" + s : String(s);
        return (h > 0 ? h + ":" : "") + mm + ":" + ss;
      }
      function render() {
        var paused = v.paused || v.ended;
        var dur = v.duration || 0;
        center.innerHTML = paused ? PLAY : PAUSE;
        center.setAttribute("aria-label", paused ? "Putar video" : "Jeda video");
        center.title = paused ? "Putar" : "Jeda";
        playBtn.title = paused ? "Putar" : "Jeda";
        volBtn.title = v.muted || v.volume === 0 ? "Bersuara" : "Bisu";
        fsBtn.title = "Layar Penuh";
        if (qualityEl) {
          var qh = v.videoHeight || 0;
          qualityEl.textContent = qh > 0 ? qh + "p" : "";
          qualityEl.style.display = qh > 0 ? "inline-block" : "none";
        }
        if (!seeking && dur > 0) {
          var pct = Math.min(100, Math.max(0, (v.currentTime / dur) * 100));
          seek.style.background = "linear-gradient(to right, #6366f1, #3b82f6 " + pct + "%, rgba(255,255,255,.35) " + pct + "%)";
        }
        playBtn.innerHTML = paused ? PLAY : PAUSE;
        volBtn.innerHTML = v.muted || v.volume === 0 ? MUTE : VOL;
        if (document.activeElement !== vol) vol.value = String(Math.round((v.muted ? 0 : v.volume) * 100));
        timeEl.textContent = fmt(v.currentTime) + " / " + fmt(dur);
        if (!seeking && dur > 0) seek.value = String(Math.round((v.currentTime / dur) * 1000));
      }
      function showControls(autoHideMs) {
        controlsVisible = true;
        center.classList.remove("nh-hidden");
        bar.classList.remove("nh-hidden");
        document.documentElement.classList.remove("nh-ui-clean");
        if (hideTimer) clearTimeout(hideTimer);
        if (autoHideMs) {
          hideTimer = setTimeout(function() {
            // Memudar juga saat pause (sesudah pernah memutar)
            // agar frame bersih; ended tetap tampil, dan jangan
            // sembunyi di tengah geser seek.
            if (!v.ended && !seeking && (!v.paused || hasPlayed)) hideControls();
          }, autoHideMs);
        }
        render();
      }
      function hideControls() {
        controlsVisible = false;
        center.classList.add("nh-hidden");
        bar.classList.add("nh-hidden");
        document.documentElement.classList.add("nh-ui-clean");
        if (hideTimer) clearTimeout(hideTimer);
      }
      function togglePlay() {
        if (v.paused || v.ended) {
          var p = v.play(); if (p && p.catch) p.catch(function(){});
          showControls(1200);
        } else {
          v.pause();
          showControls(pauseFadeMs());
        }
        render();
      }
      center.addEventListener("click", function(e) { e.stopPropagation(); togglePlay(); });
      playBtn.addEventListener("click", function(e) { e.stopPropagation(); togglePlay(); });
      volBtn.addEventListener("click", function(e) { e.stopPropagation(); v.muted = !v.muted; render(); showControls(2500); });
      vol.addEventListener("input", function() { v.muted = false; v.volume = Number(vol.value) / 100; render(); });
      fsBtn.innerHTML = FS;
      fsBtn.addEventListener("click", function(e) {
        e.stopPropagation();
        try {
          if (document.fullscreenElement) document.exitFullscreen();
          else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
          else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
        } catch(err) {}
      });
      var seeking = false;
      seek.addEventListener("pointerdown", function() { seeking = true; });
      seek.addEventListener("input", function() {
        var dur = v.duration || 0;
        if (dur > 0) timeEl.textContent = fmt((Number(seek.value) / 1000) * dur) + " / " + fmt(dur);
      });
      seek.addEventListener("change", function() {
        var dur = v.duration || 0;
        if (dur > 0) {
          v.currentTime = (Number(seek.value) / 1000) * dur;
          lastTime = v.currentTime || 0; lastAdvanceAt = Date.now();
        }
        seeking = false;
        showControls(v.paused ? pauseFadeMs() : 2500);
      });
      ["play", "playing", "pause", "ended", "volumechange", "loadedmetadata", "durationchange"].forEach(function(ev) {
        v.addEventListener(ev, function() {
          render();
          if (ev === "playing") hasPlayed = true;
          if (ev === "pause") showControls(pauseFadeMs());
          if (ev === "ended") showControls(0);
          if (ev === "playing" && controlsVisible) showControls(2500);
        });
      });
      v.addEventListener("timeupdate", render);
      v.addEventListener("seeked", function() {
        if (v.paused && hasPlayed && !v.ended) showControls(PAUSE_FADE_MS);
      });
      document.addEventListener("keydown", function(e) {
        if (v.paused && hasPlayed && !v.ended && e.key !== " " && String(e.key).toLowerCase() !== "k") {
          showControls(PAUSE_FADE_MS);
        }
      }, true);
      v.addEventListener("waiting", function() { spin.style.display = "block"; });
      v.addEventListener("playing", function() { spin.style.display = "none"; });
      v.addEventListener("canplay", function() { spin.style.display = "none"; render(); });
      // Tap tunggal di layar hanya menampilkan/menyembunyikan kontrol
      // (tidak pause/play); double-tap ditangani handleTap player.
      window.__nhToggleControls = function() {
        // Tap saat kontrol tampil menyembunyikan (termasuk pause
        // sesudah pernah memutar: frame langsung bersih); tap
        // saat bersih menampilkan lagi lalu memudar sendiri.
        if (controlsVisible && !v.ended && (!v.paused || hasPlayed)) hideControls();
        else showControls(v.ended ? 0 : v.paused ? pauseFadeMs() : 2500);
      };
      // Gerak mouse menampilkan lagi UI yang memudar saat pause
      // (dan yang disembunyikan tap saat memutar), lalu memudar
      // lagi bila tetap pause. Saat memutar normal mouse tidak
      // memunculkan tombol tengah.
      var lastMouseShowAt = 0;
      document.addEventListener("mousemove", function() {
        var now = Date.now();
        if (now - lastMouseShowAt < 200 || v.ended) return;
        if (!controlsVisible || (v.paused && hasPlayed)) {
          lastMouseShowAt = now;
          showControls(v.paused ? pauseFadeMs() : 2500);
        }
      });
      // Interaksi di control bar (seek/volume/fullscreen) menunda
      // fade selama pengguna masih mengutak-atik.
      bar.addEventListener("pointerdown", function() {
        showControls(v.ended ? 0 : v.paused ? pauseFadeMs() : 2500);
      });
      showControls(0);
      render();
    })();
  `;
}
