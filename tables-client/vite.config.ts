import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// A port of its own next to the game client's 10666, forwarding to The Devil's
// Tables on 4100 rather than to the game server.
export default defineConfig({
  plugins: [react()],
  // An earlier opt-in build may have generated the module locally. Avoid
  // copying its binary into a subsequent ordinary Vite build.
  build: {
    // Private build metadata for the optional native distribution.
    manifest: true,
    license: { fileName: ".vite/licenses.json" },
    rollupOptions: {
      external: process.env.VITE_TABLES_WASM === "1" ? [] : [/\/target\/editor\/web\/devils_tables\.js$/]
    }
  },
  server: {
    host: "0.0.0.0",
    port: 10667,
    strictPort: true,
    proxy: {
      "/api": "http://localhost:4100"
    }
  }
});
