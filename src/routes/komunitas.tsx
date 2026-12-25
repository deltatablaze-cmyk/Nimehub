import { createFileRoute, redirect } from "@tanstack/react-router";

// Bagian Komunitas sudah dihapus; tautan lama diarahkan ke beranda.
export const Route = createFileRoute("/komunitas")({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => {
    const raw = search["tab"];
    return typeof raw === "string" && raw ? { tab: raw } : {};
  },
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
  component: () => null,
});
