import { createFileRoute, redirect } from "@tanstack/react-router";

// Profil publik sudah dihapus; tautan lama diarahkan ke beranda.
export const Route = createFileRoute("/u/$userId")({
  validateSearch: (search: Record<string, unknown>): Record<string, unknown> => search,
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
  component: () => null,
});
