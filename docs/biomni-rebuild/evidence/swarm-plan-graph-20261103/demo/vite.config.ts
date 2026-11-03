import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const dep = (name: string) => path.resolve(__dirname, "node_modules", name);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // The reconstructed components live one level above the demo, so bare
      // imports would resolve against the wrong node_modules root. Pin them.
      react: dep("react"),
      "react-dom": dep("react-dom"),
      reactflow: dep("reactflow"),
      dagre: dep("dagre"),
      zod: dep("zod"),
      "html-to-image": dep("html-to-image"),
      // next-intl is replaced by a shim backed by the captured catalogue.
      "next-intl": path.resolve(__dirname, "src/i18n-shim.tsx"),
    },
  },
  server: { port: 5178, host: "127.0.0.1" },
});
