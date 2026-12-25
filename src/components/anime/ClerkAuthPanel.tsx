import { Link } from "@tanstack/react-router";
import { SignIn, SignUp } from "@clerk/tanstack-react-start";
import {
  CLERK_SIGN_IN_PATH,
  CLERK_SIGN_UP_PATH,
  clerkConfigured,
  safeRedirectPath,
} from "@/lib/clerk-config";

// Panel login/daftar Clerk di dalam Nimehub. Setelah berhasil,
// pengguna kembali ke episode yang tadi dituju (redirect_url yang
// sudah divalidasi path internal saja).
export function ClerkAuthPanel({
  mode,
  redirectUrl,
}: {
  mode: "sign-in" | "sign-up";
  redirectUrl?: string;
}) {
  const returnPath = safeRedirectPath(redirectUrl);
  const isSignIn = mode === "sign-in";

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center px-4 py-10 sm:py-14">
      <h1 className="font-display text-center text-2xl font-black tracking-tight text-foreground">
        {isSignIn ? "Masuk untuk menonton" : "Buat akun NimeHub"}
      </h1>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        {isSignIn
          ? "Streaming di NimeHub khusus untuk pengguna yang sudah masuk. Setelah masuk, kamu langsung kembali ke episode yang tadi dibuka."
          : "Daftar sekali, lalu semua episode bisa ditonton. Setelah daftar, kamu langsung kembali ke episode yang tadi dibuka."}
      </p>

      <div className="mt-6 w-full">
        {clerkConfigured ? (
          isSignIn ? (
            <SignIn
              routing="path"
              path={CLERK_SIGN_IN_PATH}
              signUpUrl={`${CLERK_SIGN_UP_PATH}?redirect_url=${encodeURIComponent(returnPath)}`}
              fallbackRedirectUrl={returnPath}
              appearance={clerkAppearance}
            />
          ) : (
            <SignUp
              routing="path"
              path={CLERK_SIGN_UP_PATH}
              signInUrl={`${CLERK_SIGN_IN_PATH}?redirect_url=${encodeURIComponent(returnPath)}`}
              fallbackRedirectUrl={returnPath}
              appearance={clerkAppearance}
            />
          )
        ) : (
          <div className="rounded-2xl border border-border bg-card p-5 text-center text-sm text-muted-foreground">
            Login belum aktif: kunci Clerk belum terpasang di server.
            Jelajahi katalog tetap bisa seperti biasa.
            <div className="mt-4">
              <Link
                to="/"
                className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Kembali ke Beranda
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Font situs saja: Plus Jakarta Sans (judul) + Nunito Sans (isi).
const clerkAppearance = {
  variables: {
    fontFamily: '"Nunito Sans", ui-sans-serif, system-ui, sans-serif',
    fontFamilyButtons: '"Nunito Sans", ui-sans-serif, system-ui, sans-serif',
  },
  elements: {
    rootBox: "w-full",
    cardBox: "w-full shadow-none",
    headerTitle: "font-display",
  },
} as const;
