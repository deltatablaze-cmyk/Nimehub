/**
 * Strips downscaled dimensions (-150x225, -300x450, ?resize=...)
 * to request and display full HD quality posters.
 */
export function cleanToHdPosterUrl(url?: string | null): string {
  if (!url) return "";
  let clean = url.trim();
  clean = clean.replace(/-\d+x\d+(\.(?:jpg|jpeg|png|webp|avif))/i, "$1");
  if (clean.includes("?")) {
    try {
      const u = new URL(clean);
      u.searchParams.delete("resize");
      u.searchParams.delete("w");
      u.searchParams.delete("h");
      u.searchParams.delete("fit");
      u.searchParams.delete("quality");
      clean = u.toString();
    } catch {
      clean = clean.replace(/[?&](?:resize|w|h|fit|quality)=[^&]+/gi, "");
      clean = clean.replace(/\?$/, "");
    }
  }
  return clean;
}

export function getSafePosterUrl(poster?: string | null, title?: string): string {
  const p = cleanToHdPosterUrl(poster);
  if (p.startsWith("/api/image-proxy")) return p;
  if (
    p &&
    /^https?:\/\//i.test(p) &&
    !p.toLowerCase().includes("logo") &&
    !p.includes("xyz-api.animein.net") &&
    !p.endsWith("/images/poster/.webp") &&
    !p.includes("default-poster") &&
    !p.includes("no-poster") &&
    !p.startsWith("data:image/svg")
  ) {
    // Poster nimegami.id sering gagal dimuat langsung dari browser
    // pengguna (hotlink/ISP), padahal Worker bisa mengambilnya dengan
    // Referer yang benar. Lewatkan host ini lewat image-proxy selalu.
    if (/^https?:\/\/([^/]+\.)?nimegami\.id\//i.test(p)) {
      return `/api/image-proxy?title=${encodeURIComponent(title || "Anime")}&url=${encodeURIComponent(p)}`;
    }
    return p;
  }
  return `/api/image-proxy?title=${encodeURIComponent(title || "Anime")}&url=${encodeURIComponent(p)}`;
}

/**
 * Varian poster seukuran tampil. Sebelumnya kartu 152px di HP memuat
 * poster HD penuh (460px, 60-90 KB dari aniwatch; wp.com 225px tapi
 * JPEG boros) — itu beban terbesar beranda mobile.
 * - i*.wp.com (Photon): resize native + quality.
 * - nimegami/invalid: lewat image-proxy kita dengan parameter w
 *   (proxy yang me-resize server-side + cache CDN).
 * - host lain: images.weserv.nl (resize+webp), fallback onError
 *   komponen tetap ke image-proxy URL asli bila weserv gagal.
 */
export function resizedPosterUrl(
  poster?: string | null,
  title?: string,
  width = 360,
): string {
  const safe = getSafePosterUrl(poster, title);
  if (safe.startsWith("/api/image-proxy")) return `${safe}&w=${width}`;
  try {
    const u = new URL(safe);
    if (/^i\d+\.wp\.com$/i.test(u.hostname)) {
      // Photon meng-upscale bila diminta > aslinya (~225-300px) dan
      // file-nya malah membengkak: batasi 300px.
      const w = Math.min(width, 300);
      u.search = `?resize=${w},${Math.round(w * 1.5)}&quality=65`;
      return u.toString();
    }
    return `https://images.weserv.nl/?url=${encodeURIComponent(
      `${u.hostname}${u.pathname}${u.search}`,
    )}&w=${width}&q=65&output=webp`;
  } catch {
    return safe;
  }
}

export function posterSrcSet(
  poster?: string | null,
  title?: string,
  widths: number[] = [240, 360, 480],
): string {
  return widths
    .map((w) => `${resizedPosterUrl(poster, title, w)} ${w}w`)
    .join(", ");
}

/**
 * URL image-proxy rantai penuh: poster asli diambil server-side dengan
 * Referer benar, lalu cover Kitsu terverifikasi judul, AniList, dan
 * SVG berjudul sebagai pilihan terakhir. Proxy selalu mengembalikan
 * gambar, jadi ini ujung rantai fallback yang tidak pernah rusak.
 */
export function posterProxyUrl(poster?: string | null, title?: string): string {
  const p = cleanToHdPosterUrl(poster);
  const raw = p.startsWith("/api/image-proxy")
    ? (() => {
        try {
          return new URL(p, "https://nimehub.invalid").searchParams.get("url") || "";
        } catch {
          return "";
        }
      })()
    : p;
  return `/api/image-proxy?title=${encodeURIComponent(title || "Anime")}&url=${encodeURIComponent(raw)}`;
}
