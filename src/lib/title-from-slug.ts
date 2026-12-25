// Judul manusiawi dari slug id, dipakai sebagai fallback judul tab/meta
// sebelum data anime asli termuat (audit 18 Des 2026: judul tab masih
// slug mentah seperti "sh_black clover 2nd season"). Data asli dari
// loader/client tetap yang utama; ini hanya jembatan yang jujur.
const SOURCE_PREFIX = /^(sh|nn|aw|gm|ai|stk|st|ng|ks|od|na|ep)_/;

export function titleFromSlug(id: string): string {
  let slug = id.trim();
  // Buang awalan sumber/episode berurutan: sh_, nn_ep_, aw_ep_, dst.
  while (SOURCE_PREFIX.test(slug)) slug = slug.replace(SOURCE_PREFIX, "");
  // Hash Aniwatch di depan slug: aw_5e7e2-jujutsu-kaisen
  slug = slug.replace(/^([a-z0-9]{5,6})-(?=[a-z])/i, (m, hash: string) =>
    (/[a-z]/i.test(hash) && /\d/.test(hash)) || /^0\d{4,5}$/.test(hash) ? "" : m,
  );
  slug = slug
    .replace(/-subtitle-indonesia$/i, "")
    .replace(/-sub-indo(?:-ep-?\d+)?$/i, "")
    .replace(/-ep-?\d+$/i, "")
    // Hash pendek Aniwatch di ekor id episode: ...-episode-1-d0e4a
    .replace(/-([a-f0-9]{5,6})$/i, (m, hash: string) =>
      /[a-f]/i.test(hash) && /\d/.test(hash) ? "" : m,
    );
  const words = slug.split(/[-_]+/).filter(Boolean);
  return words
    .map((word) => {
      if (/^\d+(st|nd|rd|th)$/i.test(word)) return word.toLowerCase();
      if (/^(ii|iii|iv|vi|vii|viii|ix|xi|xii)$/i.test(word)) return word.toUpperCase();
      if (/^(tv|ova|ona|bd|hd|sd)$/i.test(word)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

export function episodeNumberFromSlug(id: string): number | null {
  const match = id.match(/episode[-_](\d+)/i) ?? id.match(/[-_]ep[-_]?(\d+)/i);
  return match ? Number(match[1]) : null;
}
