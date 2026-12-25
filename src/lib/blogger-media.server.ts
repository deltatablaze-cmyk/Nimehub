/**
 * Satu ekstraksi Blogger bersama untuk probe label DAN pemutar.
 *
 * Dulu probe kualitas membaca itag tertinggi di halaman video.g
 * dengan regex longgar, sedangkan pemutar mengekstrak dengan pola
 * lain: label bisa 1080p padahal yang diputar itag 18 (360p).
 * Sekarang keduanya memakai fungsi ini: semua format googlevideo
 * dikumpulkan, diurutkan itag tertinggi, lalu URL teratas
 * diverifikasi benar-benar melayani Range dari Worker (IP yang
 * sama dengan yang akan men-stream ke pemutar). Label kualitas
 * adalah itag tertinggi yang terverifikasi DAN dipilih pemutar;
 * format yang gagal verifikasi tegas (404/410/403 sesudah cookie
 * segar) dilewati ke itag berikutnya.
 */

export interface BloggerMedia {
  mediaUrl: string;
  cookie: string;
  itag: number;
  quality: string;
  /** true bila URL terpilih terbukti melayani Range dari Worker. */
  verified: boolean;
}

const BLOGGER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export function bloggerItagQuality(itag: number): string | null {
  if (itag === 37) return "1080p";
  if (itag === 22) return "720p";
  if (itag === 18) return "360p";
  return null;
}

function itagRank(itag: number): number {
  return itag === 37 ? 4 : itag === 22 ? 3 : itag === 18 ? 1 : 2;
}

/** Semua format googlevideo dari HTML halaman video.g, itag tertinggi dulu. */
export function parseBloggerFormats(page: string): Array<{ url: string; itag: number }> {
  const unescaped = page
    .replace(/&quot;/g, '"')
    .replace(/\\u003d/g, "=")
    .replace(/\\u0026/g, "&")
    .replace(/\\\//g, "/");
  const formats: Array<{ url: string; itag: number }> = [];
  const seen = new Set<string>();
  for (const m of unescaped.matchAll(
    /"(https:\/\/[^"]+googlevideo\.com\/videoplayback[^"]+)"/g,
  )) {
    const url = m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const itag = Number(url.match(/[?&]itag=(\d+)/)?.[1] ?? 0);
    if (itag && bloggerItagQuality(itag)) formats.push({ url, itag });
  }
  formats.sort((a, b) => itagRank(b.itag) - itagRank(a.itag));
  // Satu URL per itag: duplikat itag sama tidak menambah bukti.
  const byItag = new Set<number>();
  return formats.filter((f) => {
    if (byItag.has(f.itag)) return false;
    byItag.add(f.itag);
    return true;
  });
}

const bloggerMediaCache = new Map<string, { media: BloggerMedia; at: number }>();

export function invalidateBloggerMedia(targetUrl: string): void {
  bloggerMediaCache.delete(targetUrl);
}

async function verifyFormat(url: string, cookie: string): Promise<"ok" | "dead" | "unknown"> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": BLOGGER_UA,
        Referer: "https://www.blogger.com/",
        Range: "bytes=0-0",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      signal: AbortSignal.timeout(3500),
      redirect: "follow",
    });
    try {
      await res.body?.cancel();
    } catch {
      // abaikan
    }
    if (res.ok || res.status === 206) return "ok";
    if (res.status === 404 || res.status === 410 || res.status === 403) return "dead";
    return "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Ekstrak + pilih format Blogger yang akan diputar.
 * Mengembalikan null bila halaman tidak memuat format yang dikenal;
 * `definiteEmpty` membedakan halaman sehat tanpa format (label lama
 * harus dicabut) dari kegagalan jaringan/timeout (tidak membuktikan
 * apa pun, label lama tidak disentuh).
 */
export async function extractBloggerMedia(
  targetUrl: string,
): Promise<{ media: BloggerMedia | null; definiteEmpty: boolean }> {
  const hit = bloggerMediaCache.get(targetUrl);
  if (hit && Date.now() - hit.at < 20 * 60 * 1000) {
    return { media: hit.media, definiteEmpty: false };
  }
  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      headers: {
        "User-Agent": BLOGGER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { media: null, definiteEmpty: false };
  }
  if (!upstream.ok) {
    return { media: null, definiteEmpty: upstream.status === 404 || upstream.status === 410 };
  }
  const setCookie =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie().join("; ")
      : upstream.headers.get("set-cookie") || "";
  const cookie = setCookie
    .split(/,(?=[^;]+?=)/)
    .map((part) => part.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
  const formats = parseBloggerFormats(await upstream.text());
  if (formats.length === 0) return { media: null, definiteEmpty: true };

  // Verifikasi dari itag tertinggi: yang pertama terbukti melayani
  // Range adalah yang diputar dan dilabeli. Hasil "unknown"
  // (timeout/5xx) tidak membuktikan mati: format itu tetap dipilih
  // pemutar, tetapi labelnya tidak diklaim terverifikasi.
  for (const format of formats) {
    const verdict = await verifyFormat(format.url, cookie);
    if (verdict === "dead") continue;
    const media: BloggerMedia = {
      mediaUrl: format.url,
      cookie,
      itag: format.itag,
      quality: bloggerItagQuality(format.itag) ?? "Auto",
      verified: verdict === "ok",
    };
    if (media.verified) bloggerMediaCache.set(targetUrl, { media, at: Date.now() });
    return { media, definiteEmpty: false };
  }
  // Semua format terbukti mati dari Worker: tidak ada yang bisa
  // diputar lewat jalur ini, label lama dicabut.
  return { media: null, definiteEmpty: true };
}
