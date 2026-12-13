import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"] },
  optimizeDeps: { entries: ["index.html"], exclude: ["@evolu/web", "@evolu/sqlite-wasm"] },
  worker: { format: "es" },
  build: { outDir: "dist/web/public", emptyOutDir: true },
  css: { transformer: "lightningcss" }
})
