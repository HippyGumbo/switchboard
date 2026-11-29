import type { JiraCacheEntry } from '../domain/jira'

export interface JiraCache {
  get(key: string): JiraCacheEntry | undefined
  save(entry: JiraCacheEntry): void
}
