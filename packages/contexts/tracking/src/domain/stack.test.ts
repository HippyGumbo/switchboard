import { describe, expect, it } from 'vitest'
import { stackPositions, type BranchPr } from './stack'

const pr = (
  number: number,
  baseRef: string,
  headRef: string,
  isCrossRepository = false
): BranchPr => ({ number, baseRef, headRef, isCrossRepository })

describe('stackPositions', () => {
  it('linear stack gives n of 3', () => {
    const positions = stackPositions([pr(1, 'main', 'a'), pr(2, 'a', 'b'), pr(3, 'b', 'c')])
    expect(positions.get(1)).toEqual({ index: 1, size: 3 })
    expect(positions.get(2)).toEqual({ index: 2, size: 3 })
    expect(positions.get(3)).toEqual({ index: 3, size: 3 })
  })

  it('standalone PR has no position', () => {
    expect(stackPositions([pr(4, 'main', 'x')]).get(4)).toBeUndefined()
  })

  it('branching stack counts from the bottom and the longest chain above', () => {
    const positions = stackPositions([
      pr(1, 'main', 'a'),
      pr(2, 'a', 'b'),
      pr(3, 'a', 'c'),
      pr(4, 'c', 'd')
    ])
    expect(positions.get(1)).toEqual({ index: 1, size: 3 })
    expect(positions.get(2)).toEqual({ index: 2, size: 2 })
    expect(positions.get(3)).toEqual({ index: 2, size: 3 })
    expect(positions.get(4)).toEqual({ index: 3, size: 3 })
  })

  it("a fork's head branch is not followed", () => {
    const positions = stackPositions([pr(1, 'main', 'a', true), pr(2, 'a', 'b')])
    expect(positions.get(1)).toBeUndefined()
    expect(positions.get(2)).toBeUndefined()
  })

  it('a branch cycle terminates', () => {
    const positions = stackPositions([pr(1, 'b', 'a'), pr(2, 'a', 'b')])
    for (const { index, size } of positions.values()) {
      expect(index).toBeGreaterThanOrEqual(1)
      expect(index).toBeLessThanOrEqual(size)
    }
  })
})
