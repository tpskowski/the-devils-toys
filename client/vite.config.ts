import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // Private build metadata for the optional native distribution.
    manifest: true,
    license: { fileName: ".vite/licenses.json" }
  },
  server: {
    host: "0.0.0.0",
    port: 10666,
    strictPort: true,
    proxy: {
      "/api": "http://localhost:4000",
      "/ws": { target: "ws://localhost:4000", ws: true }
    }
  }
});
