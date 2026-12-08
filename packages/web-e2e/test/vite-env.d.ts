interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly VITE_SONAR_API_URL?: string | undefined;
  readonly VITE_SONAR_DEVTOOLS?: string | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
