import type { InboxResponse, JiraLink as WireJiraLink } from '@sb/api-contract'
import type { InboxEntry, JiraLink, SyncStatus } from '@sb/tracking'

/** Maps a domain Jira link to the wire shape, flattening a found issue. */
function toWireJira(jira: JiraLink | null): WireJiraLink | null {
  if (jira?.status !== 'found') return jira
  const { summary, url, acceptanceCriteria } = jira.issue
  return { status: 'found', key: jira.key, summary, url, acceptanceCriteria }
}

/** Maps the inbox entries and sync status to the `GET /inbox` response. */
export function toInboxResponse(entries: InboxEntry[], sync: SyncStatus): InboxResponse {
  return {
    pullRequests: entries.map(({ pr, jira }) => ({
      repo: pr.ref.repo,
      number: pr.ref.number,
      title: pr.title,
      url: pr.url,
      author: pr.author,
      isDraft: pr.isDraft,
      state: pr.state,
      baseRef: pr.baseRef,
      headRef: pr.headRef,
      headSha: pr.headSha,
      role: pr.role,
      ciState: pr.ciState,
      stack: pr.stack,
      lastActivityAt: pr.lastActivityAt,
      closedAt: pr.closedAt,
      jira: toWireJira(jira)
    })),
    sync
  }
}
