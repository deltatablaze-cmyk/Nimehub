import { createFileRoute, redirect } from "@tanstack/react-router";

// Halaman profil sudah dihapus; tautan lama diarahkan ke beranda.
export const Route = createFileRoute("/profil")({
  validateSearch: (search: Record<string, unknown>): Record<string, unknown> => search,
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
  component: () => null,
});
