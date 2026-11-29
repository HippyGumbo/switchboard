import { prKey, type GitHubReadFailure, type IssueLookupFailure } from '../index'
import {
  createFakeGitHubReader,
  createFakeIssueTracker,
  createFakeStore,
  describeGitHubReaderContract,
  describeIssueTrackerContract,
  describeRepositoryContract,
  githubContract,
  issueContract
} from './index'

const githubFailures: Record<string, GitHubReadFailure> = {
  'rate limited': { reason: 'rate limited', retryAt: '2026-11-02T13:00:00.000Z' },
  'token rejected': { reason: 'gh token rejected' },
  unreachable: { reason: 'GitHub unreachable' }
}

describeGitHubReaderContract('fake GitHubReader', (scenario) => {
  const reader = createFakeGitHubReader({
    hits: githubContract.hits,
    pullRequests: new Map([
      [prKey(githubContract.merged.ref), githubContract.merged],
      [prKey(githubContract.hidden), null]
    ]),
    openByRepo: new Map([[githubContract.repo, githubContract.open]])
  })
  const failure = githubFailures[scenario]
  if (failure) {
    reader.fail = {
      searchInbox: failure,
      readPullRequest: failure,
      listOpenPullRequests: failure
    }
  }
  return reader
})

const unavailable = (detail: string): IssueLookupFailure => ({ status: 'Jira unavailable', detail })

describeIssueTrackerContract('fake IssueTracker', (scenario) => {
  if (scenario === 'mcp error') {
    return createFakeIssueTracker({ [issueContract.key]: unavailable('MCP server error') })
  }
  if (scenario === 'invalid output') {
    return createFakeIssueTracker({ [issueContract.key]: unavailable('output is not an issue') })
  }
  return createFakeIssueTracker({
    [issueContract.key]: issueContract.issue,
    [issueContract.withoutAc.key]: issueContract.withoutAc
  })
})

describeRepositoryContract('fake store', createFakeStore)
