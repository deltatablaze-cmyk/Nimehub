// Sinopsis bersih + Bahasa Indonesia.
//
// Bug user 19 Des 2026: bagian sinopsis berisi daftar episode dan
// sinopsis berbahasa Inggris. Akarnya parser sumber mengambil teks
// kontainer entry-content/description apa adanya — kontainer itu di
// banyak situs sumber juga memuat daftar tautan episode, metadata
// (genre/status/rilis), dan teks promosi; sumber berbahasa Inggris
// (Aniwatch, sebagian Samehadaku) menyajikan sinopsis Inggris.
//
// Modul ini: (1) membersihkan sinopsis dari daftar episode/metadata/
// promosi, menyisakan cerita; (2) mendeteksi bahasa Inggris vs
// Indonesia dari kata fungsi; (3) menerjemahkan Inggris -> Indonesia
// dengan cache persisten (hasil tidak diterjemahkan ulang tiap
// request). Sinopsis Indonesia dari sumber Sub Indo tetap diutamakan
// oleh pemanggil; terjemahan hanya jalan terakhir dan dilabeli jujur.
import { cached, readPersistentValue } from "./sources/cache.server";
import { getRequestEnv } from "./request-context.server";

const EPISODE_MARKER =
  /\b(?:daftar\s+episode|list\s+episode|episode\s+list|semua\s+episode|all\s+episodes)\b/i;
// Rangkaian label episode: "Episode 1 Episode 2 ..." / "Eps 1 Eps 2".
const EPISODE_RUN = /(?:\b(?:episode|eps?)\s*\d+\b[\s,·|/-]*){3,}/i;
const METADATA_LABEL =
  /^(?:genre|genres|status|tipe|type|rilis|released|aired|studio|produser|producers?|durasi|duration|skor|score|rating|japanese|sinonim|synonyms?|musim|season|total\s+episode|episodes?|hari|jadwal)\s*[:：]/i;
const PROMO =
  /(?:tonton\s+streaming|nonton\s+anime|streaming\s+anime|download\s+anime|unduh\s+anime|subtitle\s+indonesia\s+(?:terbaru|terlengkap)|kualitas\s+hd|di\s+(?:samehadaku|nontonanime|gomunime|stucknime|nimegami|aniwatch)\b|meet\s+my\s+anime|keep\s+a\s+list|carry\s+on\s+from\s+the\s+exact\s+episode|written\s+by\s+mal\s+rewrite)/i;

export function cleanSynopsis(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = raw
    .replace(/\[(?:written by|source)[^\]]*\]/gi, " ")
    .replace(/\(source:[^)]*\)/gi, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ")
    .replace(/^(?:sinopsis|synopsis|deskripsi|description)\s*[:：-]?\s*/i, "")
    .trim();
  if (!text) return null;

  // Potong ekor daftar episode: semua sesudah penanda daftar episode
  // atau rangkaian label episode bukan sinopsis cerita.
  const markerAt = text.search(EPISODE_MARKER);
  if (markerAt > 40) text = text.slice(0, markerAt).trim();
  const runAt = text.search(EPISODE_RUN);
  if (runAt > 40) text = text.slice(0, runAt).trim();

  // Saring per kalimat: buang kalimat metadata/promosi/label episode.
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => {
      if (METADATA_LABEL.test(s)) return false;
      if (PROMO.test(s) && s.length < 220) return false;
      // Kalimat yang isinya label episode saja / dominan label episode.
      const epLabels = s.match(/\b(?:episode|eps?)\s*\d+\b/gi)?.length ?? 0;
      if (epLabels >= 2) return false;
      if (epLabels === 1 && s.length < 80) return false;
      // Baris metadata tanpa titik: "Genre: Action, Comedy Status: ..."
      if ((s.match(/\b(?:genre|status|studio|rilis|durasi|tipe)\s*:/gi)?.length ?? 0) >= 2)
        return false;
      return true;
    });

  // Dedupe kalimat berulang (kontainer ganda / loop terjemahan).
  const seenSent = new Set<string>();
  const deduped = sentences.filter((s) => {
    const key = s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seenSent.has(key)) return false;
    seenSent.add(key);
    return true;
  });
  let out = deduped.join(" ").trim();
  // Sisa metadata menempel di akhir tanpa pemisah kalimat.
  out = out
    .replace(/\s+(?:genre|status|tipe|rilis|studio|durasi|produser)\s*[:：][^.]*$/i, "")
    .replace(/\s+(?:daftar\s+episode|list\s+episode).*$/i, "")
    .trim();
  if (out.length < 25) return null;
  return out;
}

const EN_WORDS = new Set(
  "the a an and or of to in is are was were with his her their he she they it as at on for from by who when after before into this that but not one two young world life story season second first".split(
    " ",
  ),
);
const ID_WORDS = new Set(
  "yang dan di ke dari dengan untuk adalah ini itu seorang ketika setelah sebelum dalam pada tidak akan juga karena menjadi dunia hidup cerita musim kedua pertama dia mereka ia nya telah oleh sebagai tentang".split(
    " ",
  ),
);

export function synopsisLanguage(text: string): "id" | "en" | "unknown" {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  let en = 0;
  let id = 0;
  for (const w of words) {
    if (EN_WORDS.has(w)) en++;
    if (ID_WORDS.has(w)) id++;
  }
  if (id >= 3 && id >= en) return "id";
  if (en >= 3 && en > id) return "en";
  // Sinopsis sangat pendek ("Second season of Black Clover."):
  // kata fungsi Inggris tanpa kata Indonesia = Inggris.
  if (en >= 1 && id === 0) return "en";
  if (id >= 1 && en === 0) return "id";
  return "unknown";
}

function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}


// Pasca-perbaikan pola terjemahan mesin yang terbukti janggal:
// kata/frasa berulang berdampingan, kata Inggris sisa yang umum,
// spasi tanda baca. Umum, bukan tambal satu judul.
export function polishTranslation(text: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  out = out
    .replace(/\bpingsan karena shock\b/gi, "pingsan karena terkejut")
    .replace(/\bshock\b/gi, "terkejut")
    .replace(/\bmasing-masing\s+([^.!?]{0,60}?)\s+masing-masing\b/gi, "masing-masing $1")
    .replace(/\b(\w+(?:-\w+)?)(\s+\1\b)+/gi, "$1")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([.!?])([A-Z])/g, "$1 $2")
    .trim();
  return out ? out.charAt(0).toUpperCase() + out.slice(1) : out;
}

async function translateChunk(chunk: string): Promise<string | null> {
  // Pola pendek musim diterjemahkan lokal DULU: Workers AI m2m100
  // membalik urutan nama judul pada pola ini ("Third season of Spy x
  // Family" -> "Musim ketiga Family Spy X", terbukti 19 Des 2026).
  const seasonFirst = chunk.match(/^(?:the\s+)?(first|second|third|fourth|fifth|sixth|final)\s+season\s+of\s+(.+?)\.?$/i);
  if (seasonFirst) {
    const ord: Record<string, string> = {
      first: "pertama", second: "kedua", third: "ketiga",
      fourth: "keempat", fifth: "kelima", sixth: "keenam", final: "terakhir",
    };
    return `Musim ${ord[seasonFirst[1].toLowerCase()]} dari ${seasonFirst[2]}.`;
  }
  // Workers AI (binding AI) jalur utama: tanpa key eksternal,
  // hasil di-cache persisten 30 hari oleh pemanggil.
  // Workers AI dicoba dua kali: kegagalan sesaat (kuota/rate sesaat)
  // tidak boleh langsung menjatuhkan sinopsis ke Inggris mentah.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const env = getRequestEnv() as { AI?: { run: (m: string, i: unknown) => Promise<{ translated_text?: string }> } } | undefined;
      if (env?.AI?.run) {
        const out = await env.AI.run("@cf/meta/m2m100-1.2b", {
          text: chunk,
          source_lang: "en",
          target_lang: "id",
        });
        const text = out?.translated_text?.trim();
        if (text && synopsisLanguage(text) !== "en") return text;
      } else break;
    } catch { /* coba lagi / lanjut jalur publik */ }
  }
  // Jalur 1: endpoint terjemahan Google (gtx) — dari Worker biasanya
  // lolos, dari IP yang kena sorry ia membalas HTML dan kita lanjut.
  try {
    const gtx = await fetch(
      "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=id&dt=t&q=" +
        encodeURIComponent(chunk),
      { signal: AbortSignal.timeout(6000), headers: { "User-Agent": "Mozilla/5.0" } },
    );
    if (gtx.ok) {
      const data = (await gtx.json()) as unknown;
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const out = data[0]
          .map((seg) => (Array.isArray(seg) ? String(seg[0] ?? "") : ""))
          .join("")
          .trim();
        if (out) return out;
      }
    }
  } catch {
    // lanjut MyMemory
  }
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(chunk) +
    "&langpair=en|id";
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      responseStatus?: number | string;
      responseData?: { translatedText?: string };
    };
    const out = data.responseData?.translatedText?.trim();
    if (!out || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(out)) return null;
    if (String(data.responseStatus) !== "200") return null;
    return out;
  } catch {
    return null;
  }
}

/**
 * Terjemahkan sinopsis Inggris ke Indonesia, hasil di-cache persisten
 * 30 hari per teks. Mengembalikan null bila layanan terjemahan tidak
 * tersedia/kuota habis — pemanggil yang memutuskan fallback jujurnya.
 */
// Chunk yang gagal diterjemahkan utuh dipecah per kalimat dan dicoba
// lagi: satu kalimat bermasalah tidak menggagalkan seluruh sinopsis.
async function translateChunkRetry(chunk: string): Promise<string | null> {
  const direct = await translateChunk(chunk);
  if (direct) return direct;
  const sentences = chunk.split(/(?<=[.!?…])\s+/).filter(Boolean);
  if (sentences.length <= 1) return null;
  const parts: string[] = [];
  for (const sentence of sentences) {
    const part = await translateChunk(sentence);
    if (!part) return null;
    parts.push(part);
  }
  return parts.join(" ");
}

export async function translateSynopsisToId(text: string): Promise<string | null> {
  const key = `synopsis-id-v3:${hashText(text)}:${text.length}`;
  return cached(
    key,
    30 * 24 * 60 * 60 * 1000,
    async () => {
      // Hasil Indonesia baik dari versi cache lama tidak dibuang:
      // bump versi kunci pernah membuang terjemahan Spy x Family S3
      // yang sudah benar lalu jalur baru gagal sesaat (19 Des 2026).
      for (const legacy of ["synopsis-id-v2", "synopsis-id-v1", "synopsis-id"]) {
        const old = await readPersistentValue<string>(
          `${legacy}:${hashText(text)}:${text.length}`,
        ).catch(() => undefined);
        const cleaned = old ? cleanSynopsis(polishTranslation(old)) : null;
        if (cleaned && synopsisLanguage(cleaned) !== "en") return cleaned;
      }
      // MyMemory membatasi panjang query anonim; potong per kalimat.
      const chunks: string[] = [];
      let cur = "";
      for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
        if ((cur + " " + sentence).trim().length > 300 && cur) {
          chunks.push(cur.trim());
          cur = sentence;
        } else {
          cur = `${cur} ${sentence}`;
        }
      }
      if (cur.trim()) chunks.push(cur.trim());
      // Chunk diterjemahkan paralel: berurutan bisa melewati
      // tenggat sinopsis detail lalu kosong (Omae Gotoki).
      const translatedChunks = await Promise.all(
        chunks.slice(0, 10).map((chunk) => translateChunkRetry(chunk)),
      );
      if (translatedChunks.some((c) => !c)) return null;
      const parts = translatedChunks as string[];
      const out = cleanSynopsis(polishTranslation(parts.join(" ")));
      return out && synopsisLanguage(out) !== "en" ? out : null;
    },
    { persistent: true, shouldCache: (v) => Boolean(v) },
  ).catch(() => null);
}
