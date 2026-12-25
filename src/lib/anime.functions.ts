import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  getByGenre,
  getDetail,
  getDirectory,
  getGenres,
  getHome,
  getLatest,
  getPopular,
  getCompleted,
  getSchedule,
  getStream,
  getBatch,
  resolveServer,
  search,
  searchDropdown,
} from "./anime-service.server";
import { requireClerkUser } from "./clerk-auth.server";

export const fetchHome = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        day: z.string().optional(),
        provider: z.string().optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const home = await getHome(data.day ?? null, data.provider ?? "otakudesu");
    // HP/Save-Data: payload beranda dipangkas (HTML SSR 385-446 KB,
    // 81 kartu). Rak tampil 10 judul; katalog lengkap tetap ada di
    // halaman Lihat semua. Desktop menerima data penuh seperti semula.
    const { isMobileRequest } = await import("./request-context.server");
    const mobile = isMobileRequest();
    // Field yang tidak dirender kartu/rak/gacha tidak dikirim, di HP
    // maupun desktop (audit kecepatan: HTML desktop 484 KB). Sinopsis
    // hanya untuk hero, dipotong seperlunya tampilan.
    const slim = (items: typeof home.today, count: number, keepSynopsis = false) =>
      items.slice(0, count).map((item) => ({
        ...item,
        synopsis: keepSynopsis ? (item.synopsis?.slice(0, 220) ?? null) : null,
        cover: null,
        genres: item.genres ?? [],
        englishTitle: null,
        romajiTitle: null,
        studios: null,
        views: null,
      }));
    if (!mobile) {
      return {
        slider: slim(home.slider, 7, true),
        trending: slim(home.trending, 10),
        today: slim(home.today, 12),
        new: slim(home.new, 12),
        hot: slim(home.hot, 10),
        popular: slim(home.popular, 12),
        waiting: [],
      };
    }
    return {
      slider: slim(home.slider, 7, true),
      trending: slim(home.trending, 8),
      today: slim(home.today, 8),
      new: slim(home.new, 8),
      hot: slim(home.hot, 8),
      popular: slim(home.popular, 8),
      waiting: [],
    };
  });

// Kartu grid hanya memakai id/judul/poster/skor/status/tipe/genre/
// tahun/hari rilis: sinopsis+cover+views tidak ikut dikirim.
function slimList<T extends { items: Array<Record<string, unknown>> }>(result: T): T {
  return {
    ...result,
    items: result.items.map((item) => ({
      ...item,
      synopsis: null,
      cover: null,
      englishTitle: null,
      romajiTitle: null,
      studios: null,
      views: null,
    })),
  };
}

export const fetchLatest = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        page: z.number().int().min(1),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => slimList(await getLatest(data.page, data.provider ?? "otakudesu")));

export const fetchPopular = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        page: z.number().int().min(1),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => slimList(await getPopular(data.page, data.provider ?? "otakudesu")));

export const fetchCompleted = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        page: z.number().int().min(1),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => slimList(await getCompleted(data.page, data.provider ?? "otakudesu")));

export const fetchSearch = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        keyword: z.string().max(500),
        page: z.number().int().min(1),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => slimList(await search(data.keyword, data.page, data.provider ?? "otakudesu")));

export const fetchGenres = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        provider: z.string().optional(),
      })
      .parse(data ?? {}),
  )
  .handler(({ data }) => getGenres(data.provider ?? "otakudesu"));

export const fetchByGenre = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        genreId: z.string().min(1),
        page: z.number().int().min(1),
        sort: z.string().optional(),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    slimList(await getByGenre(data.genreId, data.page, data.sort ?? "views", data.provider ?? "otakudesu")),
  );

export const fetchSchedule = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        provider: z.string().optional(),
      })
      .parse(data ?? {}),
  )
  .handler(({ data }) => getSchedule(data.provider ?? "otakudesu"));

export const fetchDirectory = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        provider: z.string().optional(),
      })
      .parse(data ?? {}),
  )
  .handler(({ data }) => getDirectory(data.provider ?? "otakudesu"));

export const fetchDetail = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string().min(1).max(1000),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(({ data }) => getDetail(data.id, data.provider ?? "otakudesu"));

export const fetchStream = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        episodeId: z.string().min(1).max(1000),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    await requireClerkUser();
    return getStream(data.episodeId, data.provider ?? "otakudesu");
  });

export const fetchResolveServer = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        serverId: z.string().min(1),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    await requireClerkUser();
    return resolveServer(data.serverId, data.provider ?? "otakudesu");
  });

export const fetchBatch = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        batchId: z.string().min(1),
        provider: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    await requireClerkUser();
    return getBatch(data.batchId, data.provider ?? "otakudesu");
  });

export const fetchSearchDropdown = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z.object({ keyword: z.string().max(200) }).parse(data),
  )
  .handler(async ({ data }) => slimList(await searchDropdown(data.keyword)));
