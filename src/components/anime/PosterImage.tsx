import { useEffect, useState } from "react";
import { posterProxyUrl, posterSrcSet, resizedPosterUrl } from "@/lib/poster";

/**
 * Gambar poster dengan rantai fallback yang ujungnya tidak pernah
 * rusak: varian seukuran tampil (srcSet), lalu image-proxy rantai
 * penuh (poster asli dengan Referer benar, cover Kitsu terverifikasi
 * judul, AniList, SVG berjudul). Sebelumnya ujungnya URL poster
 * langsung, jadi poster mati/hotlink-diblokir tampil kotak putih
 * berisi teks alt (thumbnail dropdown pencarian, kartu riwayat).
 */
export function PosterImage({
  poster,
  title,
  alt,
  className,
  loading = "lazy",
  sizes = "(max-width: 767px) 152px, 176px",
  widths = [240, 360, 480],
}: {
  poster?: string | null;
  title: string;
  alt?: string;
  className?: string;
  loading?: "lazy" | "eager";
  sizes?: string;
  widths?: number[];
}) {
  // Tahap fallback: 0 varian seukuran tampil, 1 image-proxy poster
  // asli (rantai Kitsu/AniList/SVG di server), 2 image-proxy judul
  // saja (cover Kitsu terverifikasi) bila tahap 1 pun gagal jaringan.
  const [stage, setStage] = useState(0);
  useEffect(() => setStage(0), [poster, title]);
  const failed = stage > 0;
  const src =
    stage === 0
      ? resizedPosterUrl(poster, title, widths[0] ?? 240)
      : stage === 1
        ? posterProxyUrl(poster, title)
        : posterProxyUrl(null, title);
  return (
    <img
      src={src}
      srcSet={failed ? undefined : posterSrcSet(poster, title, widths)}
      sizes={failed ? undefined : sizes}
      alt={alt ?? title}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => {
        if (stage < 2) setStage(stage + 1);
      }}
    />
  );
}
