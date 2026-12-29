import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The public path the built files are served under, such as /chorale/react/. It is not a secret.
const base = process.env.LAB_BASE ?? "/";

export default defineConfig({
  base,
  // SPA mode: the build prerenders one empty shell and the rest runs in the browser. Nothing server-side ships.
  plugins: [tanstackStart({ spa: { enabled: true, prerender: { outputPath: "/index" } } }), react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { fs: { allow: ["../../.."] } },
});
