/** Contents of userData/settings.json. */
export interface Settings {
  startAtLogin?: boolean
}

/** Whether the app should start at login: never in development, on by default when packaged. */
export function effectiveStartAtLogin(settings: Settings, isPackaged: boolean): boolean {
  return isPackaged && (settings.startAtLogin ?? true)
}

/** Whether this launch came from the login item (the `--hidden` arg, or macOS's flag). */
export function launchedAtLogin(argv: string[], wasOpenedAtLogin: boolean): boolean {
  return argv.includes('--hidden') || wasOpenedAtLogin
}
