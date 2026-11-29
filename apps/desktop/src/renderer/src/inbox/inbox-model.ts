import type { InboxPullRequest, JiraLink, SyncStatus } from '@sb/api-contract'

export type InboxTab = 'Needs review' | 'My PRs' | 'Waiting on others'

export const TABS: readonly InboxTab[] = ['Needs review', 'My PRs', 'Waiting on others']

const TAB_BY_ROLE: Record<InboxPullRequest['role'], InboxTab> = {
  'review requested': 'Needs review',
  author: 'My PRs',
  reviewed: 'Waiting on others'
}

/** The one tab a pull request with this role appears in. */
export function tabOf(role: InboxPullRequest['role']): InboxTab {
  return TAB_BY_ROLE[role]
}

const newestFirst = (a: InboxPullRequest, b: InboxPullRequest) =>
  Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt)

/** Open and recently closed rows of one tab, each newest last activity first. */
export function tabRows(
  prs: InboxPullRequest[],
  tab: InboxTab
): { open: InboxPullRequest[]; closed: InboxPullRequest[] } {
  const inTab = prs.filter((p) => tabOf(p.role) === tab)
  return {
    open: inTab.filter((p) => p.state === 'open').sort(newestFirst),
    closed: inTab.filter((p) => p.state !== 'open').sort(newestFirst)
  }
}

/** Relative age: `<1m`, `Nm`, `Nh` (under 48 hours) or `Nd`. */
export function rowAge(fromIso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(fromIso)) / 60_000)
  if (minutes < 1) return '<1m'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function footerAge(fromIso: string, now: Date): string {
  const seconds = Math.floor((now.getTime() - Date.parse(fromIso)) / 1000)
  return seconds < 60 ? `${Math.max(seconds, 0)}s` : rowAge(fromIso, now)
}

/** The inbox footer's sync line. */
export function footerText(sync: SyncStatus, now: Date): string {
  if (sync.failure === null) {
    return sync.lastSyncedAt === null
      ? 'Syncing…'
      : `Synced ${footerAge(sync.lastSyncedAt, now)} ago`
  }
  const failing = `Sync failing: ${sync.failure}`
  return sync.lastSyncedAt === null
    ? failing
    : `${failing} · last synced ${footerAge(sync.lastSyncedAt, now)} ago`
}

/** The Jira cell's text for a row. */
export function jiraText(link: JiraLink | null): string {
  if (link === null) return ''
  switch (link.status) {
    case 'waiting':
      return link.key
    case 'found':
      return `${link.key} ${link.summary}`
    case 'not found':
      return `${link.key} · not found`
    case 'Jira unavailable':
      return `${link.key} · Jira unavailable`
  }
}
