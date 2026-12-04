import { defineConfig } from "vite";
import crossOriginIsolation from "vite-plugin-cross-origin-isolation";

export default defineConfig({
  base: "./",
  plugins: [crossOriginIsolation()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@relate/relate-wasm"] },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: {
          three: ["three"],
        },
      },
    },
  },
});
