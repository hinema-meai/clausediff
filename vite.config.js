import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Root-mounted on Convex static hosting (https://<deployment>.convex.site).
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist" },
});
