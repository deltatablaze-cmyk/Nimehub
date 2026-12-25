import { createFileRoute } from "@tanstack/react-router";
import { ClerkAuthPanel } from "@/components/anime/ClerkAuthPanel";

export const Route = createFileRoute("/daftar/$")({
  validateSearch: (search: Record<string, unknown>) => ({
    redirect_url:
      typeof search["redirect_url"] === "string"
        ? search["redirect_url"]
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Daftar : NimeHub" },
      {
        name: "description",
        content: "Buat akun NimeHub untuk menonton anime subtitle Indonesia.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: DaftarPage,
});

function DaftarPage() {
  const { redirect_url } = Route.useSearch();
  return <ClerkAuthPanel mode="sign-up" redirectUrl={redirect_url} />;
}
