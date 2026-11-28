import type { SwitchboardBridge } from '@sb/api-contract'

declare global {
  interface Window {
    switchboard: SwitchboardBridge
  }
}
