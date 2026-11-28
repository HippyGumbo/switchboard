import type { ConnectionState } from './connection-state'

export interface SwitchboardBridge {
  getState(): Promise<ConnectionState>
  onState(cb: (s: ConnectionState) => void): () => void
  retry(): void
}
