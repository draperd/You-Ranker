interface ImportMetaEnv {
  readonly VITE_BUILD_TARGET?: "OFFLINE";
  /** Offline mode: default latency of every requestJira answer, in ms. */
  readonly VITE_OFFLINE_LATENCY_MS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
