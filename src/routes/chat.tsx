import { createFileRoute, redirect } from "@tanstack/react-router";

// Bagian Pesan sudah dihapus; tautan lama diarahkan ke beranda.
export const Route = createFileRoute("/chat")({
  validateSearch: (search: Record<string, unknown>): { with?: string } => {
    const raw = search["with"];
    return typeof raw === "string" && raw ? { with: raw } : {};
  },
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
  component: () => null,
});
