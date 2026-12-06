import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const serverOrigin = "http://127.0.0.1:4319";

// Dev is single-origin: API paths proxy to the server, so the bundle never embeds an address.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/ws": { target: serverOrigin, ws: true },
      "/api": serverOrigin,
      "/health": serverOrigin,
    },
  },
});
