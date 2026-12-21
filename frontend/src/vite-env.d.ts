/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the Django API; empty in development, where Vite proxies /api. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
