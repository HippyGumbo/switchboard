import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrate, migrationsFolder, openDatabase, schemaVersion, type Db } from './index'

const brokenMigrations = fileURLToPath(
  new URL('../test/fixtures/broken-migrations', import.meta.url)
)

describe('database', () => {
  let dir: string
  let file: string
  let db: Db

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sb-sqlite-'))
    file = join(dir, 'test.db')
    db = openDatabase(file)
  })

  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })

  it('applies pending migrations', () => {
    migrate(db, migrationsFolder)
    expect(schemaVersion(db)).toBe(2)
    expect(tableNames()).toContain('outbox')
  })

  it('leaves an up-to-date database untouched', () => {
    migrate(db, migrationsFolder)
    query(
      "insert into outbox (type, occurred_at, payload) values ('Test', '2026-01-01T00:00:00.000Z', '{}')"
    )
    migrate(db, migrationsFolder)
    expect(query<{ n: number }>('select count(*) as n from outbox')).toEqual([{ n: 1 }])
    expect(schemaVersion(db)).toBe(2)
  })

  it('failed migration keeps previous schema version', () => {
    migrate(db, migrationsFolder)
    expect(() => migrate(db, brokenMigrations)).toThrow(/CREATE TABLE `broken`/)
    expect(schemaVersion(db)).toBe(2)
  })

  it('creates the outbox, pull_requests and jira_cache tables', () => {
    migrate(db, migrationsFolder)
    expect(tableNames()).toEqual(['jira_cache', 'outbox', 'pull_requests'])
  })

  it('loads better-sqlite3 in plain Node', () => {
    expect(process.versions.electron).toBeUndefined()
    expect(schemaVersion(db)).toBe(0)
  })

  function query<T>(sql: string): T[] {
    const raw = new Database(file)
    try {
      const statement = raw.prepare(sql)
      if (!statement.reader) {
        statement.run()
        return []
      }
      return statement.all() as T[]
    } finally {
      raw.close()
    }
  }

  function tableNames(): string[] {
    return query<{ name: string }>(
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> '__drizzle_migrations' order by name"
    ).map((row) => row.name)
  }
})
