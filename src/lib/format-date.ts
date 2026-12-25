// Format tanggal rilis konsisten Bahasa Indonesia di semua permukaan.
// Sumber memberi campuran: ISO mentah ("2017-10-02T17:00:00.000Z"),
// "10 Jan 2026", "Oct 2, 2017", teks jadwal siap tampil, label episode.
// Yang bisa diparse sebagai tanggal ditampilkan "2 Okt 2017"; teks lain
// (label episode, jadwal berisi jam WIB) diteruskan apa adanya.
const ISO_LIKE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const DATE_LIKE =
  /^(\d{1,2}[\s/-]\w{3,9}[\s/-]\d{4}|\w{3,9}\s+\d{1,2},?\s+\d{4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})$/;

export function formatReleaseDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (!ISO_LIKE.test(text) && !DATE_LIKE.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
