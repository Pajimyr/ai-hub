export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { getApplication } = await import("./server/runtime.ts")
    await getApplication()
  }
}
