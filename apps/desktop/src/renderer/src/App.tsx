import type { JSX } from 'react'
import { useEngineStatus } from './engine-status'
import { StatusView } from './StatusView'

/** The status window: the engine's connection and health. */
export function App(): JSX.Element {
  const view = useEngineStatus(window.switchboard)
  return <StatusView view={view} onRetry={() => window.switchboard.retry()} />
}
