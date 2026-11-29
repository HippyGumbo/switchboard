import type { JSX } from 'react'
import type { EngineView } from './engine-status'

/** Renders the engine's status, with a retry button while waiting or failed. */
export function StatusView(props: {
  view: Exclude<EngineView, { kind: 'connected' }>
  onRetry: () => void
}): JSX.Element {
  const { view, onRetry } = props
  switch (view.kind) {
    case 'starting':
      return <p>Starting engine…</p>
    case 'waiting':
      return (
        <div>
          <p>Waiting for GitHub</p>
          <button onClick={onRetry}>Retry now</button>
        </div>
      )
    case 'error':
      return (
        <div>
          <p>{view.reason}</p>
          <button onClick={onRetry}>Retry</button>
        </div>
      )
    case 'reconnecting':
      return <p>Reconnecting…</p>
  }
}
