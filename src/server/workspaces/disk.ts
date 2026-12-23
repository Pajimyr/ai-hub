import { basename, dirname } from "node:path"
import { migrateDocument, readDocument, writeDocument } from "../database.ts"

/** Installation-scoped database state. Legacy JSON is imported on first access. */
export class Disk<A> {
  value: A
  /**
   * `background` saves do not block the process; for documents saved many times a second, whose
   * callers `flushDatabase` before anything depends on the save.
   */
  constructor(readonly file: string, initial: () => A, readonly options: { background?: boolean } = {}) {
    const saved = migrateDocument(dirname(file), basename(file))
    this.value = saved === undefined ? initial() : JSON.parse(saved) as A
    this.stored = saved
    if (saved === undefined) this.save()
  }
  /** The document as last read or written; an unchanged value is not written again. */
  private stored: string | undefined
  refresh() {
    const saved = readDocument(dirname(this.file), basename(this.file))
    if (saved === undefined) return
    this.value = JSON.parse(saved) as A
    this.stored = saved
  }
  /**
   * Every write costs tens of milliseconds of storage work however small the document, and callers
   * save on each worker sync; `force` writes even an unchanged value (e.g. to rebuild projections).
   */
  save(force = false) {
    const text = JSON.stringify(this.value)
    if (!force && text === this.stored) return
    writeDocument(dirname(this.file), basename(this.file), text, this.options)
    this.stored = text
  }
}
