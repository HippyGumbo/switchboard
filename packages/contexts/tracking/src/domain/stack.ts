import type { StackPosition } from './pull-request'

export interface BranchPr {
  readonly number: number
  readonly baseRef: string
  readonly headRef: string
  readonly isCrossRepository: boolean
}

/** Positions for every open PR of one repository that is in a stack. Standalone PRs are absent. */
export function stackPositions(open: BranchPr[]): Map<number, StackPosition> {
  const sorted = [...open].sort((a, b) => a.number - b.number)
  const parentOf = new Map<number, number>()
  const childrenOf = new Map<number, number[]>()
  for (const pr of sorted) {
    const parent = sorted.find(
      (other) =>
        other.number !== pr.number && !other.isCrossRepository && other.headRef === pr.baseRef
    )
    if (!parent) continue
    parentOf.set(pr.number, parent.number)
    childrenOf.set(parent.number, [...(childrenOf.get(parent.number) ?? []), pr.number])
  }

  const height = (number: number, visited: Set<number>): number => {
    let tallest = 0
    for (const child of childrenOf.get(number) ?? []) {
      if (visited.has(child)) continue
      visited.add(child)
      tallest = Math.max(tallest, 1 + height(child, visited))
      visited.delete(child)
    }
    return tallest
  }

  const positions = new Map<number, StackPosition>()
  for (const { number } of sorted) {
    const visited = new Set([number])
    let ancestors = 0
    for (let p = parentOf.get(number); p !== undefined && !visited.has(p); p = parentOf.get(p)) {
      visited.add(p)
      ancestors++
    }
    const index = 1 + ancestors
    const size = index + height(number, new Set([number]))
    if (size > 1) positions.set(number, { index, size })
  }
  return positions
}
