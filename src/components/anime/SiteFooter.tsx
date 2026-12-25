import { Link } from "@tanstack/react-router";
import { siteConfig } from "../../lib/site-config";

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-border/80 bg-card/80 pb-[calc(4rem+env(safe-area-inset-bottom))] backdrop-blur-md dark:bg-surface/80 lg:pb-0">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-8 text-center sm:flex-row sm:text-left">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <div className="relative flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center overflow-hidden rounded-xl border border-primary/30 bg-primary/10 shadow-xs ring-1 ring-primary/20">
            <img
              src="/images/logo-96.webp"
              width={36}
              height={36}
              loading="lazy"
              decoding="async"
              alt="NimeHub Logo"
              className="h-full w-full object-cover object-top"
              referrerPolicy="no-referrer"
            />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-foreground">
            nime<span className="text-primary font-bold">hub</span>
          </span>
        </Link>
        <p className="text-xs text-muted-foreground">
          © {new Date().getFullYear()} NimeHub · Dikembangkan oleh{" "}
          <strong className="text-foreground">{siteConfig.developer}</strong>
        </p>
      </div>
    </footer>
  );
}
