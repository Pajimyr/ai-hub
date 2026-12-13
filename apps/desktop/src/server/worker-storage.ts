import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"

/** An execution worker owns its local queue. It does not open an Evolu client. */
export class WorkerDisk<A> {
  readonly db: DatabaseSync
  value: A
  constructor(readonly file: string, initial: () => A) {
    const directory = dirname(file)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const database = join(directory, "ai-hub.sqlite")
    this.db = new DatabaseSync(database)
    chmodSync(database, 0o600)
    this.db.exec("PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS documents (scope TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(scope,name))")
    const row = this.db.prepare("SELECT value FROM documents WHERE scope='local' AND name=?").get(basename(file)) as { value: string } | undefined
    const legacy = existsSync(file) ? readFileSync(file, "utf8") : undefined
    this.value = row ? JSON.parse(row.value) as A : legacy ? JSON.parse(legacy) as A : initial()
    this.save()
    if (legacy !== undefined) unlinkSync(file)
  }
  save() {
    this.db.prepare("INSERT INTO documents(scope,name,value) VALUES ('local',?,?) ON CONFLICT(scope,name) DO UPDATE SET value=excluded.value").run(basename(this.file), JSON.stringify(this.value))
  }
  async flush() { /* SQLite statements commit synchronously with synchronous=FULL. */ }
  async close() { this.db.close() }
}
