import { basename, dirname } from "node:path"
import { migrateDocument, readDocument, writeDocument } from "../database.ts"

/** Installation-scoped database state. Legacy JSON is imported on first access. */
export class Disk<A> {
  value: A
  constructor(readonly file: string, initial: () => A) {
    const saved = migrateDocument(dirname(file), basename(file))
    this.value = saved === undefined ? initial() : JSON.parse(saved) as A
    if (saved === undefined) this.save()
  }
  refresh() {
    const saved = readDocument(dirname(this.file), basename(this.file))
    if (saved !== undefined) this.value = JSON.parse(saved) as A
  }
  save() {
    writeDocument(dirname(this.file), basename(this.file), JSON.stringify(this.value))
  }
}
