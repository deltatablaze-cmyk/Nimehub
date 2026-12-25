// Konfigurasi Clerk (auth Nimehub sejak 24 Des 2026).
// Publishable key aman tampil di client dan di-inline Vite saat build
// dari VITE_CLERK_PUBLISHABLE_KEY (.env.local hasil `clerk env pull`).
// CLERK_SECRET_KEY tidak pernah ada di file ini / bundle client:
// ia hanya hidup sebagai secret Worker dan dibaca kode server.
export const clerkPublishableKey: string =
  (typeof import.meta !== "undefined" && import.meta.env
    ? (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)
    : undefined) ?? "";

// Kunci login streaming hanya aktif bila keys benar-benar terpasang.
// Tanpa keys situs berperilaku seperti sebelum Clerk (terbuka), supaya
// deploy kode ini sebelum `clerk auth login` + env pull tidak mengunci
// semua pengunjung keluar. Begitu keys terpasang dan dideploy ulang,
// watch/stream/proxy otomatis terkunci di sisi server.
export const clerkConfigured = /^pk_(test|live)_/.test(clerkPublishableKey);

export const CLERK_SIGN_IN_PATH = "/masuk";
export const CLERK_SIGN_UP_PATH = "/daftar";

// Hanya path internal yang boleh jadi tujuan kembali setelah login.
// Mencegah open-redirect lewat ?redirect_url=https://situs-jahat.
export function safeRedirectPath(raw: unknown, fallback = "/"): string {
  if (typeof raw !== "string" || !raw) return fallback;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    return fallback;
  }
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  // Jangan kembali ke panel login itu sendiri (loop).
  if (
    value === CLERK_SIGN_IN_PATH ||
    value.startsWith(`${CLERK_SIGN_IN_PATH}/`) ||
    value.startsWith(`${CLERK_SIGN_IN_PATH}?`) ||
    value === CLERK_SIGN_UP_PATH ||
    value.startsWith(`${CLERK_SIGN_UP_PATH}/`) ||
    value.startsWith(`${CLERK_SIGN_UP_PATH}?`)
  ) {
    return fallback;
  }
  return value;
}

export function signInUrlFor(returnPath: string): string {
  return `${CLERK_SIGN_IN_PATH}?redirect_url=${encodeURIComponent(safeRedirectPath(returnPath))}`;
}

// Domain Frontend API Clerk diturunkan dari publishable key
// (pk_(test|live)_ + base64 "<host>$"). Dipakai CSP di server.ts
// agar script Clerk diizinkan dari host persisnya, bukan wildcard.
export function clerkFrontendApiHost(publishableKey: string): string | null {
  const match = /^pk_(?:test|live)_(.+)$/.exec(publishableKey.trim());
  if (!match) return null;
  try {
    const decoded =
      typeof atob === "function"
        ? atob(match[1])
        : Buffer.from(match[1], "base64").toString("utf8");
    const host = decoded.replace(/\$$/, "").trim().toLowerCase();
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}
