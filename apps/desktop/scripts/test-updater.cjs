// Real electron-updater against a local feed and disposable executable, never a user's AppImage.
const { app } = require("electron")
const { AppImageUpdater } = require("electron-updater")
const { createServer } = require("node:http")
const { createHash } = require("node:crypto")
const { mkdtemp, writeFile, readFile, rm } = require("node:fs/promises")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const assert = require("node:assert/strict")

app
  .whenReady()
  .then(async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-hub-updater-"))
    app.setPath("userData", dir)
    const old = join(dir, "ai-hub.AppImage")
    const marker = join(dir, "restarted")
    const binary = Buffer.from(`#!/bin/sh\nprintf updated > '${marker}'\n`)
    const hash = createHash("sha512").update(binary).digest("base64")
    let corrupt = true
    let downloads = 0
    const feed = createServer((request, response) => {
      if (request.url.startsWith("/latest-linux.yml"))
        response.end(
          JSON.stringify({
            version: "9999.0.0",
            files: [{ url: "update.AppImage", sha512: hash, size: binary.length }],
            path: "update.AppImage",
            sha512: hash,
            releaseDate: new Date().toISOString()
          })
        )
      else if (request.url.startsWith("/update.AppImage")) {
        downloads++
        response.end(corrupt ? Buffer.from("corrupted download") : binary)
      } else {
        response.statusCode = 404
        response.end()
      }
    })
    try {
      await writeFile(old, "original", { mode: 0o755 })
      process.env.APPIMAGE = old
      await new Promise((done) => feed.listen(0, "127.0.0.1", done))
      const updater = new AppImageUpdater({ provider: "generic", url: `http://127.0.0.1:${feed.address().port}/` })
      updater.forceDevUpdateConfig = true
      updater.disableDifferentialDownload = true
      updater.autoDownload = false
      updater.autoInstallOnAppQuit = false
      updater.logger = null
      const config = join(dir, "update.yml")
      await writeFile(
        config,
        JSON.stringify({
          provider: "generic",
          url: `http://127.0.0.1:${feed.address().port}/`,
          updaterCacheDirName: "update-cache"
        })
      )
      updater.updateConfigPath = config
      await updater.checkForUpdates()
      assert.equal(downloads, 0, "Checking must not download")
      await assert.rejects(() => updater.downloadUpdate(), /checksum/i)
      assert.equal(await readFile(old, "utf8"), "original", "Failed download must leave the app untouched")
      corrupt = false
      await updater.downloadUpdate()
      assert.equal(await readFile(old, "utf8"), "original", "Downloading must not install")
      assert.equal(updater.install(false, true), true)
      const deadline = Date.now() + 3000
      while (!(await readFile(marker, "utf8").catch(() => ""))) {
        if (Date.now() > deadline) throw new Error("Updated executable did not restart")
        await new Promise((done) => setTimeout(done, 20))
      }
      assert.deepEqual(await readFile(old), binary)
      console.log("Updater integration: detection, checksum rejection, retry, replacement and relaunch passed.")
    } finally {
      await new Promise((done) => feed.close(done))
      await rm(dir, { recursive: true, force: true })
    }
  })
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error)
      app.exit(1)
    }
  )
