/** @vitest-environment jsdom */
import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@sb/api-client'
import type { InboxResponse, WireEvent } from '@sb/api-contract'
import { useInbox } from './use-inbox'

const inbox: InboxResponse = {
  pullRequests: [],
  sync: { lastSyncedAt: null, running: true, failure: null }
}

describe('useInbox', () => {
  it('reads /inbox through the client and refetches on inbox.changed', async () => {
    let emit: (e: WireEvent) => void = () => {}
    const getInbox = vi.fn(() => Promise.resolve(inbox))
    const client: ApiClient = {
      getHealth: () => Promise.reject(new Error('unused')),
      getInbox,
      subscribe: (onEvent) => {
        emit = onEvent
        return () => {}
      }
    }
    const queryClient = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useInbox(client), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(inbox))
    expect(getInbox).toHaveBeenCalledTimes(1)

    act(() =>
      emit({
        type: 'engine.health',
        health: {
          version: '1.0.0',
          db: { status: 'ok', schemaVersion: 1 },
          github: { login: 'octocat' },
          lastCatchUpAt: null
        }
      })
    )
    expect(getInbox).toHaveBeenCalledTimes(1)

    act(() => emit({ type: 'inbox.changed' }))
    await waitFor(() => expect(getInbox).toHaveBeenCalledTimes(2))
  })
})
