import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Local dev: the API runs on :3000 and is proxied so the session cookie is same-origin (as on Vercel).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: false,
        // When the API isn't running, answer with the contract's error shape instead of a bare 500.
        configure: (proxy) => {
          proxy.on("error", (_err, _req, res) => {
            if (!("writeHead" in res) || res.headersSent) return;
            res.writeHead(502, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                error: {
                  code: "API_UNREACHABLE",
                  message: "The admin app can't reach the Lead Engine API on http://localhost:3000. Start it with `npm run start:dev` (or `docker compose up`).",
                },
              }),
            );
          });
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    coverage: { include: ["src/lib/**", "src/components/**", "src/routes/**"], exclude: ["src/**/*.test.*"] },
  },
});
