import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { fileIcons } from "./scripts/file-icons.ts"

export default defineConfig({
  plugins: [react(), fileIcons()],
  resolve: { dedupe: ["react", "react-dom"] },
  optimizeDeps: { entries: ["index.html"], exclude: ["@evolu/web", "@evolu/sqlite-wasm"] },
  worker: { format: "es" },
  build: { outDir: "dist/web/public", emptyOutDir: true },
  // AIHub-Dev runs this server for the Electron window (ai-hub://app); the HMR socket must point
  // back here, not at the custom protocol the page is loaded from.
  ...(process.env.AI_HUB_VITE_PORT
    ? {
        server: {
          host: "127.0.0.1",
          port: Number(process.env.AI_HUB_VITE_PORT),
          strictPort: true,
          hmr: { protocol: "ws", host: "127.0.0.1", port: Number(process.env.AI_HUB_VITE_PORT) }
        }
      }
    : {}),
  css: { transformer: "lightningcss" }
})
