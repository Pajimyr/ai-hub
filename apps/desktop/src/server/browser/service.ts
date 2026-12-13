import { browserSnapshot } from "./snapshot.ts"
import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { spawn, type ChildProcess } from "node:child_process"
import type { Browser, BrowserContext, Page } from "playwright-core"
import type { BrowserAction, BrowserState } from "../../shared/browser.ts"

const require = createRequire(import.meta.url)
const loadPlaywright = () => require("playwright-core") as typeof import("playwright-core")
const empty: BrowserState = { open: false, url: "about:blank", title: "Browser", loading: false, width: 1024, height: 768 }
export const browserUrl = (value: string): string => {
  if (value === "about:blank") return value
  const url = new URL(value.includes("://") ? value : `http://${value}`)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Browser podporuje pouze HTTP a HTTPS URL bez přihlašovacích údajů.")
  return url.href
}
const noop = () => {}
const alwaysAllowed = () => true
const size = (value: number | undefined, fallback: number, max: number) => value === undefined ? fallback : Math.min(max, Math.max(240, Math.round(value)))
interface Session {
  workspace: string
  state: BrowserState
  context?: BrowserContext
  page?: Page
  ready?: Promise<Page>
  closed: boolean
  used: number
  queue: Promise<unknown>
}

/** One Chromium process; a separate cookie/storage context for each workspace/thread. */
export class ThreadBrowsers {
  private browser?: Promise<Browser>
  private installing?: Promise<void>
  private installer?: ChildProcess
  private stopped = false
  private sessions = new Map<string, Session>()
  private timer = setInterval(() => {
    for (const [key, session] of this.sessions) if (Date.now() - session.used > 30 * 60_000) void this.drop(key)
  }, 60_000).unref()
  private key(workspace: string, thread: string) { return JSON.stringify([workspace, thread]) }
  state(workspace: string, thread: string): BrowserState { return this.sessions.get(this.key(workspace, thread))?.state ?? empty }
  private install() {
    return this.installing ??= new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [join(dirname(require.resolve("playwright-core/package.json")), "cli.js"), "install", "chromium"], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "ignore", "pipe"]
      })
      this.installer = child
      let error = ""
      child.stderr.on("data", chunk => { error = (error + String(chunk)).slice(-1500) })
      const timer = setTimeout(() => child.kill(), 300_000).unref()
      child.once("error", reject)
      child.once("exit", code => { this.installer = undefined; clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`Chromium se nepodařilo nainstalovat. ${error}`)) })
    }).finally(() => { this.installing = undefined })
  }
  private launch() {
    if (this.stopped) throw new Error("Browser je zastavený")
    return this.browser ??= (async () => {
      const { chromium } = loadPlaywright()
      const executablePath = process.env.AI_HUB_BROWSER_EXECUTABLE
      if (!executablePath && !existsSync(chromium.executablePath())) await this.install()
      const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), chromiumSandbox: process.env.AI_HUB_BROWSER_NO_SANDBOX !== "1" })
      if (this.stopped) { await browser.close(); throw new Error("Browser je zastavený") }
      browser.on("disconnected", () => { this.browser = undefined; for (const session of this.sessions.values()) session.state = { ...session.state, error: "Chromium bylo ukončeno. Zavři a znovu otevři browser." } })
      return browser
    })().catch(error => { this.browser = undefined; throw error })
  }
  private page(workspace: string, thread: string) {
    const id = this.key(workspace, thread)
    let session = this.sessions.get(id)
    if (!session) {
      if (this.sessions.size >= 8) throw new Error("Je otevřeno 8 browserů. Nejdřív některý zavři.")
      session = { workspace, state: { ...empty, open: true, loading: true }, closed: false, used: Date.now(), queue: Promise.resolve() }
      this.sessions.set(id, session)
    }
    const entry = session
    entry.used = Date.now()
    return entry.ready ??= (async () => {
      const browser = await this.launch()
      const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, acceptDownloads: false, serviceWorkers: "block" })
      entry.context = context
      await context.route("**/*", route => {
        const protocol = new URL(route.request().url()).protocol
        return ["http:", "https:", "about:"].includes(protocol) ? route.continue() : route.abort()
      })
      if (entry.closed) { await context.close(); throw new Error("Browser byl zavřen") }
      const page = await context.newPage()
      page.setDefaultTimeout(10_000)
      page.setDefaultNavigationTimeout(20_000)
      entry.page = page
      page.on("dialog", dialog => { void dialog.dismiss() })
      context.on("page", popup => {
        if (popup === page) return
        void (async () => {
          try {
            await popup.waitForURL(/^https?:/, { waitUntil: "commit", timeout: 5000 })
            const url = browserUrl(popup.url())
            await popup.close()
            if (!entry.closed) await page.goto(url, { waitUntil: "domcontentloaded" })
          } finally { await popup.close().catch(() => {}) }
        })().catch(() => {})
      })
      page.on("framenavigated", frame => { if (frame === page.mainFrame()) entry.state = { ...entry.state, url: page.url(), loading: true } })
      page.on("load", () => { void page.title().then(title => { entry.state = { ...entry.state, title, loading: false } }, () => {}) })
      entry.state = { ...entry.state, loading: false }
      return page
    })().catch(async error => { await entry.context?.close().catch(() => {}); entry.context = undefined; entry.page = undefined; entry.state = { ...entry.state, loading: false, error: String(error instanceof Error ? error.message : error) }; entry.ready = undefined; throw error })
  }
  /** CDP owns capture independently of the MCP/action queue. Slow viewers drop frames. */
  frames(workspace: string, thread: string, allowed: () => boolean = alwaysAllowed): ReadableStream<Uint8Array> {
    let stop = noop
    let cancelled = false
    let pending: Uint8Array | undefined
    const encoder = new TextEncoder()
    return new ReadableStream({
      start: async controller => {
        try {
          if (!this.state(workspace, thread).open) throw new Error("Browser není otevřený")
          const page = await this.page(workspace, thread)
          const cdp = await page.context().newCDPSession(page)
          stop = () => { void cdp.detach().catch(() => {}) }
          if (cancelled) { stop(); return }
          const closed = () => { if (!cancelled) { cancelled = true; controller.close(); stop() } }
          page.once("close", closed)
          let stillTimer: ReturnType<typeof setTimeout>
          let generation = 0
          let lastImage = ""
          const push = (image: string) => {
            if (cancelled) return
            pending = encoder.encode(`data: ${JSON.stringify({ image, state: this.state(workspace, thread) })}\n\n`)
            if ((controller.desiredSize ?? 0) > 0) { controller.enqueue(pending); pending = undefined }
          }
          const heartbeat = setInterval(() => {
            if (!allowed()) { closed(); return }
            const entry = this.sessions.get(this.key(workspace, thread))
            if (entry) entry.used = Date.now()
            if (!cancelled && (controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode(": ping\n\n"))
          }, 15_000).unref()
          const detach = stop
          stop = () => { clearInterval(heartbeat); clearTimeout(stillTimer); page.off("close", closed); detach() }
          cdp.on("Page.screencastFrame", frame => {
            void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {})
            if (!allowed()) { closed(); return }
            if (frame.data === lastImage || cancelled) return
            lastImage = frame.data
            push(frame.data)
            const current = ++generation
            clearTimeout(stillTimer)
            // CDP motion frames are CSS resolution. Refine the settled page at DPR 2.
            stillTimer = setTimeout(() => {
              void cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, clip: { x: frame.metadata.scrollOffsetX, y: frame.metadata.scrollOffsetY, width: this.state(workspace, thread).width, height: this.state(workspace, thread).height, scale: 2 } }).then(image => {
                if (current === generation) push(image.data)
              }, () => {})
            }, 120)
          })
          await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1, maxWidth: 3840, maxHeight: 2400 })
        } catch (error) { if (!cancelled) controller.error(error); stop() }
      },
      pull: controller => { if (pending) { controller.enqueue(pending); pending = undefined } },
      cancel: () => { cancelled = true; pending = undefined; stop() }
    }, { highWaterMark: 1 })
  }
  async closeWorkspace(workspace: string) { await Promise.all([...this.sessions].filter(([, session]) => session.workspace === workspace).map(([key]) => this.drop(key))) }
  async close(workspace: string, thread: string) { await this.drop(this.key(workspace, thread)); return empty }
  private async drop(key: string) {
    const session = this.sessions.get(key)
    if (!session) return
    this.sessions.delete(key)
    session.closed = true
    await session.ready?.catch(() => {})
    await session.context?.close().catch(() => {})
  }
  async action(workspace: string, thread: string, input: BrowserAction): Promise<unknown> {
    if (input.action === "status") return this.state(workspace, thread)
    if (input.action === "close") return this.close(workspace, thread)
    if (input.action !== "open" && !this.sessions.has(this.key(workspace, thread))) throw new Error("Nejdřív otevři browser nástrojem browser_open.")
    const page = await this.page(workspace, thread)
    const entry = this.sessions.get(this.key(workspace, thread))!
    const run = async () => {
      if (entry.closed) throw new Error("Browser byl zavřen")
      entry.used = Date.now()
      entry.state = { ...entry.state, error: undefined }
      try {
        const locator = input.selector ? /^ref=|^e\d+$|^f\d+e\d+$/.test(input.selector) ? page.getByRef(input.selector.replace(/^ref=/, "")) : page.locator(input.selector) : undefined
        switch (input.action) {
          case "open": if (input.url) await page.goto(browserUrl(input.url), { waitUntil: "domcontentloaded" }); break
          case "navigate": await page.goto(browserUrl(input.url ?? ""), { waitUntil: "domcontentloaded" }); break
          case "back": await page.goBack({ waitUntil: "domcontentloaded" }); break
          case "forward": await page.goForward({ waitUntil: "domcontentloaded" }); break
          case "reload": await page.reload({ waitUntil: "domcontentloaded" }); break
          case "resize": {
            const viewport = { width: size(input.width, entry.state.width, 1920), height: size(input.height, entry.state.height, 1200) }
            await page.setViewportSize(viewport)
            entry.state = { ...entry.state, ...viewport }; break
          }
          case "pointer": {
            if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) throw new Error("Chybí souřadnice")
            await page.mouse.move(input.x!, input.y!)
            if (input.phase === "down") await page.mouse.down({ button: input.button ?? "left", clickCount: Math.min(3, Math.max(1, input.count ?? 1)) })
            if (input.phase === "up") await page.mouse.up({ button: input.button ?? "left", clickCount: Math.min(3, Math.max(1, input.count ?? 1)) })
            break
          }
          case "click": if (locator) await locator.click(); else if (Number.isFinite(input.x) && Number.isFinite(input.y)) await page.mouse.click(input.x!, input.y!); else throw new Error("Chybí selector nebo souřadnice"); break
          case "fill": if (!input.selector || input.text === undefined) throw new Error("Chybí selector nebo text"); await locator!.fill(input.text); break
          case "type": if (input.text === undefined || input.text.length > 20_000) throw new Error("Chybí text nebo je příliš dlouhý"); await page.keyboard.insertText(input.text); break
          case "press": if (!input.key || input.key.length > 100) throw new Error("Chybí platná klávesa"); await page.keyboard.press(input.key); break
          case "scroll": await page.mouse.wheel(input.x ?? 0, input.y ?? 500); break
          case "evaluate": if (!input.expression || input.expression.length > 20_000) throw new Error("Chybí JavaScript expression, maximum 20 000 znaků"); return await page.evaluate(input.expression)
          case "snapshot": return await browserSnapshot(page)
          case "screenshot": return (await page.screenshot({ type: "jpeg", quality: 70, timeout: 5000 })).toString("base64")
        }
        if (["pointer", "type", "press", "scroll"].includes(input.action)) return entry.state
        entry.state = { ...entry.state, url: page.url(), title: await page.title(), loading: false }
        return entry.state
      } catch (error) { entry.state = { ...entry.state, url: page.url(), loading: false, error: error instanceof Error ? error.message : String(error) }; throw error }
    }
    const result = entry.queue.then(run, run)
    entry.queue = result.catch(() => {})
    return result
  }
  async dispose() { this.stopped = true; this.installer?.kill(); clearInterval(this.timer); await Promise.all([...this.sessions.keys()].map(key => this.drop(key))); await this.browser?.then(browser => browser.close()).catch(() => {}) }
}

export const browserCapability = () => randomBytes(32).toString("hex")
