import { AsyncLocalStorage } from "node:async_hooks";

// Konteks per-request dari entry Worker (src/server.ts). Dipakai cache
// stale-while-revalidate untuk mendaftarkan refresh latar ke
// ctx.waitUntil(), supaya runtime Workers tidak membatalkan scraping
// latar begitu respons terkirim.
interface RequestContext {
  waitUntil?: (promise: Promise<unknown>) => void;
  userAgent?: string;
  saveData?: boolean;
  env?: unknown;
}

export function getRequestEnv(): unknown {
  return storage.getStore()?.env;
}

export function isMobileRequest(): boolean {
  const ctx = storage.getStore();
  if (!ctx) return false;
  if (ctx.saveData) return true;
  return /android|iphone|ipad|ipod|mobile/i.test(ctx.userAgent ?? "");
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function backgroundRefresh(promise: Promise<unknown>): void {
  const waitUntil = storage.getStore()?.waitUntil;
  if (waitUntil) {
    waitUntil(promise.catch(() => undefined));
  } else {
    // Di luar konteks request (mis. dev lokal): biarkan berjalan, abaikan error.
    void promise.catch(() => undefined);
  }
}
