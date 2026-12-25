import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro as nitroV2Plugin } from "nitro/vite";

export default defineConfig({
  resolve: {
    alias: [
      // Cloudflare Workers: safer-buffer asli crash (buffer.hasOwnProperty
      // tidak ada pada namespace node:buffer di workerd). Lihat shims/.
      {
        find: /^safer-buffer$/,
        replacement: new URL("./shims/safer-buffer.mjs", import.meta.url).pathname,
      },
      // Cloudflare Workers: build Node cheerio menarik undici, yang crash
      // saat dimuat di workerd (Class extends value [object Module] dari
      // require("node:events")). Aplikasi hanya memakai cheerio.load,
      // jadi pakai build browser cheerio (tanpa undici/iconv-lite).
      {
        find: /^cheerio$/,
        replacement: new URL(
          "./node_modules/cheerio/dist/browser/index.js",
          import.meta.url,
        ).pathname,
      },
    ],
  },
  build: {
    rollupOptions: {
      output: {
        // Vendor besar dipisah dari chunk aplikasi: hash-nya stabil antar
        // deploy aplikasi, jadi browser tidak mengunduh ulang Firebase/
        // Video.js/React setiap ada perubahan kecil di kode situs.
        manualChunks(id: string) {
          if (id.includes("node_modules/firebase") || id.includes("node_modules/@firebase")) {
            return "vendor-firebase";
          }
          if (id.includes("node_modules/video.js")) {
            return "vendor-videojs";
          }
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "vendor-react";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
  },
  plugins: [
    tsConfigPaths(),
    tailwindcss(),
    tanstackStart({
      server: { entry: "server" },
    }),
    nitroV2Plugin({
      config: {
        preset: process.env.NITRO_PRESET || (process.env.VERCEL ? "vercel" : "node-server"),
      },
    }),
    viteReact(),
  ],
});
