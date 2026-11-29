/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@sb/api-client'
import type { Health, InboxPullRequest, InboxResponse, WireEvent } from '@sb/api-contract'
import { InboxScreen } from './InboxScreen'

const NOW = Date.parse('2026-11-28T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const minutes = (n: number) => n * 60_000

const health: Health = {
  version: '1.0.0',
  db: { status: 'ok', schemaVersion: 2 },
  github: { login: 'octocat' },
  lastCatchUpAt: null
}

function pr(o: Partial<InboxPullRequest> & Pick<InboxPullRequest, 'number' | 'title'>) {
  return {
    repo: 'acme/api',
    url: `https://github.com/acme/api/pull/${o.number}`,
    author: 'alice',
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    headRef: `branch-${o.number}`,
    headSha: 'abc',
    role: 'review requested',
    ciState: 'passing',
    stack: null,
    lastActivityAt: ago(minutes(1)),
    closedAt: null,
    jira: null,
    ...o
  } satisfies InboxPullRequest
}

const pullRequests: InboxPullRequest[] = [
  pr({
    number: 15,
    title: 'Add metrics',
    lastActivityAt: ago(minutes(30)),
    jira: { status: 'waiting', key: 'ABC-3' }
  }),
  pr({ number: 20, title: 'Add retries', role: 'author', lastActivityAt: ago(minutes(60)) }),
  pr({
    number: 11,
    title: 'Old fix',
    state: 'merged',
    lastActivityAt: ago(minutes(120)),
    closedAt: ago(minutes(120))
  }),
  pr({
    number: 13,
    title: 'Bump deps',
    isDraft: true,
    lastActivityAt: ago(minutes(10)),
    jira: { status: 'not found', key: 'ABC-1' }
  }),
  pr({
    number: 12,
    title: 'Fix leak',
    stack: { index: 2, size: 3 },
    lastActivityAt: ago(minutes(5)),
    jira: {
      status: 'found',
      key: 'ABC-123',
      summary: 'Fix leak story',
      url: 'https://acme.atlassian.net/browse/ABC-123',
      acceptanceCriteria: 'Given a leak\nThen it is fixed'
    }
  }),
  pr({
    number: 16,
    title: 'Tidy docs',
    lastActivityAt: ago(minutes(40)),
    jira: {
      status: 'found',
      key: 'ABC-4',
      summary: 'Docs story',
      url: 'https://acme.atlassian.net/browse/ABC-4',
      acceptanceCriteria: null
    }
  }),
  pr({
    number: 14,
    title: 'Refactor cache',
    lastActivityAt: ago(minutes(20)),
    jira: { status: 'Jira unavailable', key: 'ABC-2' }
  })
]

const inbox = (lastSyncedMsAgo = 42_000): InboxResponse => ({
  pullRequests,
  sync: { lastSyncedAt: ago(lastSyncedMsAgo), running: false, failure: null }
})

function renderInbox(initial: InboxResponse, getInbox?: ApiClient['getInbox']) {
  const fake: { inbox: InboxResponse; emit: (e: WireEvent) => void } = {
    inbox: initial,
    emit: () => {}
  }
  const client: ApiClient = {
    getHealth: () => Promise.reject(new Error('unused')),
    getInbox: getInbox ?? (() => Promise.resolve(fake.inbox)),
    subscribe: (onEvent) => {
      fake.emit = onEvent
      return () => {}
    }
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InboxScreen client={client} health={health} />
    </QueryClientProvider>
  )
  return fake
}

const rowOf = (title: string) => screen.getByText(title).closest('tr')!
const openTab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole('tab', { name }))

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('InboxScreen', () => {
  it('each PR appears only in its role’s tab', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    expect(screen.queryByText('Add retries')).toBeNull()
    openTab(/^My PRs/)
    screen.getByText('Add retries')
    expect(screen.queryByText('Fix leak')).toBeNull()
  })

  it('tab shows its open count', async () => {
    renderInbox(inbox())
    await screen.findByRole('tab', { name: 'Needs review 5' })
    screen.getByRole('tab', { name: 'My PRs 1' })
    screen.getByRole('tab', { name: 'Waiting on others 0' })
  })

  it('rows are newest first', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    const titles = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('https://github.com/'))
      .map((a) => a.textContent)
    expect(titles).toEqual([
      'Fix leak',
      'Bump deps',
      'Refactor cache',
      'Add metrics',
      'Tidy docs',
      'Old fix'
    ])
  })

  it('recently closed PRs are muted under Recently closed', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    const heading = rowOf('Recently closed')
    const closed = rowOf('Old fix')
    expect(
      rowOf('Tidy docs').compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(heading.compareDocumentPosition(closed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(closed.className).toContain('text-muted-foreground')
    within(closed).getByText('Merged')
  })

  it('an inbox.changed event updates the rows without reload', async () => {
    const fake = renderInbox(inbox())
    await screen.findByText('Fix leak')
    fake.inbox = {
      ...inbox(),
      pullRequests: [...pullRequests, pr({ number: 30, title: 'New work' })]
    }
    act(() => fake.emit({ type: 'inbox.changed' }))
    await screen.findByText('New work')
  })

  it('an empty tab shows Nothing here', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    expect(screen.queryByText('Nothing here')).toBeNull()
    openTab(/^Waiting on others/)
    screen.getByText('Nothing here')
  })

  it('row shows every field', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    const row = within(rowOf('Fix leak'))
    for (const text of ['acme/api #12', 'alice', 'review requested', 'passing', '2 of 3', '5m']) {
      row.getByText(text)
    }
    expect(row.getByRole('link', { name: 'ABC-123' }).closest('td')!.textContent).toBe(
      'ABC-123 Fix leak story'
    )
  })

  it('draft rows are dimmed and tagged', async () => {
    renderInbox(inbox())
    await screen.findByText('Bump deps')
    const row = rowOf('Bump deps')
    expect(row.className).toContain('opacity-60')
    within(row).getByText('draft')
  })

  it('title and Jira key link out in a new window', async () => {
    renderInbox(inbox())
    const title = await screen.findByRole('link', { name: 'Fix leak' })
    expect(title.getAttribute('href')).toBe('https://github.com/acme/api/pull/12')
    expect(title.getAttribute('target')).toBe('_blank')
    const key = screen.getByRole('link', { name: 'ABC-123' })
    expect(key.getAttribute('href')).toBe('https://acme.atlassian.net/browse/ABC-123')
    expect(key.getAttribute('target')).toBe('_blank')
  })

  it('Jira cell states', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    screen.getByText('ABC-1 · not found')
    screen.getByText('ABC-2 · Jira unavailable')
    screen.getByText('ABC-3')
  })

  it('click or Enter expands and collapses a linked row', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    const row = rowOf('Fix leak')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Given a leak Then it is fixed').className).toContain(
      'whitespace-pre-wrap'
    )
    row.focus()
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Given a leak Then it is fixed')).toBeNull()
  })

  it('an expanded row stays expanded as the clock ticks', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    const row = rowOf('Fix leak')
    fireEvent.click(row)
    await act(async () => {
      vi.advanceTimersByTime(2_000)
    })
    expect(row.getAttribute('aria-expanded')).toBe('true')
    screen.getByText('Given a leak Then it is fixed')
  })

  it('a linked issue without AC shows No acceptance criteria', async () => {
    renderInbox(inbox())
    await screen.findByText('Tidy docs')
    fireEvent.click(rowOf('Tidy docs'))
    screen.getByText('No acceptance criteria')
  })

  it('rows without a found link do not expand', async () => {
    renderInbox(inbox())
    await screen.findByText('Refactor cache')
    const row = rowOf('Refactor cache')
    expect(row.hasAttribute('aria-expanded')).toBe(false)
    const rows = screen.getAllByRole('row').length
    fireEvent.click(row)
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(screen.getAllByRole('row')).toHaveLength(rows)
  })

  it('footer shows sync status, login and schema version', async () => {
    renderInbox(inbox())
    await screen.findByText('Synced 42s ago')
    screen.getByText('GitHub: octocat')
    screen.getByText('Database: schema v2')
  })

  it('footer age ticks without an event', async () => {
    renderInbox(inbox(10_000))
    await screen.findByText('Synced 10s ago')
    act(() => vi.advanceTimersByTime(20_000))
    screen.getByText('Synced 30s ago')
  })

  it('a failed load shows an error instead of loading', async () => {
    renderInbox(inbox(), () => Promise.reject(new Error('invalid response')))
    screen.getByText('Loading inbox…')
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    screen.getByText('Couldn’t load the inbox')
    expect(screen.queryByText('Loading inbox…')).toBeNull()
  })

  it('rows render through shadcn table components', async () => {
    renderInbox(inbox())
    await screen.findByText('Fix leak')
    const rows = screen.getAllByRole('row')
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.getAttribute('data-slot')).toBe('table-row')
  })
})
