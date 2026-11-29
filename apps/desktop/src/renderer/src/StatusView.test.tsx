/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StatusView } from './StatusView'

afterEach(cleanup)

describe('StatusView', () => {
  it('connected shows connection, schema version and login', () => {
    render(
      <StatusView
        view={{
          kind: 'connected',
          health: {
            version: '1.0.0',
            db: { status: 'ok', schemaVersion: 1 },
            github: { login: 'octocat' },
            lastCatchUpAt: null
          },
          client: {
            getHealth: () => Promise.reject(new Error('unused')),
            getInbox: () => Promise.reject(new Error('unused')),
            subscribe: () => () => {}
          }
        }}
        onRetry={() => {}}
      />
    )
    screen.getByText('Connected')
    screen.getByText('Database: schema v1')
    screen.getByText('GitHub: octocat')
  })

  it('error shows reason and Retry button that calls onRetry', () => {
    const onRetry = vi.fn()
    render(<StatusView view={{ kind: 'error', reason: 'engine crashed' }} onRetry={onRetry} />)
    screen.getByText('engine crashed')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('waiting shows Waiting for GitHub and Retry now that calls onRetry', () => {
    const onRetry = vi.fn()
    render(<StatusView view={{ kind: 'waiting' }} onRetry={onRetry} />)
    screen.getByText('Waiting for GitHub')
    fireEvent.click(screen.getByRole('button', { name: 'Retry now' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it.each([
    ['starting', 'Starting engine…'],
    ['reconnecting', 'Reconnecting…']
  ] as const)('%s shows "%s"', (kind, text) => {
    render(<StatusView view={{ kind }} onRetry={() => {}} />)
    screen.getByText(text)
  })
})
