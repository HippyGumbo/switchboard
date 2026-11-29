import type { JSX } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEngineStatus } from './engine-status'
import { InboxScreen } from './inbox/InboxScreen'
import { StatusView } from './StatusView'

const queryClient = new QueryClient()

/** The window: the inbox while connected, otherwise the engine's status. */
export function App(): JSX.Element {
  const view = useEngineStatus(window.switchboard)
  return (
    <QueryClientProvider client={queryClient}>
      {view.kind === 'connected' ? (
        <InboxScreen client={view.client} health={view.health} />
      ) : (
        <StatusView view={view} onRetry={() => window.switchboard.retry()} />
      )}
    </QueryClientProvider>
  )
}
