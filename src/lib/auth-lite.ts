import { useEffect, useState } from "react";
import rawFirebaseConfig from "../../firebase-applet-config.json";

// Versi ringan useAuth untuk header/root: SDK Firebase (556 KB) tidak
// lagi ikut bundle awal. Tanpa config asli (keadaan sekarang) user
// adalah tamu lokal dan SDK tidak pernah dimuat; dengan config asli
// SDK dimuat dinamis sesudah halaman tampil.
const env =
  typeof import.meta !== "undefined" && import.meta.env
    ? import.meta.env
    : ({} as Record<string, string>);
export const firebaseConfiguredLite = Boolean(
  env.VITE_FIREBASE_API_KEY || rawFirebaseConfig.apiKey,
);

export interface LiteUser {
  uid: string;
  isGuest?: boolean;
}

function storedGuest(): LiteUser | null {
  if (typeof window === "undefined") return null;
  try {
    const item = localStorage.getItem("nonton-guest-user");
    return item ? (JSON.parse(item) as LiteUser) : null;
  } catch {
    return null;
  }
}

export function isGuestUserLite(user: unknown): boolean {
  return Boolean(
    user && typeof user === "object" && (user as { isGuest?: boolean }).isGuest === true,
  );
}

export function useAuthLite(): { user: LiteUser | null } {
  const [user, setUser] = useState<LiteUser | null>(null);
  useEffect(() => {
    setUser(storedGuest());
    const onGuest = () => setUser(storedGuest());
    window.addEventListener("guest-auth-changed", onGuest);
    let unsub: (() => void) | undefined;
    if (firebaseConfiguredLite) {
      void (async () => {
        try {
          const [{ initializeApp, getApps }, { getAuth, onAuthStateChanged }] =
            await Promise.all([import("firebase/app"), import("firebase/auth")]);
          const config = {
            apiKey: env.VITE_FIREBASE_API_KEY || rawFirebaseConfig.apiKey,
            authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || rawFirebaseConfig.authDomain,
            projectId: env.VITE_FIREBASE_PROJECT_ID || rawFirebaseConfig.projectId,
            storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || rawFirebaseConfig.storageBucket,
            messagingSenderId:
              env.VITE_FIREBASE_MESSAGING_SENDER_ID || rawFirebaseConfig.messagingSenderId,
            appId: env.VITE_FIREBASE_APP_ID || rawFirebaseConfig.appId,
          };
          const app = getApps().length ? getApps()[0]! : initializeApp(config);
          unsub = onAuthStateChanged(getAuth(app), (current) => {
            setUser(current ? { uid: current.uid } : storedGuest());
          });
        } catch {
          // SDK gagal dimuat: tetap mode tamu
        }
      })();
    }
    return () => {
      window.removeEventListener("guest-auth-changed", onGuest);
      unsub?.();
    };
  }, []);
  return { user };
}
