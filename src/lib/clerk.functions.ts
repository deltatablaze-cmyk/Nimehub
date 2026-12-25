import { createServerFn } from "@tanstack/react-start";
import { clerkCanWatch } from "./clerk-auth.server";

// Dipakai beforeLoad /watch/$episodeId dan /download/$batchId:
// belum login -> route mengalihkan ke panel login Clerk dengan
// redirect_url kembali ke episode/batch yang dituju.
export const checkClerkCanWatch = createServerFn({ method: "GET" }).handler(
  async () => ({ canWatch: await clerkCanWatch() }),
);
