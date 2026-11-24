// Built-in theme ids. They are persisted in users' settings.json, so an
// existing id must not be renamed or removed without a migration. Adding one
// is safe. Both the renderer's theme registry
// (src/renderer/src/themes/index.ts) and the main process's user-theme store
// (src/main/theme-store.ts) must agree on this exact set — the renderer is
// the source of the actual theme files, but the main process cannot import
// those (separate process/bundle), so this module is the single shared
// source of truth for just the id strings.
export const BUILTIN_THEME_IDS = [
  'dark', 'light', 'nord', 'gruvbox', 'breeze-dark', 'breeze-light', 'breeze-claudius', 'soft-dark',
] as const
