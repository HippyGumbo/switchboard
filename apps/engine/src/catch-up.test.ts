import type { Logger } from '@sb/kernel'
import { describe, expect, it, vi } from 'vitest'
import { createCatchUp, type CatchUpJob } from './catch-up'

function fakeLogger(): Logger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function recordingJob(name: string, record: string[]): CatchUpJob {
  return {
    name,
    run: async () => {
      record.push(`${name}+`)
      await new Promise((resolve) => setTimeout(resolve, 5))
      record.push(`${name}-`)
    }
  }
}

describe('catch-up', () => {
  it('runs jobs one at a time in registration order', async () => {
    const record: string[] = []
    const catchUp = createCatchUp(fakeLogger())
    for (const name of ['A', 'B', 'C']) catchUp.register(recordingJob(name, record))

    await catchUp.run()

    expect(record).toEqual(['A+', 'A-', 'B+', 'B-', 'C+', 'C-'])
  })

  it('a failing job is logged and later jobs still run', async () => {
    const record: string[] = []
    const logger = fakeLogger()
    const error = new Error('boom')
    const catchUp = createCatchUp(logger)
    catchUp.register({ name: 'bad', run: () => Promise.reject(error) })
    catchUp.register(recordingJob('B', record))

    await expect(catchUp.run()).resolves.toBeUndefined()

    expect(record).toEqual(['B+', 'B-'])
    expect(logger.error).toHaveBeenCalledWith('catch-up job failed', {
      job: 'bad',
      error: expect.stringContaining('boom')
    })
  })

  it('triggers during a run coalesce into one more pass', async () => {
    let passes = 0
    let release!: () => void
    const catchUp = createCatchUp(fakeLogger())
    catchUp.register({
      name: 'slow',
      run: async () => {
        passes++
        if (passes === 1) await new Promise<void>((resolve) => (release = resolve))
      }
    })

    const first = catchUp.run()
    const extra = [catchUp.run(), catchUp.run(), catchUp.run()]
    release()
    await Promise.all([first, ...extra])

    expect(passes).toBe(2)
  })
})
