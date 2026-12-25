import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { SiteHeader } from "../components/anime/SiteHeader";
import { SiteFooter } from "../components/anime/SiteFooter";
import { BottomNav } from "../components/anime/BottomNav";
import { RealtimeNotifier } from "../components/social/RealtimeNotifier";
import { siteConfig } from "../lib/site-config";
import { ClerkProvider, useAuth } from "@clerk/tanstack-react-start";
import { initActivitySync } from "../lib/activity-sync";
import { idID } from "@clerk/localizations";
import {
  CLERK_SIGN_IN_PATH,
  CLERK_SIGN_UP_PATH,
  clerkConfigured,
  clerkPublishableKey,
} from "../lib/clerk-config";

function NotFoundComponent() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Halaman tidak ditemukan</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Halaman yang kamu cari tidak ada atau sudah dipindahkan.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Kembali ke Beranda
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error("Root ErrorComponent caught:", error);
  const router = useRouter();

  const handleReload = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    } else {
      router.invalidate();
      reset();
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center space-y-3.5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/15 text-destructive border border-destructive/20 shadow-xs">
          <svg
            className="h-7 w-7"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Halaman Gagal Dimuat</h1>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Terjadi kesalahan saat memproses data halaman. Silakan coba muat ulang halaman.
        </p>
        {error?.message ? (
          <p className="rounded-xl bg-secondary/60 p-2.5 text-left font-mono text-[11px] text-destructive border border-border/80 break-words">
            {error.message}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <button
            type="button"
            onClick={handleReload}
            className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition-all hover:bg-primary/90 shadow-sm cursor-pointer"
          >
            Muat Ulang Halaman
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-xl border border-border/80 bg-secondary/60 px-4 py-2 text-xs font-semibold text-foreground transition-all hover:bg-secondary"
          >
            Kembali ke Beranda
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1.0, viewport-fit=cover",
      },
      { name: "referrer", content: "no-referrer" },
      { title: siteConfig.name },
      { name: "description", content: siteConfig.description },
      { property: "og:title", content: siteConfig.name },
      { property: "og:description", content: siteConfig.description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: siteConfig.siteUrl },
      { property: "og:site_name", content: siteConfig.name },
      { property: "og:image", content: `${siteConfig.siteUrl}${siteConfig.ogImage}` },
      { property: "og:locale", content: "id_ID" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: siteConfig.name },
      { name: "twitter:description", content: siteConfig.description },
      { name: "twitter:image", content: `${siteConfig.siteUrl}${siteConfig.ogImage}` },
      { name: "theme-color", content: "#080808" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "icon", href: "/favicon.png", type: "image/png", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://clerk.nimehub.my.id", crossOrigin: "anonymous" },
      { rel: "preconnect", href: "https://images.weserv.nl", crossOrigin: "anonymous" },
      // Host poster terbanyak di katalog: sambungan dibuka lebih awal
      // supaya gambar kartu/hero tidak menunggu DNS+TLS per host.
      { rel: "preconnect", href: "https://aniwatch.cx" },
      { rel: "preconnect", href: "https://nimegami.id" },
      { rel: "dns-prefetch", href: "https://i0.wp.com" },
      { rel: "dns-prefetch", href: "https://i1.wp.com" },
      { rel: "dns-prefetch", href: "https://i3.wp.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700;800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('nonton-theme');if(t==='light'){document.documentElement.classList.remove('dark')}else{document.documentElement.classList.add('dark')}}catch(e){}",
          }}
        />
      </head>
      <body suppressHydrationWarning>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

// Aktivitas akun: mulai sedini mungkin sesudah Clerk loaded agar
// merge riwayat akun selesai sebelum player mount (posisi resume
// akun terpakai); player tidak diblokir menunggu sinkronisasi.
function ActivitySyncInit() {
  const { isLoaded, userId } = useAuth();
  useEffect(() => {
    if (!isLoaded) return;
    void initActivitySync(userId ?? null);
  }, [isLoaded, userId]);
  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  const app = (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="flex-1">
        <Outlet />
      </main>
      <SiteFooter />
      <BottomNav />
      <RealtimeNotifier />
    </div>
  );

  return (
    <QueryClientProvider client={queryClient}>
      {clerkConfigured ? (
        <ClerkProvider
          publishableKey={clerkPublishableKey}
          localization={idID}
          signInUrl={CLERK_SIGN_IN_PATH}
          signUpUrl={CLERK_SIGN_UP_PATH}
          afterSignOutUrl="/"
          appearance={{
            variables: {
              fontFamily: '"Nunito Sans", ui-sans-serif, system-ui, sans-serif',
              fontFamilyButtons:
                '"Nunito Sans", ui-sans-serif, system-ui, sans-serif',
            },
          }}
        >
          <ActivitySyncInit />
          {app}
        </ClerkProvider>
      ) : (
        app
      )}
    </QueryClientProvider>
  );
}
