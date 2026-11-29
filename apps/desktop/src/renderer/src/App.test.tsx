/** @vitest-environment jsdom */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, it, vi } from 'vitest'
import type { ApiClient } from '@sb/api-client'
import type { ConnectionState } from '@sb/api-contract'
import { App } from './App'

vi.mock('@sb/api-client', () => ({
  createApiClient: (): ApiClient => ({
    getHealth: () => Promise.reject(new Error('engine gone')),
    getInbox: () => Promise.reject(new Error('unused')),
    subscribe: () => () => {}
  })
}))

afterEach(cleanup)

describe('App', () => {
  it.each([
    [{ kind: 'starting' }, 'Starting engine…'],
    [{ kind: 'waiting' }, 'Waiting for GitHub'],
    [{ kind: 'running', port: 1, token: 't', login: 'octocat' }, 'Reconnecting…'],
    [{ kind: 'error', reason: 'engine crashed' }, 'engine crashed']
  ] satisfies [ConnectionState, string][])(
    'other engine states show the SB-1.1 views (%o)',
    async (state, text) => {
      window.switchboard = {
        getState: () => Promise.resolve(state),
        onState: () => () => {},
        retry: () => {}
      }
      render(<App />)
      await screen.findByText(text)
    }
  )
})
