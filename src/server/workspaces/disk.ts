import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

/** Acknowledgements follow a durable atomic replacement. Invalid data fails startup. */
export class Disk<A> {
  value: A
  constructor(
    readonly file: string,
    initial: () => A
  ) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    try {
      this.value = JSON.parse(readFileSync(file, "utf8")) as A
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      this.value = initial()
      this.save()
    }
  }
  save() {
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify(this.value), { mode: 0o600 })
    const fd = openSync(temp, "r")
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, this.file)
    const parent = openSync(dirname(this.file), "r")
    try {
      fsyncSync(parent)
    } finally {
      closeSync(parent)
    }
  }
}
