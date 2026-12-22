/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // In development the Django API runs on :8000. In production the app calls
    // the API at VITE_API_URL instead.
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  // The tests must not depend on the API address in a developer's .env.local.
  test: { environment: "node", env: { VITE_API_URL: "" } },
});
