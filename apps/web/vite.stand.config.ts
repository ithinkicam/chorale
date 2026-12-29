import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The stand's own rehearsal page, for check-stand.js. The app's build doesn't include it.
export default defineConfig({
  root: at("./src/stand-demo"),
  base: "/chorale/react/",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": at("./src") } },
  build: { outDir: at("./dist/stand"), emptyOutDir: true },
});
