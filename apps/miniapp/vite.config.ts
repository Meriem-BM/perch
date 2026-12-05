import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The worker serves the build under /app/ and the API under /api/miniapp/, on one origin.
// `pnpm --filter @perch/miniapp dev` proxies the API to a local worker.
export default defineConfig({
  base: "/app/",
  plugins: [react()],
  server: { proxy: { "/api": "http://127.0.0.1:8080" } },
  build: { outDir: "dist", emptyOutDir: true },
});
