import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";
import { clerkMiddleware } from "@clerk/tanstack-react-start/server";

import { renderErrorPage } from "./lib/error-page";
import { clerkConfigured } from "./lib/clerk-config";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// Middleware Clerk SDK butuh CLERK_SECRET_KEY. Bila secret belum
// terpasang tetapi publishable key ada, kunci streaming tetap jalan
// lewat verifikasi JWT sesi terhadap JWKS publik Clerk
// (src/lib/clerk-auth.server.ts), tanpa middleware ini.
// Di Worker, src/server.ts menyalin binding env ke process.env
// sebelum handler dimuat.
const clerkMiddlewareEnabled =
  clerkConfigured &&
  typeof process !== "undefined" &&
  Boolean(process.env.CLERK_SECRET_KEY);

export const startInstance = createStart(() => ({
  requestMiddleware: clerkMiddlewareEnabled
    ? [errorMiddleware, csrfMiddleware, clerkMiddleware()]
    : [errorMiddleware, csrfMiddleware],
}));
