import { useEffect, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { Show, UserButton } from "@clerk/tanstack-react-start";
import { User as UserIcon } from "lucide-react";
import { clerkConfigured, safeRedirectPath } from "@/lib/clerk-config";

// Kontrol auth header: Masuk/Daftar saat belum login, tombol profil
// Clerk saat sudah login. Dirender hanya setelah mount di client
// supaya HTML SSR yang masuk cache dokumen bersama tidak pernah
// memuat keadaan auth per-pengguna.
//
// Lebar wadahnya TETAP (57px di HP untuk tombol Masuk saja, 120px
// mulai sm untuk Masuk+Daftar) dan placeholder sebelum mount memakai
// lebar yang sama, jadi header tidak bergeser/tumpang tindih saat
// Clerk selesai dimuat. Avatar profil (36px) rata kanan di wadah
// yang sama.
export function ClerkAuthControls({ variant = "header" }: { variant?: "header" | "drawer" }) {
  const [mounted, setMounted] = useState(false);
  const location = useLocation();
  useEffect(() => setMounted(true), []);

  const returnPath = safeRedirectPath(
    `${location.pathname}${location.searchStr ?? ""}`,
  );

  if (variant === "drawer") {
    // Di drawer mobile tombolnya selebar baris supaya gampang
    // ditemukan; tinggi dicadangkan sebelum mount agar drawer
    // tidak melompat.
    if (!mounted) {
      return <div aria-hidden="true" className="h-10" />;
    }
    if (!clerkConfigured) {
      return (
        <Link
          to="/masuk/$" params={{ _splat: "" }}
          search={{ redirect_url: returnPath }}
          className="flex h-10 items-center justify-center gap-2 rounded-xl bg-primary text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <UserIcon className="h-4 w-4" />
          Masuk untuk menonton
        </Link>
      );
    }
    return (
      <>
        <Show when="signed-out">
          <div className="flex gap-2">
            <Link
              to="/masuk/$" params={{ _splat: "" }}
              search={{ redirect_url: returnPath }}
              className="flex h-10 flex-1 items-center justify-center rounded-xl border border-border/80 bg-secondary/40 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
            >
              Masuk
            </Link>
            <Link
              to="/daftar/$" params={{ _splat: "" }}
              search={{ redirect_url: returnPath }}
              className="flex h-10 flex-1 items-center justify-center rounded-xl bg-primary text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Daftar
            </Link>
          </div>
        </Show>
        <Show when="signed-in">
          <div className="flex h-10 items-center gap-2.5 rounded-xl border border-border/70 bg-secondary/40 px-3">
            <UserButton
              appearance={{
                elements: {
                  avatarBox: "h-7 w-7 ring-1 ring-primary/40",
                },
              }}
            />
            <span className="text-xs font-semibold text-foreground">Akun saya</span>
          </div>
        </Show>
      </>
    );
  }

  const shellClass =
    "inline-flex h-9 w-[57px] shrink-0 items-center justify-end sm:w-[120px]";

  if (!mounted) {
    return (
      <span aria-hidden="true" className={shellClass}>
        <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border/80 bg-secondary/40 text-muted-foreground">
          <UserIcon className="h-4 w-4" />
        </span>
      </span>
    );
  }

  if (!clerkConfigured) {
    // Keys belum terpasang: tetap arahkan ke panel login yang
    // menjelaskan keadaan apa adanya, jangan pura-pura bisa login.
    return (
      <span className={shellClass}>
        <Link
          to="/masuk/$" params={{ _splat: "" }}
          search={{ redirect_url: returnPath }}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <UserIcon className="h-4 w-4" />
          <span className="hidden sm:inline">Masuk</span>
        </Link>
      </span>
    );
  }

  return (
    <span className={shellClass}>
      <Show when="signed-out">
        <span className="inline-flex shrink-0 items-center gap-1.5">
          <Link
            to="/masuk/$" params={{ _splat: "" }}
            search={{ redirect_url: returnPath }}
            className="inline-flex h-9 items-center rounded-lg border border-border/80 bg-secondary/40 px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
          >
            Masuk
          </Link>
          <Link
            to="/daftar/$" params={{ _splat: "" }}
            search={{ redirect_url: returnPath }}
            className="hidden h-9 items-center rounded-lg bg-primary px-2.5 text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90 sm:inline-flex"
          >
            Daftar
          </Link>
        </span>
      </Show>
      <Show when="signed-in">
        <span className="inline-flex h-9 shrink-0 items-center">
          <UserButton
            appearance={{
              elements: {
                avatarBox: "h-9 w-9 ring-1 ring-primary/40",
              },
            }}
          />
        </span>
      </Show>
    </span>
  );
}
