export type WorkItemId = string & { readonly __brand: 'WorkItemId' }
export const WorkItemId = (raw: string): WorkItemId => raw as WorkItemId

export type Sha = string & { readonly __brand: 'Sha' }
export const Sha = (raw: string): Sha => raw as Sha

/** A pull request; `repo` is "owner/name". */
export interface PrRef {
  readonly repo: string
  readonly number: number
}

export type Side = 'LEFT' | 'RIGHT'

export interface FilePosition {
  readonly path: string
  readonly startLine: number
  readonly endLine: number
  readonly side: Side
}
