import { createFileRoute } from "@tanstack/react-router";
import { ClerkAuthPanel } from "@/components/anime/ClerkAuthPanel";

export const Route = createFileRoute("/masuk/$")({
  validateSearch: (search: Record<string, unknown>) => ({
    redirect_url:
      typeof search["redirect_url"] === "string"
        ? search["redirect_url"]
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Masuk : NimeHub" },
      {
        name: "description",
        content: "Masuk ke NimeHub untuk menonton anime subtitle Indonesia.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: MasukPage,
});

function MasukPage() {
  const { redirect_url } = Route.useSearch();
  return <ClerkAuthPanel mode="sign-in" redirectUrl={redirect_url} />;
}
