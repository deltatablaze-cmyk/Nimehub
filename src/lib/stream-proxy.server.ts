/**
 * High-performance, zero-buffering Streaming Proxy & Stream Inspector.
 *
 * Features:
 * - RFC 7233 HTTP Range Request forwarding (seek, pause, resume for large files)
 * - Zero in-memory buffering (streams chunk-by-chunk via ReadableStream)
 * - SSRF protection (blocks localhost and private cloud IP ranges)
 * - Transparent CORS headers so HTML5 / Video.js can play without cross-origin blocks
 * - Provider-compliant stream inspection (detects MP4 vs HLS vs Embed vs MEGA)
 */

import { backgroundRefresh } from "./request-context.server";

// Cache tepi (Cloudflare Cache API) untuk segmen/manifest HLS yang
// immutable: segmen yang sama tidak menghantam upstream berulang dari
// IP Worker (penyebab 429 CDN MegaPlay), penonton berikutnya dilayani
// dari cache colo yang sama. Respons error tidak pernah di-cache.
type EdgeCache = {
  match: (req: Request) => Promise<Response | undefined>;
  put: (req: Request, res: Response) => Promise<void>;
};
function edgeCache(): EdgeCache | null {
  try {
    return ((globalThis as { caches?: { default?: EdgeCache } }).caches?.default ?? null);
  } catch {
    return null;
  }
}
function isCacheableStreamTarget(parsed: URL): boolean {
  return (
    /\.(?:m3u8|ts|dts|m4s|vtt|srt|ass)(?:\?|$)/i.test(parsed.pathname) ||
    /\/key(?:\/|\?|$)/i.test(parsed.pathname)
  );
}
function streamCacheRequest(reqUrl: URL, parsed: URL, referer: string): Request {
  const key = new URL("https://nimehub-stream-cache.internal/v1");
  key.searchParams.set("origin", reqUrl.origin);
  key.searchParams.set("url", parsed.toString());
  key.searchParams.set("ref", referer);
  return new Request(key.toString());
}
function scheduleStreamCachePut(key: Request, response: Response, ttlSec: number): void {
  const cache = edgeCache();
  if (!cache) return;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", `public, max-age=${ttlSec}`);
  headers.delete("X-Nimehub-Cache");
  const stored = new Response(response.body, { status: response.status, headers });
  backgroundRefresh(cache.put(key, stored).catch(() => undefined));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Cache API tepi tidak menyimpan apa pun di subdomain workers.dev
// (terbukti: MISS berulang di colo yang sama), jadi segmen/manifest
// juga disimpan di memori isolate: permintaan segmen yang sama dari
// penonton berikutnya di isolate yang sama tidak menghantam upstream
// lagi. Batas total 48 MB, entri tertua dibuang.
interface MemEntry {
  body: ArrayBuffer | string;
  headers: [string, string][];
  expires: number;
  size: number;
}
const memCache = new Map<string, MemEntry>();
let memCacheBytes = 0;
const MEM_CACHE_MAX = 48 * 1024 * 1024;
function memCacheGet(key: string): MemEntry | undefined {
  const hit = memCache.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) {
    memCache.delete(key);
    memCacheBytes -= hit.size;
    return undefined;
  }
  memCache.delete(key);
  memCache.set(key, hit);
  return hit;
}
function memCachePut(
  key: string,
  body: ArrayBuffer | string,
  headers: Headers,
  ttlMs: number,
): void {
  const size = typeof body === "string" ? body.length : body.byteLength;
  if (size > 16 * 1024 * 1024) return;
  const old = memCache.get(key);
  if (old) {
    memCache.delete(key);
    memCacheBytes -= old.size;
  }
  while (memCacheBytes + size > MEM_CACHE_MAX && memCache.size > 0) {
    const oldestKey = memCache.keys().next().value as string;
    const oldest = memCache.get(oldestKey);
    if (!oldest) break;
    memCache.delete(oldestKey);
    memCacheBytes -= oldest.size;
  }
  const storedHeaders = [...headers.entries()].filter(
    ([k]) => k.toLowerCase() !== "x-nimehub-cache",
  );
  memCache.set(key, { body, headers: storedHeaders, expires: Date.now() + ttlMs, size });
  memCacheBytes += size;
}

export function isInternalOrPrivateHost(hostname: string): boolean {
  const lower = hostname
    .toLowerCase()
    .trim()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::" ||
    lower === "::1" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "metadata.google.internal" ||
    lower === "instance-data"
  ) {
    return true;
  }
  // IPv6 loopback, link-local, unique-local, multicast, dan IPv4-mapped (::ffff:a.b.c.d)
  if (lower.includes(":")) {
    if (
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("ff")
    ) {
      return true;
    }
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isInternalOrPrivateHost(mapped[1]);
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(lower)) return true;
    return false;
  }
  // IPv4: 0/8, 10/8, 100.64/10 (CGNAT), 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, multicast dan reserved
  const ipv4Match = lower.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const b0 = parseInt(ipv4Match[1] ?? "0", 10);
    const b1 = parseInt(ipv4Match[2] ?? "0", 10);
    const b2 = parseInt(ipv4Match[3] ?? "0", 10);
    if (b0 === 0 || b0 === 10 || b0 === 127) return true;
    if (b0 === 100 && b1 >= 64 && b1 <= 127) return true;
    if (b0 === 169 && b1 === 254) return true;
    if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
    if (b0 === 192 && b1 === 0 && b2 === 0) return true;
    if (b0 === 192 && b1 === 168) return true;
    if (b0 === 198 && (b1 === 18 || b1 === 19)) return true;
    if (b0 >= 224) return true;
  }
  return false;
}

/**
 * Cek lanjutan: nama domain yang MENGARAH ke IP privat (misalnya domain buatan penyerang
 * yang A record-nya 127.0.0.1) lolos dari pemeriksaan teks di atas, jadi hasil DNS dicek juga.
 * Bila DNS tidak tersedia di runtime (misalnya edge), pemeriksaan ini dilewati.
 */
export async function resolvesToPrivateAddress(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (/^[\d.]+$/.test(host) || host.includes(":")) return false;
  try {
    const dns = await import("node:dns/promises");
    const records = await dns.lookup(host, { all: true });
    return records.some((r) => isInternalOrPrivateHost(r.address));
  } catch {
    return false;
  }
}

/** Header CORS lengkap untuk pemutar media Video.js, HTML5 video, dan cross-origin iframe */
export function corsOrigin(request?: Request): Record<string, string> {
  // Hanya origin sendiri / iframe tersandbox (Origin: null); jangan
  // pantulkan origin arbitrer dengan credentials (proxy terbuka).
  const origin = request?.headers.get("origin");
  const allowed = !origin || origin === "null" || /^https:\/\/(www\.)?nimehub\.my\.id$/.test(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? (origin ?? "*") : "https://nimehub.my.id",
    Vary: "Origin",
  };
}

function isAllowedPort(port: string): boolean {
  if (!port) return true; // default 80 or 443
  const p = parseInt(port, 10);
  return p === 80 || p === 443 || p === 8080 || p === 8443 || p === 8888;
}

export function isDirectMediaExtension(url: string): boolean {
  return /\.(mp4|m3u8|webm|mkv|mov)(\?|$)/i.test(url);
}

export function isMegaUrl(url: string): boolean {
  return /mega\.(nz|io)\/(embed|file)\//i.test(url);
}

function parseRefererParam(raw: string | null): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Referer yang wajib dikirim ke upstream. Beberapa host (mis. BunnyCDN
 * vz-*.b-cdn.net milik NontonAnime) membalas 403 text/html bila Referer
 * tidak ada/salah, jadi stream-proxy dan stream-check harus memakai
 * aturan yang sama persis.
 */
function effectiveRefererFor(parsedTarget: URL, customReferer: URL | null): string {
  const host = parsedTarget.hostname;
  // Berkas YourUpload (vidcache.net) hanya melayani Range dengan
  // Referer yourupload.com; aturan host ini menang atas ref klien
  // agar jalur mana pun (extract, probe, putar) konsisten.
  if (host === "vidcache.net" || host.endsWith(".vidcache.net")) {
    return "https://www.yourupload.com/";
  }
  if (customReferer) return customReferer.href;
  if (host.includes("odcloud") || host.includes("desustream")) {
    return "https://otakudesu.cloud/";
  }
  if (
    host.includes("berkasdrive.com") ||
    host.includes("direct-stor") ||
    host.includes("vsys-srv")
  ) {
    return "https://vsys-srv.berkasdrive.com/";
  }
  if (host.includes("nimegami")) return "https://nimegami.id/";
  if (
    host.includes("storage.animekita.org") ||
    host.includes("animekita.org") ||
    host.includes("nontonanime") ||
    host.endsWith(".b-cdn.net")
  ) {
    return "https://nontonanime.id/";
  }
  return `${parsedTarget.protocol}//${parsedTarget.host}/`;
}

/**
 * Handles GET /api/stream-proxy?url=...&ref=...
 */
export async function handleStreamProxyRequest(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);
  const customReferer = parseRefererParam(reqUrl.searchParams.get("ref"));

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...corsOrigin(request),
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, Content-Type, Accept, Origin, User-Agent",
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
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  let parsedTarget: URL;
  try {
    parsedTarget = new URL(targetParam);
  } catch {
    return new Response(
      JSON.stringify({ error: "INVALID_URL", message: "URL yang diminta tidak valid" }),
      {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
    return new Response(
      JSON.stringify({
        error: "UNSUPPORTED_PROTOCOL",
        message: "Hanya protokol HTTP/HTTPS yang didukung",
      }),
      {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  if (isInternalOrPrivateHost(parsedTarget.hostname)) {
    return new Response(
      JSON.stringify({ error: "RESTRICTED_HOST", message: "Akses ke host internal ditolak" }),
      {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  if (await resolvesToPrivateAddress(parsedTarget.hostname)) {
    return new Response(
      JSON.stringify({ error: "RESTRICTED_HOST", message: "Akses ke host internal ditolak" }),
      {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  if (!isAllowedPort(parsedTarget.port)) {
    return new Response(
      JSON.stringify({ error: "RESTRICTED_PORT", message: "Port yang diminta tidak diizinkan" }),
      {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  // MEGA URLs are encrypted web pages, cannot be streamed as raw bytes
  if (isMegaUrl(parsedTarget.toString())) {
    return new Response(
      JSON.stringify({
        error: "MEGA_NOT_STREAMABLE",
        message:
          "File MEGA.nz terenkripsi secara client-side dan tidak dapat diproxy sebagai media raw. Gunakan mode embed.",
        isMega: true,
      }),
      {
        status: 415,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  // Build upstream request headers
  const clientRange = request.headers.get("range");
  const upstreamHeaders: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Accept: "*/*",
    "Accept-Encoding": "identity", // Essential so upstream won't gzip media and break byte offsets
  };

  if (clientRange) {
    upstreamHeaders["Range"] = clientRange;
  }

  // Set appropriate Referer and Origin headers to satisfy target server security checks
  const effectiveReferer = effectiveRefererFor(parsedTarget, customReferer);
  if (
    parsedTarget.hostname.includes("berkasdrive.com") ||
    parsedTarget.hostname.includes("direct-stor") ||
    parsedTarget.hostname.includes("vsys-srv")
  ) {
    upstreamHeaders["Origin"] = "https://vsys-srv.berkasdrive.com";
  } else if (parsedTarget.hostname.includes("nimegami")) {
    upstreamHeaders["Origin"] = "https://nimegami.id";
  }
  upstreamHeaders["Referer"] = effectiveReferer;

  const cacheable =
    request.method === "GET" && !clientRange && isCacheableStreamTarget(parsedTarget);
  const cacheKey = cacheable
    ? streamCacheRequest(reqUrl, parsedTarget, effectiveReferer)
    : null;
  if (cacheKey) {
    const memHit = memCacheGet(cacheKey.url);
    if (memHit) {
      const headers = new Headers(memHit.headers);
      for (const [k, v] of Object.entries(corsOrigin(request))) headers.set(k, v);
      headers.set("X-Nimehub-Cache", "HIT");
      return new Response(memHit.body, { status: 200, headers });
    }
    const hit = await edgeCache()
      ?.match(cacheKey)
      .catch(() => undefined);
    if (hit && hit.status === 200) {
      const headers = new Headers(hit.headers);
      for (const [k, v] of Object.entries(corsOrigin(request))) headers.set(k, v);
      headers.set("X-Nimehub-Cache", "HIT");
      return new Response(hit.body, { status: 200, headers });
    }
  }

  try {
    // Retry singkat khusus 429/503 (rate-limit CDN segmen): backoff
    // 300ms lalu 900ms, hormati Retry-After sampai 2 detik. Selain itu
    // jangan hantam upstream berulang.
    let upstreamRes: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        upstreamRes = await fetch(parsedTarget.toString(), {
          method: "GET",
          headers: upstreamHeaders,
          redirect: "follow",
          signal: controller.signal,
          // Cache CDN Cloudflare untuk segmen/manifest immutable:
          // permintaan segmen yang sama berikutnya dilayani tepi,
          // bukan menghantam CDN sumber dari IP Worker lagi (429).
          // Error tidak di-cache.
          ...(cacheable
            ? {
                cf: {
                  cacheEverything: true,
                  cacheTtl: 21600,
                  cacheTtlByStatus: { "200-299": 21600, "404": 0, "429": 0, "500-599": 0 },
                },
              }
            : {}),
        } as RequestInit);
      } finally {
        clearTimeout(timeoutId);
      }
      if ((upstreamRes.status !== 429 && upstreamRes.status !== 503) || attempt === 2) break;
      const retryAfter = Number(upstreamRes.headers.get("retry-after"));
      await upstreamRes.body?.cancel().catch(() => undefined);
      await sleep(
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 2000)
          : attempt === 0
            ? 300
            : 900,
      );
    }
    if (!upstreamRes) throw new Error("Upstream tidak merespons");

    // If upstream returns an error status (e.g. 403 Forbidden or 404 Not Found)
    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      return new Response(
        JSON.stringify({
          error: "UPSTREAM_ERROR",
          status: upstreamRes.status,
          message: `Server sumber menolak permintaan (HTTP ${upstreamRes.status} ${upstreamRes.statusText})`,
        }),
        {
          status: upstreamRes.status >= 400 && upstreamRes.status < 500 ? upstreamRes.status : 502,
          headers: { "Content-Type": "application/json", ...corsOrigin(request) },
        },
      );
    }

    const contentType = upstreamRes.headers.get("content-type") || "";

    // If upstream unexpectedly returned HTML, it's likely an error or embed page.
    // Try to auto-bypass by parsing HTML to find the direct stream video URL!
    if (contentType.includes("text/html") && !isDirectMediaExtension(parsedTarget.pathname)) {
      try {
        const htmlText = await upstreamRes.text();
        const dataSrcMatch =
          htmlText.match(/data-(?:src|video|url)=["']([^"']+)["']/i) ||
          htmlText.match(/videoURL\s*=\s*["']([^"']+)["']/i) ||
          htmlText.match(/<(?:source|video)[^>]+src=["']([^"']+\.(?:mp4|m3u8)[^"']*)["']/i) ||
          htmlText.match(/(https?:\/\/[^"'\s<>]+\.(?:mp4|m3u8|webm))/i);

        if (dataSrcMatch?.[1]) {
          const directMediaUrl = dataSrcMatch[1];
          const origin = reqUrl.origin || "http://localhost:3000";
          const refSuffix = customReferer ? `&ref=${encodeURIComponent(customReferer.href)}` : "";
          const proxiedUrl = `${origin}/api/stream-proxy?url=${encodeURIComponent(directMediaUrl)}${refSuffix}`;
          const redirectedReq = new Request(proxiedUrl, {
            method: request.method,
            headers: request.headers,
          });
          return handleStreamProxyRequest(redirectedReq);
        }
      } catch (bypassErr) {
        console.warn("Stream proxy auto-bypass failed:", bypassErr);
      }

      return new Response(
        JSON.stringify({
          error: "NOT_A_MEDIA_STREAM",
          contentType,
          message: "Sumber ini merupakan halaman web embed (HTML) dan bukan stream video langsung.",
        }),
        {
          status: 415,
          headers: { "Content-Type": "application/json", ...corsOrigin(request) },
        },
      );
    }

    // HLS manifest: URI varian/segmen/kunci di dalamnya biasanya relatif
    // (mis. "720p/video.m3u8", "video0.dts", URI="/.../key/..."). Kalau manifest
    // diteruskan apa adanya, pemutar menyelesaikannya terhadap URL proxy ini
    // (/api/720p/video.m3u8 -> 404) atau langsung ke CDN tanpa Referer yang
    // diwajibkan host (403). Jadi semua URI ditulis ulang agar tetap lewat
    // proxy ini dengan Referer yang sama.
    const isHlsManifest =
      upstreamRes.status === 200 &&
      (contentType.toLowerCase().includes("mpegurl") ||
        /\.m3u8(\?|$)/i.test(parsedTarget.pathname));
    if (isHlsManifest) {
      const manifestText = await upstreamRes.text();
      if (manifestText.replace(/^\uFEFF/, "").trimStart().startsWith("#EXTM3U")) {
        const baseUrl = upstreamRes.url || parsedTarget.toString();
        const wrapUri = (uri: string): string => {
          const trimmed = uri.trim();
          if (!trimmed || trimmed.startsWith("data:")) return uri;
          try {
            const absolute = new URL(trimmed, baseUrl).toString();
            // Absolut ke origin kita: pemutar di halaman embed-proxy
            // punya <base href> host embed, sehingga URL relatif
            // /api/... akan terselesaikan ke host embed (404), bukan
            // ke proxy ini — terbukti pada player MegaPlay.
            return `${reqUrl.origin}/api/stream-proxy?url=${encodeURIComponent(absolute)}&ref=${encodeURIComponent(effectiveReferer)}`;
          } catch {
            return uri;
          }
        };
        const rewritten = manifestText
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith("#")) {
              // URI="..." pada EXT-X-KEY / EXT-X-MEDIA / EXT-X-MAP / EXT-X-I-FRAME-STREAM-INF
              return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${wrapUri(uri)}"`);
            }
            return wrapUri(trimmed);
          })
          .join("\n");
        const manifestHeaders = new Headers();
        manifestHeaders.set("Content-Type", "application/vnd.apple.mpegurl");
        for (const [k, v] of Object.entries(corsOrigin(request))) manifestHeaders.set(k, v);
        manifestHeaders.set("Access-Control-Allow-Headers", "Range, Content-Type, Accept, Origin");
        manifestHeaders.set(
          "Access-Control-Expose-Headers",
          "Content-Range, Content-Length, Accept-Ranges, Content-Type",
        );
        manifestHeaders.set("Cache-Control", "public, max-age=300");
        manifestHeaders.set("X-Nimehub-Cache", cacheKey ? "MISS" : "BYPASS");
        if (cacheKey) {
          memCachePut(cacheKey.url, rewritten, manifestHeaders, 5 * 60 * 1000);
          scheduleStreamCachePut(
            cacheKey,
            new Response(rewritten, { status: 200, headers: manifestHeaders }),
            300,
          );
        }
        return new Response(rewritten, { status: 200, headers: manifestHeaders });
      }
      // Bukan manifest valid: kembalikan apa adanya dengan content-type asal.
      return new Response(manifestText, {
        status: 200,
        headers: { "Content-Type": contentType || "text/plain", ...corsOrigin(request) },
      });
    }

    // Prepare response headers for client streaming
    const responseHeaders = new Headers();
    let finalContentType = contentType;
    const lowerContent = (finalContentType || "").toLowerCase();
    const targetUrlString = parsedTarget.toString().toLowerCase();
    if (
      !finalContentType ||
      lowerContent.includes("octet-stream") ||
      lowerContent.includes("text/plain") ||
      lowerContent.includes("application/force-download") ||
      lowerContent.includes("binary")
    ) {
      if (targetUrlString.includes(".m3u8")) {
        finalContentType = "application/x-mpegURL";
      } else if (/\.(ts|dts|m4s)(\?|$)/i.test(parsedTarget.pathname)) {
        finalContentType = "video/mp2t";
      } else if (/\/key(\/|\?|$)/i.test(parsedTarget.pathname)) {
        finalContentType = "application/octet-stream";
      } else if (targetUrlString.includes(".webm")) {
        finalContentType = "video/webm";
      } else if (targetUrlString.includes(".mp4")) {
        finalContentType = "video/mp4";
      } else if (targetUrlString.includes(".mkv")) {
        finalContentType = "video/x-matroska";
      } else {
        finalContentType = "video/mp4";
      }
    }
    // Berkas Matroska menyamar .mp4 (ditandai fmt=matroska oleh
    // anime-service setelah probe magic EBML): sajikan video/webm
    // agar browser memutar H.264+AAC di dalamnya, bukan menolak mp4 palsu.
    if (reqUrl.searchParams.get("fmt") === "matroska") {
      finalContentType = "video/webm";
    }
    responseHeaders.set("Content-Type", finalContentType);
    responseHeaders.set("Accept-Ranges", "bytes");
    for (const [k, v] of Object.entries(corsOrigin(request))) responseHeaders.set(k, v);
    responseHeaders.set("Access-Control-Allow-Headers", "Range, Content-Type, Accept, Origin");
    responseHeaders.set(
      "Access-Control-Expose-Headers",
      "Content-Range, Content-Length, Accept-Ranges, Content-Type",
    );
    responseHeaders.set("Cache-Control", "public, max-age=3600");
    responseHeaders.set("X-Nimehub-Cache", cacheKey ? "MISS" : "BYPASS");
    const upstreamCacheStatus = upstreamRes.headers.get("cf-cache-status");
    if (upstreamCacheStatus) {
      responseHeaders.set("X-Nimehub-Upstream-Cache", upstreamCacheStatus);
    }

    if (upstreamRes.headers.has("content-range")) {
      responseHeaders.set("Content-Range", upstreamRes.headers.get("content-range")!);
    }
    if (upstreamRes.headers.has("content-length")) {
      responseHeaders.set("Content-Length", upstreamRes.headers.get("content-length")!);
    }

    // Segmen cacheable 200 dibuffer sekali (segmen HLS kecil, batas
    // 16 MB) lalu disimpan di memori isolate 30 menit + Cache API
    // 6 jam; kunci memuat URL penuh termasuk token, jadi token
    // kedaluwarsa tidak terpakai lagi. Respons error tidak di-cache.
    if (cacheKey && upstreamRes.status === 200 && upstreamRes.body) {
      const len = Number(upstreamRes.headers.get("content-length") ?? 0);
      if (!len || len <= 16 * 1024 * 1024) {
        // Tee: satu cabang langsung ke player (byte pertama tidak
        // menunggu seluruh segmen terunduh — dulu arrayBuffer() penuh
        // membuat TTFB segmen 1,8-2,0 dtk dan spinner), cabang lain
        // mengisi cache di latar.
        const [toClient, toCache] = upstreamRes.body.tee();
        const cacheHeaders = new Headers(responseHeaders);
        backgroundRefresh(
          (async () => {
            const buffer = await new Response(toCache).arrayBuffer();
            if (buffer.byteLength > 16 * 1024 * 1024) return;
            memCachePut(cacheKey.url, buffer, cacheHeaders, 30 * 60 * 1000);
            scheduleStreamCachePut(
              cacheKey,
              new Response(buffer, { status: 200, headers: cacheHeaders }),
              6 * 3600,
            );
          })().catch(() => undefined),
        );
        return new Response(toClient, { status: 200, headers: responseHeaders });
      }
    }
    // Upstream mengabaikan Range (200 full-file, mis. host Chainsaw Man
    // Movie): iris sendiri di proxy agar seek tidak mengunduh seluruh
    // berkas dan klaim Accept-Ranges jujur.
    if (clientRange && upstreamRes.status === 200 && upstreamRes.body && !upstreamRes.headers.has("content-range")) {
      const m = clientRange.match(/^bytes=(\d*)-(\d*)$/);
      const total = Number(upstreamRes.headers.get("content-length") ?? 0);
      if (m && total > 0) {
        let start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2] || 0));
        let end = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start < total && end >= start) {
          let skip = start;
          let remaining = end - start + 1;
          const slicer = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              let view = chunk;
              if (skip > 0) {
                if (view.byteLength <= skip) { skip -= view.byteLength; return; }
                view = view.subarray(skip); skip = 0;
              }
              if (remaining <= 0) return;
              if (view.byteLength > remaining) view = view.subarray(0, remaining);
              remaining -= view.byteLength;
              controller.enqueue(view);
              if (remaining <= 0) controller.terminate();
            },
          });
          responseHeaders.set("Content-Range", `bytes ${start}-${end}/${total}`);
          responseHeaders.set("Content-Length", String(end - start + 1));
          return new Response(upstreamRes.body.pipeThrough(slicer), {
            status: 206,
            headers: responseHeaders,
          });
        }
      }
    }
    // Selain itu pipe langsung tanpa buffering (MP4 besar, Range, dll.)
    return new Response(upstreamRes.body, {
      status: upstreamRes.status, // 206 Partial Content or 200 OK
      headers: responseHeaders,
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("Stream proxy error for", parsedTarget.toString(), errorMsg);
    return new Response(
      JSON.stringify({
        error: "PROXY_CONNECTION_FAILED",
        message: "Gagal terhubung ke server streaming sumber: " + errorMsg,
      }),
      {
        status: 504,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }
}

/**
 * Handles GET /api/stream-check?url=...
 * Quickly probes an upstream URL with a lightweight HEAD/Range test to determine type and health.
 */
export async function handleStreamCheckRequest(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);
  const targetParam = reqUrl.searchParams.get("url");

  if (!targetParam) {
    return new Response(JSON.stringify({ ok: false, error: "MISSING_URL" }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsOrigin(request) },
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(targetParam);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "INVALID_URL" }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsOrigin(request) },
    });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return new Response(JSON.stringify({ ok: false, error: "UNSUPPORTED_PROTOCOL" }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsOrigin(request) },
    });
  }

  if (
    isInternalOrPrivateHost(parsed.hostname) ||
    !isAllowedPort(parsed.port) ||
    (await resolvesToPrivateAddress(parsed.hostname))
  ) {
    return new Response(JSON.stringify({ ok: false, error: "RESTRICTED_HOST" }), {
      status: 403,
      headers: { "Content-Type": "application/json", ...corsOrigin(request) },
    });
  }

  if (isMegaUrl(parsed.toString())) {
    return new Response(
      JSON.stringify({
        ok: true,
        isMega: true,
        isDirectMedia: false,
        isIframeEmbed: true,
        contentType: "text/html",
        message: "MEGA Cloud Encrypted Embed",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const startTime = Date.now();
    // Probe harus meniru request stream-proxy persis, termasuk Referer:
    // tanpa Referer host BunnyCDN membalas 403 text/html sehingga panel
    // diagnostik melaporkan stream sehat sebagai gagal.
    const customReferer = parseRefererParam(reqUrl.searchParams.get("ref"));
    const res = await fetch(parsed.toString(), {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Range: "bytes=0-1",
        Accept: "*/*",
        Referer: effectiveRefererFor(parsed, customReferer),
      },
      redirect: "follow",
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startTime;

    clearTimeout(timeoutId);

    const contentType = res.headers.get("content-type") || "";
    const isDirect =
      isDirectMediaExtension(parsed.pathname) ||
      contentType.startsWith("video/") ||
      contentType.includes("application/x-mpegurl") ||
      contentType.includes("vnd.apple.mpegurl");

    return new Response(
      JSON.stringify({
        ok: res.ok || res.status === 206,
        status: res.status,
        statusText: res.statusText,
        latencyMs,
        contentType,
        isDirectMedia: isDirect,
        isIframeEmbed: !isDirect && contentType.includes("text/html"),
        isMega: false,
        acceptRanges: res.headers.get("accept-ranges") === "bytes" || res.status === 206,
        contentLength: res.headers.get("content-length")
          ? parseInt(res.headers.get("content-length")!, 10)
          : null,
        contentRange: res.headers.get("content-range") || null,
        serverHeader: res.headers.get("server") || null,
        corsHeader: res.headers.get("access-control-allow-origin") || null,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  } catch (e: unknown) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsOrigin(request) },
      },
    );
  }
}
