interface ImportMetaEnv {
  readonly SURGE_BASE_URL?: string
  readonly SURGE_PROJECT_ID?: string
  readonly SURGE_PUBLISHABLE_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
