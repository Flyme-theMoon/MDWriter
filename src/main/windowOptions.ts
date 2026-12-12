import type { BrowserWindowConstructorOptions } from 'electron'

export function getPlatformWindowOptions(): Partial<BrowserWindowConstructorOptions> {
  return {
    titleBarStyle: 'hidden',
    // Center the native macOS controls in the 44px app title bar.
    ...(process.platform === 'darwin' && { trafficLightPosition: { x: 14, y: 15 } })
  }
}
