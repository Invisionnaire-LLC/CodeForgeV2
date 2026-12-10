import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const serverOrigin = "http://127.0.0.1:4319";

// Dev is single-origin: API paths proxy to the server, so the bundle never embeds an address.
export default defineConfig({
  plugins: [tailwindcss(), react()],
  // `~/` is the web client's src folder, as in T3 Code and shadcn's components.json.
  resolve: { alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    proxy: {
      "/ws": { target: serverOrigin, ws: true },
      "/api": serverOrigin,
      "/health": serverOrigin,
    },
  },
});
