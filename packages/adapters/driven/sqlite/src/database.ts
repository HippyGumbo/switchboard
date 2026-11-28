import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate as runMigrations } from 'drizzle-orm/better-sqlite3/migrator'

export interface Db {
  transaction<T>(fn: () => T): T
  close(): void
}

type Orm = BetterSQLite3Database & { $client: Database.Database }

const orms = new WeakMap<Db, Orm>()

/** Absolute path to this package's generated migrations. */
export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))

/** Opens (creating if needed) the SQLite file in WAL mode. */
export function openDatabase(file: string): Db {
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  const db: Db = {
    transaction: (fn) => sqlite.transaction(fn)(),
    close: () => sqlite.close()
  }
  orms.set(db, drizzle({ client: sqlite }))
  return db
}

/** Applies pending migrations in one transaction; throws and rolls back on failure. */
export function migrate(db: Db, migrationsFolder: string): void {
  runMigrations(ormOf(db), { migrationsFolder })
}

/** Number of applied migrations, or 0 before the first migration. */
export function schemaVersion(db: Db): number {
  const sqlite = ormOf(db).$client
  const table = sqlite
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get()
  if (!table) return 0
  return sqlite.prepare('select count(*) from __drizzle_migrations').pluck().get() as number
}

/** The Drizzle handle behind a Db returned by openDatabase. */
export function ormOf(db: Db): Orm {
  return orms.get(db)!
}
