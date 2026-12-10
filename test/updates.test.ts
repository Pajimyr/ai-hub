import { EventEmitter } from "node:events"
import { createRequire } from "node:module"
import { describe, expect, it, vi } from "vitest"
import type { UpdateState } from "../src/shared/desktop.ts"
const { createUpdater, trustedUpdateSender } = createRequire(import.meta.url)("../electron/updater.cjs")

class FakeUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = true
  allowPrerelease = true
  allowDowngrade = true
  checkForUpdates = vi.fn(async () => {
    this.emit("update-available", { version: "0.2.0" })
  })
  downloadUpdate = vi.fn(async () => {
    this.emit("download-progress", { percent: 42 })
    this.emit("update-downloaded", { version: "0.2.0" })
  })
  quitAndInstall = vi.fn()
}
const fixture = (supported = true) => {
  const updater = new FakeUpdater()
  const states: UpdateState[] = []
  const confirmInstall = vi.fn(async () => true)
  const beforeInstall = vi.fn(async () => {})
  const recover = vi.fn(async () => {})
  const controller = createUpdater({
    updater,
    currentVersion: "0.1.0",
    supported,
    publish: (state: UpdateState) => states.push(state),
    confirmInstall,
    beforeInstall,
    recover
  })
  return { updater, controller, states, confirmInstall, beforeInstall, recover }
}

describe("desktop updater", () => {
  it("only downloads and installs after explicit requests, with shutdown before installation", async () => {
    const { updater, controller, states, beforeInstall } = fixture()
    await controller.check()
    expect(controller.getState().phase).toBe("available")
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(updater.allowPrerelease).toBe(false)
    expect(updater.allowDowngrade).toBe(false)
    await controller.download()
    expect(states.map((state) => state.phase)).toContain("downloading")
    expect(controller.getState().phase).toBe("ready")
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    await controller.check()
    expect(controller.getState().phase).toBe("ready")
    await controller.install()
    expect(beforeInstall).toHaveBeenCalledOnce()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true)
    expect(beforeInstall.mock.invocationCallOrder[0]).toBeLessThan(updater.quitAndInstall.mock.invocationCallOrder[0]!)
  })
  it("keeps a downloaded update ready when restart confirmation is cancelled", async () => {
    const { controller, updater, confirmInstall, beforeInstall } = fixture()
    await controller.check()
    await controller.download()
    confirmInstall.mockResolvedValue(false)
    await controller.install()
    expect(controller.getState().phase).toBe("ready")
    expect(beforeInstall).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })
  it("does not contact releases in development or unsupported installations", async () => {
    const { controller, updater } = fixture(false)
    await controller.check()
    await controller.download()
    await controller.install()
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })
  it("deduplicates downloads and allows retry after a network or checksum failure", async () => {
    const { controller, updater } = fixture()
    await controller.check()
    const deferred = Promise.withResolvers<void>()
    updater.downloadUpdate.mockImplementationOnce(() => deferred.promise)
    const first = controller.download()
    const second = controller.download()
    await Promise.resolve()
    deferred.reject(new Error("checksum mismatch"))
    await Promise.all([first, second])
    expect(updater.downloadUpdate).toHaveBeenCalledOnce()
    expect(controller.getState()).toMatchObject({ phase: "error", failedAction: "download", version: "0.2.0" })
    await controller.download()
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2)
    expect(controller.getState().phase).toBe("ready")
  })
  it("restores the server when installation fails instead of silently quitting", async () => {
    const { controller, updater, recover } = fixture()
    await controller.check()
    await controller.download()
    updater.quitAndInstall.mockImplementationOnce(() => updater.emit("error", new Error("permission denied")))
    await controller.install()
    expect(controller.getState()).toMatchObject({
      phase: "error",
      failedAction: "install",
      message: "permission denied"
    })
    expect(recover).toHaveBeenCalledOnce()
  })
  it("rejects IPC from subframes and lookalike or external origins", () => {
    const frame = { url: "http://127.0.0.1:4317/?workspace=local" }
    expect(trustedUpdateSender({ senderFrame: frame, sender: { mainFrame: frame } }, "http://127.0.0.1:4317")).toBe(
      true
    )
    expect(
      trustedUpdateSender({ senderFrame: { ...frame }, sender: { mainFrame: frame } }, "http://127.0.0.1:4317")
    ).toBe(false)
    frame.url = "http://127.0.0.1:4317.evil.test"
    expect(trustedUpdateSender({ senderFrame: frame, sender: { mainFrame: frame } }, "http://127.0.0.1:4317")).toBe(
      false
    )
  })
})

it("trusts only the desktop main frame on the local application scheme", () => {
  const frame = { url: "ai-hub://app/?workspace=local" }
  expect(trustedUpdateSender({ senderFrame: frame, sender: { mainFrame: frame } }, "ai-hub://app")).toBe(true)
  frame.url = "ai-hub://other/"
  expect(trustedUpdateSender({ senderFrame: frame, sender: { mainFrame: frame } }, "ai-hub://app")).toBe(false)
  frame.url = "file:///tmp/index.html"
  expect(trustedUpdateSender({ senderFrame: frame, sender: { mainFrame: frame } }, "ai-hub://app")).toBe(false)
})
