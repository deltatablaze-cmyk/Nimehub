import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { handleStreamProxyRequest, handleStreamCheckRequest } from "./lib/stream-proxy.server";
import { handleImageProxyRequest } from "./lib/image-proxy.server";
import { handleEmbedProxyRequest, handleBloggerProxyRequest } from "./lib/embed-proxy.server";
import { handleNimegamiStreamProxy } from "./lib/nimegami-proxy.server";
import { handleActivityRequest } from "./lib/activity.server";
import { runWithRequestContext } from "./lib/request-context.server";
import {
  clerkUnauthorizedResponse,
  isClerkAuthenticated,
} from "./lib/clerk-auth.server";
import { clerkFrontendApiHost, clerkPublishableKey } from "./lib/clerk-config";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"}, so try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(
    "H3 SWALLOWED SSR ERROR:",
    consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`),
  );
  return new Response(
    process.env.NODE_ENV !== "production"
      ? `<pre>H3 SSR ERROR: ${body}\n${String(consumeLastCapturedError())}</pre>`
      : renderErrorPage(),
    {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    },
  );
}

// Header keamanan (audit 18 Des 2026). CSP enforcing hanya memuat
// direktif yang terbukti aman untuk jalur nyata situs: poster lintas-host
// (wp.com/weserv/dll), embed player pihak ketiga di iframe, stream
// langsung/proxy, Google Fonts, dan skrip inline TanStack. Direktif
// script-src tanpa 'unsafe-inline' belum bisa dipaksakan (skrip inline
// SSR + tema), jadi versi ketatnya dipasang report-only dulu.
function cspEnforcing(): string {
  const clerkHost = clerkFrontendApiHost(
    clerkPublishableKey || process.env.VITE_CLERK_PUBLISHABLE_KEY || "",
  );
  const clerkScript = clerkHost ? ` https://${clerkHost}` : "";
  return [
  "default-src 'self'",
  // Clerk JS dimuat dari Frontend API instance-nya; Turnstile untuk
  // bot protection sign-up. Host persis, bukan wildcard. Host
  // *.protect.clerk.com wajib ada (docs Clerk CSP + Device
  // Intelligence): tanpa itu sign-up Google ditolak "We couldn't
  // verify your browser" karena hasil pemeriksaan perangkat tidak
  // pernah terkirim.
  `script-src 'self' 'unsafe-inline' blob:${clerkScript} https://challenges.cloudflare.com https://*.protect.clerk.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "frame-src 'self' https: https://*.protect.clerk.com",
  // Port non-443 protect host disebut eksplisit sesuai docs Clerk.
  "connect-src 'self' https: wss: https://*.protect.clerk.com:*",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "upgrade-insecure-requests",
  ].join("; ");
}
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' blob: https://*.protect.clerk.com",
  "style-src 'self' https://fonts.googleapis.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join("; ");

function withSecurityHeaders(response: Response, opts?: { document?: boolean }): Response {
  const headers = new Headers(response.headers);
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  headers.set("X-Content-Type-Options", "nosniff");
  // Sama dengan meta referrer yang sudah ada: beberapa host poster/stream
  // menolak Referer asing, jadi jangan dilonggarkan dari header.
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set(
    "Permissions-Policy",
    // fullscreen/picture-in-picture sengaja tidak dibatasi di sini:
    // embed player pihak ketiga membutuhkannya lewat atribut allow iframe.
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  if (opts?.document) {
    headers.set("Content-Security-Policy", cspEnforcing());
    headers.set("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

type RequestContext = {
  waitUntil?: (p: Promise<unknown>) => void;
  userAgent?: string;
  saveData: boolean;
  env?: unknown;
};

// Render dokumen SSR lengkap (termasuk normalisasi error + header
// keamanan). Dipakai jalur biasa maupun refresh cache homepage.
async function renderDocument(
  request: Request,
  env: unknown,
  ctx: unknown,
  requestContext: RequestContext,
): Promise<Response> {
  try {
    const handler = await getServerEntry();
    const response = await runWithRequestContext(requestContext, () =>
      handler.fetch(request, env, ctx),
    );
    return withSecurityHeaders(await normalizeCatastrophicSsrResponse(response), { document: true });
  } catch (error) {
    console.error("SERVER CATCH ERROR:", error);
    return withSecurityHeaders(
      new Response(
        process.env.NODE_ENV !== "production"
          ? `<pre>${String(error)}\n${(error as Error)?.stack}</pre>`
          : renderErrorPage(),
        {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        },
      ),
      { document: true },
    );
  }
}

// Cache edge HTML homepage (19 Des 2026). Homepage SSR menunggu scrape
// beberapa sumber upstream sehingga TTFB 1,4–3,4 detik dan berubah-ubah,
// padahal isinya sama untuk semua pengunjung (login tidak aktif, tidak
// ada konten per-pengguna di SSR). HTML-nya disimpan di Cache API
// per-datacenter: segar 90 detik, lalu stale-while-revalidate sampai
// 10 menit (pengunjung tetap dapat respons instan, render ulang jalan
// di latar lewat waitUntil), sehingga episode terbaru muncul paling
// lambat ~90 detik setelah upstream berubah. Hanya GET "/" tanpa
// query; halaman lain tidak disentuh.
// SSR beranda beda per UA (rak mobile 8 judul, desktop 10-12):
// cache WAJIB per varian, dulu satu entri untuk semua sehingga HP
// bisa menerima HTML desktop dan sebaliknya.
function homeVariant(request: Request): "mobile" | "desktop" {
  if (request.headers.get("save-data") === "on") return "mobile";
  return /android|iphone|ipad|ipod|mobile/i.test(request.headers.get("user-agent") ?? "")
    ? "mobile"
    : "desktop";
}
const homeCacheKey = (variant: string) =>
  `https://nimehub.my.id/__home-html-cache-v2-${variant}`;
const HOME_FRESH_MS = 90_000;
const HOME_STALE_MS = 600_000;
const HOME_CLIENT_CACHE_CONTROL =
  "public, max-age=0, s-maxage=90, stale-while-revalidate=600";

type EdgeCache = {
  match: (request: Request) => Promise<Response | undefined>;
  put: (request: Request, response: Response) => Promise<void>;
};

function getEdgeCache(): EdgeCache | undefined {
  return (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;
}

function isCacheableHome(response: Response): boolean {
  return (
    response.status === 200 &&
    (response.headers.get("content-type") ?? "").includes("text/html")
  );
}

// Kualitas dokumen: skeleton/kosong/parsial/error tidak masuk
// cache bersama (berita kosong pernah ter-cache sebagai dokumen).
function docQualityOk(body: string, pathname: string): boolean {
  if (body.length < 8000) return false;
  if (body.includes("Halaman Gagal Dimuat")) return false;
  if (pathname === "/berita" && body.includes("Berita belum bisa dimuat")) return false;
  // Titik status ONGOING juga animate-pulse: yang dihitung hanya
  // blok skeleton sungguhan (komponen Skeleton/hero/berita), bukan
  // semua animate-pulse (beranda sehat punya 3 titik status dan
  // sebelumnya selalu ditolak cache sebagai low-quality).
  const skeletonBlocks =
    body.split("animate-pulse rounded-md bg-primary/10").length - 1 +
    body.split("h-32 animate-pulse").length - 1;
  if (skeletonBlocks >= 3) return false;
  if (body.includes("aspect-[16/9] w-full animate-pulse")) return false;
  if (body.includes("Data belum bisa dimuat dari sumbernya")) return false;
  return true;
}

// Render dokumen bersama TANPA cookie/authorization: SSR publik
// tidak memuat data per-pengguna (kontrol auth header dirender
// sesudah mount di client, aktivitas akun lewat /api/activity
// private), jadi pengguna login boleh menerima cache yang sama
// dan tidak ada keadaan login yang bocor antar-pengguna.
function sanitizedDocRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("authorization");
  return new Request(request.url, { method: "GET", headers });
}

async function putHomeCache(cache: EdgeCache, response: Response, variant: string): Promise<void> {
  const headers = new Headers(response.headers);
  headers.set("x-home-cached-at", String(Date.now()));
  // max-age di salinan tersimpan hanya mengatur retensi Cache API;
  // header ke klien ditulis ulang saat disajikan.
  headers.set("Cache-Control", "public, max-age=600");
  headers.delete("set-cookie");
  const stored = new Response(response.body, {
    status: response.status,
    headers,
  });
  await cache.put(new Request(homeCacheKey(variant)), stored);
}

function serveHome(response: Response, state: string): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", HOME_CLIENT_CACHE_CONTROL);
  headers.set("X-Home-Cache", state);
  headers.set("Vary", "User-Agent, Save-Data");
  headers.delete("x-home-cached-at");
  return new Response(response.body, { status: response.status, headers });
}

// Lapisan utama: memori isolate. Cache API tepi terbukti tidak
// menyimpan apa pun untuk Worker ini (MISS berulang di colo yang
// sama, 19 Des 2026 — gejala sama seperti catatan di
// stream-proxy.server.ts), jadi HTML homepage disimpan di memori
// isolate seperti cache segmen stream: isolate hangat melayani
// instan, isolate dingin render sekali lalu menghangat. Cache API
// tetap dicoba sebagai lapisan kedua kalau suatu saat bekerja.
const homeMemCache = new Map<
  string,
  { body: string; headers: [string, string][]; cachedAt: number }
>();
const homeRefreshing = new Set<string>();
const docInflight = new Map<string, Promise<Response>>();

async function refreshHomeCache(
  request: Request,
  env: unknown,
  ctx: unknown,
  requestContext: RequestContext,
  awaitStore: boolean,
): Promise<Response> {
  const variant = homeVariant(request);
  const docUrl = new URL(request.url);
  const docKey = `${variant}:${docUrl.pathname}${docUrl.search}`;
  const fresh = await renderDocument(sanitizedDocRequest(request), env, ctx, requestContext);
  if (isCacheableHome(fresh)) {
    const store = (async () => {
      const body = await fresh.clone().text();
      if (!docQualityOk(body, docUrl.pathname)) return;
      if (homeMemCache.size > 240) homeMemCache.delete(homeMemCache.keys().next().value as string);
      homeMemCache.set(docKey, {
        body,
        headers: [...fresh.headers.entries()],
        cachedAt: Date.now(),
      });
      const cache = getEdgeCache();
      if (cache) {
        await putHomeCache(
          cache,
          new Response(body, { status: fresh.status, headers: fresh.headers }),
          variant,
        ).catch(() => undefined);
      }
    })().catch(() => undefined);
    // Jalur MISS di latar depan tidak menunggu penyimpanan supaya
    // TTFB render tidak bertambah; refresh latar menunggu tuntas.
    if (awaitStore) await store;
    else requestContext.waitUntil?.(store);
  }
  return fresh;
}

function serveHomeMem(variant: string, state: string): Response {
  const entry = homeMemCache.get(variant) as NonNullable<
    ReturnType<typeof homeMemCache.get>
  >;
  return serveHome(
    new Response(entry.body, { status: 200, headers: entry.headers }),
    state,
  );
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    // Binding Worker (vars/secrets) disalin ke process.env agar SDK
    // Clerk dan penjaga auth membacanya dengan cara yang sama di
    // semua runtime. Nilai secret tidak pernah dicetak.
    if (env && typeof env === "object") {
      for (const name of [
        "CLERK_SECRET_KEY",
        "VITE_CLERK_PUBLISHABLE_KEY",
        "CLERK_PUBLISHABLE_KEY",
        "CLERK_SIGN_IN_URL",
        "CLERK_SIGN_UP_URL",
      ]) {
        const value = (env as Record<string, unknown>)[name];
        if (typeof value === "string" && value && !process.env[name]) {
          process.env[name] = value;
        }
      }
    }
    const url = new URL(request.url);
    // www -> apex 301, path + query dipertahankan (route wildcard www
    // sudah terpasang; apex tidak berubah).
    if (url.hostname === "www.nimehub.my.id") {
      url.hostname = "nimehub.my.id";
      url.protocol = "https:";
      return withSecurityHeaders(Response.redirect(url.toString(), 301));
    }
    const waitUntil = (ctx as { waitUntil?: (p: Promise<unknown>) => void } | null)?.waitUntil;
    const requestContext = {
      waitUntil: waitUntil ? (p: Promise<unknown>) => waitUntil.call(ctx, p) : undefined,
      userAgent: request.headers.get("user-agent") ?? undefined,
      saveData: request.headers.get("save-data") === "on",
      env,
    };
    // Route API pun di dalam konteks request: cache-put segmen dan
    // refresh latar butuh ctx.waitUntil agar tidak dibatalkan runtime
    // begitu respons terkirim.
    if (
      url.pathname === "/api/activity/history" ||
      url.pathname === "/api/activity/watchlist"
    ) {
      // Aktivitas akun (D1): handler wajib sesi Clerk terverifikasi
      // (401 tanpa login), respons private no-store, env diteruskan
      // untuk binding ACTIVITY_DB. Sebelum dokumen/cache bersama.
      return withSecurityHeaders(await handleActivityRequest(request, env));
    }
    if (url.pathname === "/api/stream-proxy") {
      // Jalur pemutaran terkunci login: tanpa sesi Clerk valid
      // ditolak 401 sebelum proxy menyentuh upstream.
      if (!(await isClerkAuthenticated(request))) {
        return withSecurityHeaders(clerkUnauthorizedResponse());
      }
      return withSecurityHeaders(await runWithRequestContext(requestContext, () => handleStreamProxyRequest(request)));
    }
    if (url.pathname === "/api/nimegami-proxy") {
      // Jalur pemutaran terkunci login: tanpa sesi Clerk valid
      // ditolak 401 sebelum proxy menyentuh upstream.
      if (!(await isClerkAuthenticated(request))) {
        return withSecurityHeaders(clerkUnauthorizedResponse());
      }
      return withSecurityHeaders(await runWithRequestContext(requestContext, () => handleNimegamiStreamProxy(request)));
    }
    if (url.pathname === "/api/stream-check") {
      // Jalur pemutaran terkunci login: tanpa sesi Clerk valid
      // ditolak 401 sebelum proxy menyentuh upstream.
      if (!(await isClerkAuthenticated(request))) {
        return withSecurityHeaders(clerkUnauthorizedResponse());
      }
      return withSecurityHeaders(await runWithRequestContext(requestContext, () => handleStreamCheckRequest(request)));
    }
    if (url.pathname === "/api/image-proxy") {
      return withSecurityHeaders(await runWithRequestContext(requestContext, () => handleImageProxyRequest(request)));
    }
    if (url.pathname === "/api/blogger-proxy") {
      // Jalur pemutaran terkunci login: tanpa sesi Clerk valid
      // ditolak 401 sebelum proxy menyentuh upstream.
      if (!(await isClerkAuthenticated(request))) {
        return withSecurityHeaders(clerkUnauthorizedResponse());
      }
      return withSecurityHeaders(await runWithRequestContext(requestContext, () => handleBloggerProxyRequest(request)));
    }
    if (url.pathname === "/api/embed-proxy") {
      // Jalur pemutaran terkunci login: tanpa sesi Clerk valid
      // ditolak 401 sebelum proxy menyentuh upstream.
      if (!(await isClerkAuthenticated(request))) {
        return withSecurityHeaders(clerkUnauthorizedResponse());
      }
      return withSecurityHeaders(await runWithRequestContext(requestContext, () => handleEmbedProxyRequest(request)));
    }
    if (url.pathname === "/sitemap.xml") {
      return new Response(
        '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://nimehub.my.id/</loc></url><url><loc>https://nimehub.my.id/ongoing</loc></url><url><loc>https://nimehub.my.id/tamat</loc></url><url><loc>https://nimehub.my.id/jadwal</loc></url><url><loc>https://nimehub.my.id/genre</loc></url><url><loc>https://nimehub.my.id/berita</loc></url><url><loc>https://nimehub.my.id/cari</loc></url><url><loc>https://nimehub.my.id/about</loc></url><url><loc>https://nimehub.my.id/genre/action</loc></url><url><loc>https://nimehub.my.id/genre/slice-of-life</loc></url><url><loc>https://nimehub.my.id/genre/fantasy</loc></url><url><loc>https://nimehub.my.id/genre/isekai</loc></url><url><loc>https://nimehub.my.id/genre/romance</loc></url><url><loc>https://nimehub.my.id/genre/comedy</loc></url><url><loc>https://nimehub.my.id/genre/adventure</loc></url><url><loc>https://nimehub.my.id/genre/shounen</loc></url><url><loc>https://nimehub.my.id/genre/supernatural</loc></url><url><loc>https://nimehub.my.id/genre/sci-fi</loc></url><url><loc>https://nimehub.my.id/genre/mystery</loc></url><url><loc>https://nimehub.my.id/genre/drama</loc></url><url><loc>https://nimehub.my.id/genre/school</loc></url><url><loc>https://nimehub.my.id/genre/sports</loc></url><url><loc>https://nimehub.my.id/genre/psychological</loc></url><url><loc>https://nimehub.my.id/genre/horror</loc></url><url><loc>https://nimehub.my.id/genre/mecha</loc></url><url><loc>https://nimehub.my.id/genre/historical</loc></url><url><loc>https://nimehub.my.id/genre/magic</loc></url><url><loc>https://nimehub.my.id/genre/military</loc></url><url><loc>https://nimehub.my.id/genre/music</loc></url><url><loc>https://nimehub.my.id/genre/ecchi</loc></url><url><loc>https://nimehub.my.id/genre/avant-garde</loc></url><url><loc>https://nimehub.my.id/genre/boys-love</loc></url><url><loc>https://nimehub.my.id/genre/demons</loc></url><url><loc>https://nimehub.my.id/genre/game</loc></url><url><loc>https://nimehub.my.id/genre/girls-love</loc></url><url><loc>https://nimehub.my.id/genre/gourmet</loc></url><url><loc>https://nimehub.my.id/genre/harem</loc></url><url><loc>https://nimehub.my.id/genre/josei</loc></url><url><loc>https://nimehub.my.id/genre/kids</loc></url><url><loc>https://nimehub.my.id/genre/martial-arts</loc></url><url><loc>https://nimehub.my.id/genre/parody</loc></url><url><loc>https://nimehub.my.id/genre/police</loc></url><url><loc>https://nimehub.my.id/genre/samurai</loc></url><url><loc>https://nimehub.my.id/genre/seinen</loc></url><url><loc>https://nimehub.my.id/genre/shoujo</loc></url><url><loc>https://nimehub.my.id/genre/space</loc></url><url><loc>https://nimehub.my.id/genre/super-power</loc></url><url><loc>https://nimehub.my.id/genre/suspense</loc></url><url><loc>https://nimehub.my.id/genre/thriller</loc></url><url><loc>https://nimehub.my.id/genre/vampire</loc></url></urlset>',
        { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=86400" } },
      );
    }
    if (url.pathname === "/api/ping") {
      return withSecurityHeaders(new Response("pong", { status: 200 }));
    }
    const isDoc =
      request.method === "GET" &&
      !url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/_serverFn") &&
      !/\.[a-z0-9]+$/i.test(url.pathname) &&
      !request.headers.get("x-tsr-serverfn");
    if (!isDoc) {
      return renderDocument(request, env, ctx, requestContext);
    }
    // Halaman auth/per-akun tidak pernah masuk cache bersama.
    // Halaman publik boleh disajikan dari cache bersama juga
    // untuk pengguna login: render cache-nya tanpa cookie (lihat
    // sanitizedDocRequest) dan auth dihidrasi di client.
    const isAuthSensitivePath =
      url.pathname.startsWith("/watch/") ||
      url.pathname === "/masuk" ||
      url.pathname.startsWith("/masuk/") ||
      url.pathname === "/daftar" ||
      url.pathname.startsWith("/daftar/") ||
      url.pathname.startsWith("/download") ||
      url.pathname === "/riwayat" ||
      url.pathname === "/watchlist" ||
      url.pathname === "/profil" ||
      url.pathname.startsWith("/u/");
    if (isAuthSensitivePath) {
      const response = await renderDocument(request, env, ctx, requestContext);
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      return new Response(response.body, { status: response.status, headers });
    }
    const isHome = url.pathname === "/" && !url.search;
    // Hard refresh (Cache-Control: no-cache) melewati cache dan
    // sekalian memperbaruinya, supaya pemilik situs bisa memaksa
    // render segar kapan pun.
    const wantsFresh = /(?:^|,)\s*no-cache/.test(
      request.headers.get("cache-control") ?? "",
    );
    const variant = homeVariant(request);
    const docKey = `${variant}:${url.pathname}${url.search}`;
    const memEntry = homeMemCache.get(docKey);
    if (!wantsFresh && memEntry) {
      const age = Date.now() - memEntry.cachedAt;
      if (age < HOME_FRESH_MS) return serveHomeMem(docKey, "HIT-MEM");
      if (age < HOME_STALE_MS) {
        if (!homeRefreshing.has(docKey)) {
          homeRefreshing.add(docKey);
          requestContext.waitUntil?.(
            refreshHomeCache(request, env, ctx, requestContext, true)
              .catch(() => undefined)
              .finally(() => {
                homeRefreshing.delete(docKey);
              }),
          );
        }
        return serveHomeMem(docKey, "STALE-MEM");
      }
    }
    const cache = isHome ? getEdgeCache() : undefined;
    if (cache && !wantsFresh) {
      const hit = await cache.match(new Request(homeCacheKey(variant))).catch(() => undefined);
      if (hit) {
        const cachedAt = Number(hit.headers.get("x-home-cached-at") ?? 0);
        const age = Date.now() - cachedAt;
        if (age < HOME_FRESH_MS) return serveHome(hit, "HIT");
        if (age < HOME_STALE_MS) {
          requestContext.waitUntil?.(
            refreshHomeCache(request, env, ctx, requestContext, true).catch(() => undefined),
          );
          return serveHome(hit, "STALE");
        }
      }
    }
    // Coalescing: request bersamaan ke dokumen sama berbagi satu render,
    // bukan masing-masing membakar CPU sampai 1102.
    let inflight = docInflight.get(docKey);
    if (!inflight) {
      inflight = refreshHomeCache(request, env, ctx, requestContext, false)
        .finally(() => docInflight.delete(docKey));
      docInflight.set(docKey, inflight);
    }
    const response = (await inflight).clone();
    if (!isCacheableHome(response)) return response;
    const bodyText = await response.clone().text().catch(() => "");
    if (!docQualityOk(bodyText, url.pathname)) {
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.set("X-Home-Cache", "MISS-LOW-QUALITY");
      return new Response(response.body, { status: response.status, headers });
    }
    return serveHome(response, "MISS");
  },
};
