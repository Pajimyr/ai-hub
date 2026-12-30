process.env.AI_HUB_DEFAULT_RELAYS = "[]"
// Exercise the real Electron entry point in a Wayland session whose compositor
// is unavailable. X11/XWayland must keep the window usable, with the sandbox on.
const { app } = require("electron")
const { mkdtempSync, rmSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const assert = require("node:assert/strict")
const directory = mkdtempSync(join(tmpdir(), "ai-hub-display-"))
app.setPath("userData", join(directory, "profile"))
process.env.AI_HUB_DESKTOP_DATA = join(directory, "data")
let completed = false
const fail = error => { console.error(String(error)); app.exit(1) }
app.on("browser-window-created", (_event, window) => {
  window.webContents.once("did-fail-load", (_loadEvent, code, message) => fail(new Error(`Window failed: ${code} ${message}`)))
  window.webContents.once("render-process-gone", (_rendererEvent, details) => fail(new Error(`Renderer exited: ${details.reason}`)))
  window.webContents.once("did-finish-load", async () => {
    try {
      assert.equal(app.commandLine.getSwitchValue("ozone-platform"), "x11")
      assert.equal(window.webContents.getLastWebPreferences().sandbox, true)
      for (let attempt = 0; attempt < 100; attempt++) {
        // The registration step of the onboarding: heading, profile fields and the register action.
        if (await window.webContents.executeJavaScript(`document.querySelector("h1")?.textContent === "Vítej v AI Hubu"
          && ["given-name", "family-name", "nickname"].every(name => document.querySelectorAll("input[autocomplete=" + name + "]").length === 1)
          && Array.from(document.querySelectorAll("button")).some(button => button.textContent.trim() === "Registrovat nový účet")`)) {
          await new Promise(done => setTimeout(done, 1000))
          assert.equal(window.isDestroyed(), false)
          completed = true
          console.log("Desktop opened over X11 with unavailable Wayland, sandbox enabled and registration visible.")
          app.quit()
          return
        }
        await new Promise(done => setTimeout(done, 100))
      }
      throw new Error("Registration did not load")
    } catch (error) { fail(error) }
  })
})
app.on("will-quit", () => {
  rmSync(directory, { recursive: true, force: true })
  if (!completed) process.exitCode = 1
})
setTimeout(() => fail(new Error("Display startup timed out")), 20000).unref()
require("../electron/main.cjs")
