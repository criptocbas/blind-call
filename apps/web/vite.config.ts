import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { devnetSponsorPlugin } from "./server/devnetSponsorPlugin";

export default defineConfig({
  define: {
    global: "globalThis",
    "process.env": "{}",
  },
  plugins: [react(), tailwindcss(), devnetSponsorPlugin()],
  server: {
    port: 5173,
  },
});
