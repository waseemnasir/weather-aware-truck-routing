/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // The Django API runs on :8000. In production vercel.json does the same job.
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  // The tests must not depend on the API address in a developer's .env.local.
  test: { environment: "node", env: { VITE_API_URL: "" } },
});
