import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const webRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@logistic-pdf/shared-types": path.resolve(
        webRoot,
        "../packages/shared-types/src/index.ts",
      ),
    },
  },
  server: {
    port: 5173,
  },
  optimizeDeps: {
    include: ["pdfjs-dist", "pdf-lib", "xlsx"],
  },
});
