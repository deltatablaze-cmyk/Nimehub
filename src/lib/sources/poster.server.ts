const anilistCache = new Map<string, string>();
const kitsuCache = new Map<string, string>();

/**
 * Strips WordPress and CDN downscaled thumbnail dimensions and resize parameters
 * to retrieve the original high-definition (HD) master image.
 * Examples:
 *   - anime-150x225.jpg -> anime.jpg
 *   - poster-300x450.webp -> poster.webp
 *   - image.jpg?resize=150,225 -> image.jpg
 */
export function cleanToHdPosterUrl(url: string | null | undefined): string {
  if (!url) return "";
  let clean = url.trim();

  // Strip WordPress thumbnail dimension suffixes: -300x450, -150x225, -215x320, -175x250, etc.
  clean = clean.replace(/-\d+x\d+(\.(?:jpg|jpeg|png|webp|avif))/i, "$1");

  // Strip CDN downscaling query parameters like resize, fit, w, h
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

export function generateFallbackSvg(title?: string): string {
  const safeTitle = (title || "Anime").replace(/[<>&"']/g, "");
  const displayTitle = safeTitle.length > 24 ? safeTitle.slice(0, 23) + "…" : safeTitle;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#141824"/>
        <stop offset="50%" stop-color="#0e1017"/>
        <stop offset="100%" stop-color="#1a1d2c"/>
      </linearGradient>
      <linearGradient id="glow" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#e11d48" stop-opacity="0.9"/>
        <stop offset="100%" stop-color="#f43f5e" stop-opacity="0.4"/>
      </linearGradient>
    </defs>
    <rect width="300" height="450" fill="url(#bg)"/>
    <circle cx="150" cy="180" r="48" fill="#e11d48" fill-opacity="0.12"/>
    <polygon points="144,165 144,195 166,180" fill="#e11d48"/>
    <rect x="20" y="420" width="260" height="4" rx="2" fill="url(#glow)"/>
    <text x="150" y="270" text-anchor="middle" fill="#ffffff" font-family="'Nunito Sans', system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" opacity="0.95">
      ${displayTitle}
    </text>
    <text x="150" y="295" text-anchor="middle" fill="#94a3b8" font-family="'Nunito Sans', system-ui, -apple-system, sans-serif" font-size="11" font-weight="500">
      NimeHub
    </text>
  </svg>`;
}

export async function fetchAniListCover(title: string): Promise<string | null> {
  const cleanTitle = title
    .replace(/^nonton\s+(anime\s+)?/i, "")
    .replace(/\s+episode\s+\d+.*$/i, "")
    .replace(/\s+sub\s+indo.*$/i, "")
    .replace(/\s+subtitle\s+indonesia.*$/i, "")
    .replace(/\s*\(?(tv|movie|ova|ona)\)?$/i, "")
    .trim();
  if (!cleanTitle) return null;

  const cacheKey = cleanTitle.toLowerCase();
  if (anilistCache.has(cacheKey)) {
    return anilistCache.get(cacheKey) || null;
  }

  const query = `
    query ($search: String) {
      Media(search: $search, type: ANIME) {
        coverImage { extraLarge large medium }
        bannerImage
      }
    }
  `;

  const candidates = [cleanTitle];
  if (cleanTitle.includes(":")) candidates.push(cleanTitle.split(":")[0]!.trim());
  if (cleanTitle.includes("–")) candidates.push(cleanTitle.split("–")[0]!.trim());
  if (cleanTitle.includes("-")) candidates.push(cleanTitle.split("-")[0]!.trim());

  for (const candidate of candidates) {
    if (!candidate || candidate.length < 3) continue;
    try {
      const res = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables: { search: candidate } }),
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            Media?: {
              coverImage?: { extraLarge?: string; large?: string; medium?: string };
              bannerImage?: string;
            };
          };
        };
        const url =
          json.data?.Media?.coverImage?.extraLarge ||
          json.data?.Media?.coverImage?.large ||
          json.data?.Media?.coverImage?.medium;
        if (url) {
          anilistCache.set(cacheKey, url);
          return url;
        }
      }
    } catch {
      // Timeout or network error
    }
  }

  anilistCache.set(cacheKey, "");
  return null;
}

function normalizeCoverTitle(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function coverMatchScore(wanted: string, candidate: string): number {
  const w = normalizeCoverTitle(wanted);
  const c = normalizeCoverTitle(candidate);
  if (!w || !c) return 0;
  if (w === c) return 100;
  const strip = (x: string) =>
    x.replace(/\b(season|part|cour)\s*\d+\b/g, " ").replace(/\s+/g, " ").trim();
  if (strip(w) && strip(w) === strip(c)) return 90;
  const wt = new Set(w.split(" ").filter((x) => x.length > 2));
  const ct = new Set(c.split(" ").filter((x) => x.length > 2));
  if (!wt.size) return 0;
  let hit = 0;
  for (const x of wt) if (ct.has(x)) hit++;
  return Math.round((hit / wt.size) * 80);
}

/**
 * Cover cadangan dari Kitsu. AniList membalas 403 dari Worker
 * (terbukti), sedangkan Kitsu terjangkau dari Worker (dipakai
 * enrichment genre). Judul hasil harus cocok (skor >= 70) supaya
 * poster tidak tertukar anime lain yang judulnya mirip.
 */
export async function fetchKitsuCover(title: string): Promise<string | null> {
  const cleanTitle = title
    .replace(/\s+episode\s+\d+.*$/i, "")
    .replace(/\s+sub\s+indo.*$/i, "")
    .replace(/\s+subtitle\s+indonesia.*$/i, "")
    .trim();
  if (!cleanTitle || cleanTitle.length < 3) return null;
  const cacheKey = cleanTitle.toLowerCase();
  if (kitsuCache.has(cacheKey)) return kitsuCache.get(cacheKey) || null;
  const variants = [
    cleanTitle,
    cleanTitle.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(),
    cleanTitle.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim(),
    cleanTitle.split(":")[0]?.trim() ?? "",
  ].filter((v, i, arr) => v && v.length >= 3 && arr.indexOf(v) === i);
  for (const variant of variants.slice(0, 4)) {
    try {
      const res = await fetch(
        `https://kitsu.io/api/edge/anime?filter%5Btext%5D=${encodeURIComponent(variant)}&page%5Blimit%5D=5`,
        {
          headers: {
            Accept: "application/vnd.api+json",
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          },
          signal: AbortSignal.timeout(3000),
        },
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: {
          attributes?: {
            canonicalTitle?: string;
            titles?: Record<string, string | null>;
            abbreviatedTitles?: string[];
            posterImage?: { original?: string; large?: string; medium?: string };
          };
        }[];
      };
      let best: { score: number; url: string } | null = null;
      for (const media of json.data ?? []) {
        const names = [
          media.attributes?.canonicalTitle,
          ...Object.values(media.attributes?.titles ?? {}),
          ...(media.attributes?.abbreviatedTitles ?? []),
        ].filter(Boolean) as string[];
        const bareTitle = cleanTitle.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
        const score = Math.max(
          0,
          ...names.flatMap((n) => [coverMatchScore(cleanTitle, n), coverMatchScore(bareTitle, n)]),
        );
        const url =
          media.attributes?.posterImage?.large ||
          media.attributes?.posterImage?.original ||
          media.attributes?.posterImage?.medium;
        if (score >= 70 && url && (!best || score > best.score)) best = { score, url };
      }
      if (best) {
        kitsuCache.set(cacheKey, best.url);
        return best.url;
      }
    } catch {
      // varian berikutnya
    }
  }
  kitsuCache.set(cacheKey, "");
  return null;
}

export function formatSafePoster(rawPoster: string | null | undefined, title: string): string {
  const cleaned = cleanToHdPosterUrl(rawPoster);
  if (cleaned.startsWith("/api/image-proxy")) return cleaned;
  if (
    cleaned &&
    /^https?:\/\//i.test(cleaned) &&
    !cleaned.includes("xyz-api.animein.net") &&
    !cleaned.endsWith("/images/poster/.webp") &&
    !cleaned.includes("default-poster") &&
    !cleaned.includes("no-poster.svg")
  ) {
    // Lihat getSafePosterUrl: poster nimegami.id dilewatkan image-proxy
    // karena muat langsung dari browser pengguna sering gagal.
    if (/^https?:\/\/([^/]+\.)?nimegami\.id\//i.test(cleaned)) {
      return `/api/image-proxy?title=${encodeURIComponent(title)}&url=${encodeURIComponent(cleaned)}`;
    }
    return cleaned;
  }
  return `/api/image-proxy?title=${encodeURIComponent(title)}&url=${encodeURIComponent(cleaned)}`;
}
