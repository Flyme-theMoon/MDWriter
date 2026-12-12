import type { BrowserWindowConstructorOptions } from 'electron'

export function getPlatformWindowOptions(): Partial<BrowserWindowConstructorOptions> {
  return {
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' && {
      // Center the native controls in the 44px app title bar.
      trafficLightPosition: { x: 14, y: 15 },
      backgroundColor: '#00000000',
      vibrancy: 'sidebar',
      visualEffectState: 'active'
    })
  }
}
