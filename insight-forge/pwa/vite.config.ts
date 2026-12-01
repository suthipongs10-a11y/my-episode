import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the PWA and the Worker run on different ports; proxying /api
// keeps the browser same-origin, as it is in production (see README).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target: process.env.FORGE_WORKER_URL ?? "http://localhost:8787", changeOrigin: true },
      "/healthz": { target: process.env.FORGE_WORKER_URL ?? "http://localhost:8787", changeOrigin: true },
    },
  },
});
