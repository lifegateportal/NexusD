import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "0.0.0.0",
    proxy: {
      "/library": { target: "http://127.0.0.1:5000", changeOrigin: true },
      "/api": { target: "http://127.0.0.1:5000", changeOrigin: true },
      "/_next": { target: "http://127.0.0.1:5000", changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});