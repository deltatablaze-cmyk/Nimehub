import {
  fetchAniListCover,
  fetchKitsuCover,
  generateFallbackSvg,
  cleanToHdPosterUrl,
} from "./sources/poster.server";
import { assertPublicHttpUrl } from "./sources/token.server";

export async function handleImageProxyRequest(request: Request): Promise<Response> {
  const reqUrl = new URL(request.url);
  const rawTargetUrl = reqUrl.searchParams.get("url") || "";
  const targetUrl = cleanToHdPosterUrl(rawTargetUrl);
  const title = reqUrl.searchParams.get("title") || "";
  const widthParam = Number(reqUrl.searchParams.get("w") || 0);
  const width =
    Number.isFinite(widthParam) && widthParam >= 80 && widthParam <= 960
      ? Math.round(widthParam)
      : 0;

  // Varian kecil untuk kartu HP: resize server-side lewat weserv lalu
  // cache di CDN Cloudflare (cf.cacheEverything), jadi pengunjung
  // berikutnya tidak menghantam upstream. Gagal -> jalur asli di bawah.
  if (width && targetUrl && /^https?:\/\//i.test(targetUrl)) {
    try {
      const t = assertPublicHttpUrl(targetUrl);
      const weserv = `https://images.weserv.nl/?url=${encodeURIComponent(
        `${t.hostname}${t.pathname}${t.search}`,
      )}&w=${width}&q=65&output=webp`;
      const res = await fetch(weserv, {
        headers: { Accept: "image/webp,image/*,*/*;q=0.8" },
        signal: AbortSignal.timeout(5000),
        // @ts-expect-error cf bukan bagian lib DOM standar
        cf: { cacheEverything: true, cacheTtl: 604800 },
      });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.startsWith("image/")) {
        const body = await res.arrayBuffer();
        if (body.byteLength > 512) {
          return new Response(body, {
            status: 200,
            headers: {
              "Content-Type": ct,
              "Cache-Control":
                "public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400",
            },
          });
        }
      }
    } catch {
      // lanjut ke jalur poster asli
    }
  }

  // 1. Poster asli dari sumber didahulukan: AniList bisa mengembalikan
  // cover anime lain yang judulnya mirip, jadi ia hanya cadangan.
  // Coba URL versi HD (dimensi thumbnail dibuang), lalu URL mentah apa
  // adanya (sebagian upload WordPress hanya punya versi thumbnail).
  const candidates = [...new Set([targetUrl, rawTargetUrl.trim()].filter(Boolean))];
  // Upstream poster (terutama nimegami.id) kadang menolak sesaat dari
  // edge; satu putaran ulang menyelamatkan banyak kartu dari SVG teks.
  for (let attempt = 0; attempt < 2; attempt++) {
  for (const candidate of candidates) {
    if (
      candidate.includes("xyz-api.animein.net") ||
      candidate.endsWith("/images/poster/.webp")
    ) {
      continue;
    }
    try {
      const parsed = assertPublicHttpUrl(candidate);
      for (const referer of [`${parsed.origin}/`, ""]) {
        const headers: Record<string, string> = {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        };
        if (referer) headers.Referer = referer;
        const res = await fetch(candidate, {
          headers,
          signal: AbortSignal.timeout(4000),
        });
        const contentType = res.headers.get("content-type") || "";
        if (res.ok && contentType.startsWith("image/")) {
          const body = await res.arrayBuffer();
          if (body.byteLength > 512 && body.byteLength <= 8 * 1024 * 1024) {
            return new Response(body, {
              status: 200,
              headers: {
                "Content-Type": contentType,
                "Cache-Control":
                  "public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400",
                // SVG upstream tidak boleh menjalankan skrip di origin situs.
                ...(contentType.includes("svg")
                  ? { "Content-Security-Policy": "sandbox" }
                  : {}),
              },
            });
          }
        }
      }
    } catch {
      // coba kandidat berikutnya
    }
  }
  }

  // 2. Cadangan: cover Kitsu berdasarkan judul (AniList 403 dari
  // Worker, Kitsu terjangkau). Judul hasil diverifikasi cocok di
  // fetchKitsuCover supaya poster tidak tertukar anime lain.
  if (title) {
    try {
      const kitsuCover = await fetchKitsuCover(title);
      if (kitsuCover) {
        return Response.redirect(kitsuCover, 302);
      }
    } catch {
      // lanjut ke AniList
    }
  }

  // 3. Cadangan terakhir sebelum SVG: cover AniList berdasarkan judul
  if (title) {
    try {
      const anilistCover = await fetchAniListCover(title);
      if (anilistCover) {
        return Response.redirect(anilistCover, 302);
      }
    } catch {
      // Continue to fallback
    }
  }

  // 4. Guaranteed graceful fallback: visually appealing SVG poster
  const svg = generateFallbackSvg(title);
  return new Response(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // Cache pendek: SVG ini sering akibat upstream menolak sesaat,
      // jangan bekukan kartu jadi teks selama sehari.
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
