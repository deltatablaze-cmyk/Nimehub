// Penjaga auth server-side untuk jalur streaming (24 Des 2026).
// Streaming dikunci sebelum login: watch route, server function yang
// mengeluarkan daftar server/stream/batch, dan proxy pemutaran hanya
// melayani sesi Clerk yang valid. Browsing (beranda, detail, genre,
// jadwal, berita, pencarian, poster) tetap publik.
//
// Dua jalur verifikasi:
// 1. CLERK_SECRET_KEY terpasang -> auth() SDK Clerk (middleware).
// 2. Hanya publishable key -> token sesi __session diverifikasi
//    tanda tangannya terhadap JWKS publik Frontend API Clerk,
//    plus issuer, masa berlaku, dan azp. Ini cara resmi Clerk
//    untuk verifikasi manual tanpa SDK backend.
// Tanpa publishable key sama sekali kunci tidak aktif, supaya kode
// bisa dideploy sebelum keys siap tanpa mengunci semua orang keluar.
import { auth } from "@clerk/tanstack-react-start/server";
import { getRequest } from "@tanstack/react-start/server";
import { clerkFrontendApiHost, clerkPublishableKey } from "./clerk-config";

function serverPublishableKey(): string {
  return (
    clerkPublishableKey ||
    process.env.VITE_CLERK_PUBLISHABLE_KEY ||
    process.env.CLERK_PUBLISHABLE_KEY ||
    ""
  );
}

export function clerkLockActive(): boolean {
  return Boolean(serverPublishableKey());
}

function hasSecretKey(): boolean {
  return Boolean(process.env.CLERK_SECRET_KEY);
}

// --- Verifikasi JWT sesi via JWKS publik Clerk ---
interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
}

let jwksCache: { host: string; keys: Jwk[]; fetchedAt: number } | null = null;

async function fetchJwks(host: string): Promise<Jwk[]> {
  if (
    jwksCache &&
    jwksCache.host === host &&
    Date.now() - jwksCache.fetchedAt < 10 * 60 * 1000
  ) {
    return jwksCache.keys;
  }
  try {
    const res = await fetch(`https://${host}/.well-known/jwks.json`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(`JWKS ${res.status}`);
    const body = (await res.json()) as { keys?: Jwk[] };
    const keys = body.keys ?? [];
    jwksCache = { host, keys, fetchedAt: Date.now() };
    return keys;
  } catch (error) {
    // Cache basi lebih baik daripada mengunci semua penonton
    // karena JWKS lambat sesaat; tanda tangan tetap diverifikasi.
    if (jwksCache && jwksCache.host === host && jwksCache.keys.length > 0) {
      return jwksCache.keys;
    }
    throw error;
  }
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function parseJwtPart(value: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as Record<
    string,
    unknown
  >;
}

// Mengembalikan sub (user_id Clerk) HANYA setelah tanda tangan
// token terbukti valid; klaim payload tidak pernah dipercaya
// sebelum crypto.subtle.verify sukses. null bila tidak valid.
async function verifySessionToken(
  token: string,
  requestOrigin: string,
): Promise<string | null> {
  const host = clerkFrontendApiHost(serverPublishableKey());
  if (!host) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = parseJwtPart(parts[0]);
    payload = parseJwtPart(parts[1]);
  } catch {
    return null;
  }
  if (header["alg"] !== "RS256") return null;
  // Issuer harus Frontend API instance ini persis.
  if (payload["iss"] !== `https://${host}`) return null;
  const now = Math.floor(Date.now() / 1000);
  const exp = typeof payload["exp"] === "number" ? payload["exp"] : 0;
  const nbf = typeof payload["nbf"] === "number" ? payload["nbf"] : 0;
  if (!exp || exp <= now || nbf > now + 60) return null;
  if (typeof payload["sub"] !== "string" || !payload["sub"]) return null;
  // azp (authorized party) bila ada harus origin situs ini.
  const azp = payload["azp"];
  if (typeof azp === "string" && azp && azp !== requestOrigin) return null;

  const keys = await fetchJwks(host);
  const jwk =
    keys.find((k) => k.kid === header["kid"]) ??
    (keys.length === 1 ? keys[0] : undefined);
  if (!jwk?.n || !jwk?.e) return null;
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    base64UrlToBytes(parts[2]) as BufferSource,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`) as BufferSource,
  );
  return verified ? (payload["sub"] as string) : null;
}

function sessionTokenFromRequest(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) return authHeader.slice(7).trim();
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "__session") return decodeURIComponent(rest.join("="));
  }
  return null;
}

export async function isClerkAuthenticated(request: Request): Promise<boolean> {
  // Perilaku lama proxy dipertahankan: tanpa publishable key kunci
  // tidak aktif. Endpoint aktivitas TIDAK memakai ini; ia wajib
  // getClerkUserId() non-null.
  if (!clerkLockActive()) return true;
  return (await getClerkUserId(request)) !== null;
}

// user_id Clerk dari sesi terverifikasi, atau null. Tanpa
// publishable key hasilnya null (bukan "dianggap login"), supaya
// data aktivitas tidak pernah ditulis tanpa pemilik yang terbukti.
export async function getClerkUserId(request: Request): Promise<string | null> {
  if (!clerkLockActive()) return null;
  const token = sessionTokenFromRequest(request);
  if (!token) return null;
  try {
    return await verifySessionToken(token, new URL(request.url).origin);
  } catch {
    return null;
  }
}

// Untuk server function TanStack yang mengeluarkan stream
// (fetchStream, fetchResolveServer, fetchBatch): tanpa sesi valid
// berhenti 401 sebelum URL stream apa pun dibuat. Pengalihan ke
// panel login dilakukan beforeLoad route watch/download.
export async function requireClerkUser(): Promise<void> {
  if (!clerkLockActive()) return;
  if (hasSecretKey()) {
    const { isAuthenticated, userId } = await auth();
    if (isAuthenticated && userId) return;
    throw clerkUnauthorizedResponse();
  }
  const request = getRequest();
  if (request && (await isClerkAuthenticated(request))) return;
  throw clerkUnauthorizedResponse();
}

// Keadaan auth untuk beforeLoad route: true bila boleh menonton
// (sudah login, atau Clerk belum terkonfigurasi keys-nya).
export async function clerkCanWatch(): Promise<boolean> {
  if (!clerkLockActive()) return true;
  if (hasSecretKey()) {
    const { isAuthenticated, userId } = await auth();
    return Boolean(isAuthenticated && userId);
  }
  const request = getRequest();
  return request ? isClerkAuthenticated(request) : false;
}

export function clerkUnauthorizedResponse(): Response {
  return new Response(
    JSON.stringify({ error: "Login dulu untuk menonton." }),
    {
      status: 401,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "private, no-store",
      },
    },
  );
}
