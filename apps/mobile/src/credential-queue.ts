/** Prevent a late network response from restoring credentials after sign-out. */
export class CredentialQueue {
  generation = 0
  private pending: Promise<unknown> = Promise.resolve()
  private enqueue(operation: () => Promise<void>) {
    const task = this.pending.catch(() => {}).then(operation)
    this.pending = task
    return task
  }
  save(expectedGeneration: number, operation: () => Promise<void>) {
    return this.enqueue(async () => {
      if (expectedGeneration !== this.generation) throw new Error("Připojení zařízení bylo uzavřeno.")
      await operation()
    })
  }
  forget(operation: () => Promise<void>) {
    this.generation++
    return this.enqueue(operation)
  }
}
