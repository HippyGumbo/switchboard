import type { Logger } from '@sb/kernel'

export interface CatchUpJob {
  readonly name: string
  run(): Promise<void>
}

export interface CatchUp {
  /** Adds a job to the end of the pass. */
  register(job: CatchUpJob): void
  /** Runs one pass over all jobs; calls during a pass share a single follow-up pass. */
  run(): Promise<void>
}

/** Creates a runner that executes jobs one at a time in registration order, logging failures and continuing. */
export function createCatchUp(logger: Logger): CatchUp {
  const jobs: CatchUpJob[] = []
  let current: Promise<void> | undefined
  let queued: Promise<void> | undefined

  async function pass(): Promise<void> {
    for (const job of [...jobs]) {
      try {
        await job.run()
      } catch (error) {
        logger.error('catch-up job failed', {
          job: job.name,
          error: error instanceof Error ? (error.stack ?? error.message) : String(error)
        })
      }
    }
  }

  function start(): Promise<void> {
    const run = pass().finally(() => {
      if (current === run) current = undefined
    })
    current = run
    return run
  }

  return {
    register: (job) => {
      jobs.push(job)
    },
    run: () => {
      if (queued) return queued
      if (!current) return start()
      queued = current.then(() => {
        queued = undefined
        return start()
      })
      return queued
    }
  }
}
