/* oxlint-disable unicorn/consistent-function-scoping -- the in-page driver is serialized with toString, so its helpers must stay inside it */
// Shared DOM automation for the desktop smoke tests (Electron BrowserWindow or Playwright page-less CDP).
//
// The application uses controlled React inputs, a register / login / phrase flow, a relay multiselect
// and a floating sidebar that is only reachable through the workspace chip. Nothing here assigns
// `.value` directly: text goes through the native value setter followed by a bubbling `input` event,
// clicks are real `click()` calls on the accessible control, and every step is followed by a wait for
// the render it causes. Nothing in here ever contains a real or generated recovery phrase.

const pause = ms => new Promise(done => setTimeout(done, ms))

/** Installed once per document; every method below is self-contained inside the page. */
function installDriver() {
  if (window.aiHubDriver) return true
  const text = node => (node.getAttribute("aria-label") ?? node.textContent ?? "").replace(/\s+/g, " ").trim()
  const visible = node => !node.closest("[inert]") && !node.closest("[hidden]")
  const setValue = (element, value) => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const button = (name, scope = document) => {
    const found = Array.from(scope.querySelectorAll("button")).filter(item => visible(item) && !item.disabled && text(item) === name)
    return found[0]
  }
  window.aiHubDriver = {
    text,
    visible,
    setValue,
    button,
    /** Input or textarea named by its <label>. */
    field(label, scope = document) {
      const item = Array.from(scope.querySelectorAll("label")).find(candidate => candidate.htmlFor && candidate.textContent.trim() === label)
      return item ? document.getElementById(item.htmlFor) : null
    }
  }
  return true
}

/**
 * Driver for one window. `window` is an Electron BrowserWindow (anything with `webContents.executeJavaScript`).
 */
function driver(window) {
  const evaluate = async (task, ...args) => {
    await window.webContents.executeJavaScript(`(${installDriver})()`)
    return window.webContents.executeJavaScript(`(${task})(window.aiHubDriver, ...${JSON.stringify(args)})`)
  }
  const state = () => window.webContents.executeJavaScript('({heading:document.querySelector("h1")?.textContent,alerts:Array.from(document.querySelectorAll("[role=alert]"),item=>item.textContent),loading:document.querySelector(".loading")?.textContent,url:location.href})')
  const api = {
    evaluate,
    pause,
    /** Polls a page expression until it is truthy. */
    async wait(expression, label, attempts = 150) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (await window.webContents.executeJavaScript(expression)) return
        await pause(100)
      }
      throw new Error(label + ": " + JSON.stringify(await state()))
    },
    /** Waits until a task evaluated in the page returns something truthy and returns it. */
    async until(task, label, attempts = 150, ...args) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const result = await evaluate(task, ...args)
        if (result) return result
        await pause(100)
      }
      throw new Error(label + ": " + JSON.stringify(await state()))
    },
    /** Types into a field the way a user does: the controlled input sees a real input event. */
    async fill(label, value) {
      const done = await api.until((ui, name, next) => { const field = ui.field(name); if (!field) return false; field.focus(); ui.setValue(field, next); return field.value === next }, `Field ${label} missing`, 50, label, value)
      return done
    },
    /** Same as `fill` for controls that are found by selector rather than by label. */
    async fillSelector(selector, value) {
      await api.until((ui, target, next) => { const field = document.querySelector(target); if (!field) return false; field.focus(); ui.setValue(field, next); return field.value === next }, `Field ${selector} missing`, 50, selector, value)
    },
    async value(label) { return evaluate((ui, name) => ui.field(name)?.value, label) },
    /** Clicks a button by its accessible name (aria-label or text). */
    async click(name, scopeSelector) {
      await api.until((ui, label, scope) => {
        const root = scope ? document.querySelector(scope) : document
        const target = root && ui.button(label, root)
        if (!target) return false
        target.click()
        return true
      }, `Button "${name}" missing`, 50, name, scopeSelector)
    },
    async has(name, scopeSelector) { return evaluate((ui, label, scope) => { const root = scope ? document.querySelector(scope) : document; return !!(root && ui.button(label, root)) }, name, scopeSelector) },
    async bodyIncludes(value) { return window.webContents.executeJavaScript(`document.body.innerText.includes(${JSON.stringify(value)})`) },
    alerts: () => window.webContents.executeJavaScript('Array.from(document.querySelectorAll("[role=alert]"),item=>item.textContent)'),

    // --- relay multiselect ------------------------------------------------------------------------------
    /** URLs currently selected in the picker (the hidden JSON field the form submits). */
    selectedRelays: () => window.webContents.executeJavaScript('JSON.parse(document.querySelector("input[type=hidden][name=relays]").value)'),
    async openRelayMenu() {
      if (await window.webContents.executeJavaScript('!!document.querySelector(".id-relay-menu")')) return
      await api.click("Vybrat relaye")
      await api.wait('!!document.querySelector(".id-relay-menu")', "Relay menu did not open")
    },
    async closeRelayMenu() {
      if (!await window.webContents.executeJavaScript('!!document.querySelector(".id-relay-menu")')) return
      await api.click("Vybrat relaye")
      await api.wait('!document.querySelector(".id-relay-menu")', "Relay menu did not close")
    },
    /** Tries to add a custom relay in the open menu; returns the validation message, or "" when it was accepted. */
    async addRelay(url) {
      await api.openRelayMenu()
      if (!await window.webContents.executeJavaScript('!!document.querySelector(".id-relay-add input[type=text]")')) await api.click("Přidat vlastní relay…")
      await api.until((ui, value) => { const field = document.querySelector(".id-relay-add input[type=text]"); if (!field) return false; ui.setValue(field, value); return field.value === value }, "Custom relay field missing", 50, url)
      await api.click("Přidat", ".id-relay-add")
      return api.until(() => {
        const error = document.querySelector(".id-relay-error")?.textContent
        if (error) return error
        return document.querySelector(".id-relay-add input[type=text]") ? false : "ok"
      }, "Relay add neither failed nor finished", 50).then(result => result === "ok" ? "" : result)
    },
    /** Makes the selection exactly `urls`: removes other chips, then adds the missing ones through the menu. */
    async selectRelays(urls) {
      for (const current of await api.selectedRelays()) {
        if (urls.includes(current)) continue
        await api.evaluate((ui, url) => {
          const parsed = new URL(url)
          ui.button(`Odebrat relay ${parsed.host + (parsed.pathname === "/" ? "" : parsed.pathname)}`).click()
        }, current)
        await api.wait(`!JSON.parse(document.querySelector("input[type=hidden][name=relays]").value).includes(${JSON.stringify(current)})`, `Relay ${current} was not removed`)
      }
      for (const url of urls) {
        if ((await api.selectedRelays()).includes(url)) continue
        const error = await api.addRelay(url)
        if (error) throw new Error(`Relay ${url} was rejected: ${error}`)
      }
      await api.closeRelayMenu()
      const selected = await api.selectedRelays()
      if (JSON.stringify(selected.toSorted()) !== JSON.stringify(urls.toSorted())) throw new Error("Relay picker holds " + JSON.stringify(selected) + " instead of " + JSON.stringify(urls))
    },

    // --- onboarding ---------------------------------------------------------------------------------------
    /** Words of the generated recovery phrase, as rendered in the numbered list. */
    phrase: () => window.webContents.executeJavaScript('Array.from(document.querySelectorAll("ol[aria-label=\\"Obnovovací fráze\\"] li"),item=>item.lastElementChild.textContent).join(" ")'),
    async openLogin() {
      await api.click("Přihlásit se pomocí mnemonic")
      await api.wait('document.querySelector("h1")?.textContent === "Přihlásit se" && !!document.querySelector("textarea")', "Login step did not open")
    },
    /** Fills the registration form and relays and continues to the phrase screen. Returns the generated phrase. */
    async register({ firstName = "Test", lastName = "Account", nickname = "test-user", relays = [] } = {}) {
      await api.wait('document.querySelector("h1")?.textContent === "Vítej v AI Hubu" || document.querySelector("h1")?.textContent === "Dokončit registraci"', "Registration step missing")
      await api.fill("Jméno", firstName)
      await api.fill("Příjmení", lastName)
      await api.fill("Nickname", nickname)
      await api.selectRelays(relays)
      await api.click(await window.webContents.executeJavaScript('document.querySelector("h1").textContent === "Dokončit registraci" ? "Dokončit registraci" : "Registrovat nový účet"'), ".id-form")
      await api.wait('!!document.querySelector("ol[aria-label=\\"Obnovovací fráze\\"]")', "Backup phrase missing")
      return api.phrase()
    },
    /** Confirms the backup and waits for the signed in shell. */
    async confirmBackup() {
      await api.until(() => { const box = document.querySelector(".id-confirm input[type=checkbox]"); if (!box) return false; if (!box.checked) box.click(); return box.checked }, "Backup confirmation checkbox missing", 50)
      await api.click("Pokračovat")
      await api.signedIn()
    },
    /** Submits the login step with the given phrase (relays must already be selected). Does not wait for the result. */
    async submitLogin(phrase) {
      await api.fill("Obnovovací fráze", phrase)
      await api.click("Obnovit účet")
    },
    signedIn: (attempts = 300) => api.wait('!document.querySelector(".identity-page") && !!document.querySelector("footer[aria-label=\\"Stavový řádek\\"]") && !!document.querySelector(".workspace-trigger")', "Registered interface did not open", attempts),
    signedOut: () => api.wait('document.querySelector("h1")?.textContent === "Vítej v AI Hubu"', "Logged out interface missing"),

    // --- floating sidebar and settings ---------------------------------------------------------------
    /** Pins the sidebar open through the workspace chip (what a click does; hover alone would also open it). */
    async openSidebar() {
      const open = 'document.querySelector("#sidebar-panel")?.dataset.open === "true"'
      if (!await window.webContents.executeJavaScript(open)) {
        await api.until(ui => { const chip = Array.from(document.querySelectorAll("button.sb-workspace")).find(item => ui.text(item).startsWith("Sidebar vláken:")); if (!chip) return false; chip.click(); return true }, "Workspace chip missing", 100)
      }
      await api.wait(open + ' && !document.querySelector("#sidebar-panel").inert', "Sidebar did not open")
    },
    /** Opens the settings dialog (from the sidebar) and navigates to a page of it by its title. */
    async openSettings(page) {
      if (!await window.webContents.executeJavaScript('!!document.querySelector("dialog[open].settings")')) {
        await api.openSidebar()
        await api.click("Nastavení", "#sidebar-panel")
        await api.wait('!!document.querySelector("dialog[open].settings")', "Settings dialog missing")
      }
      if (page) {
        await api.click(page, "dialog[open].settings .s-nav")
        await api.wait(`document.querySelector("dialog[open].settings .s-head .crumb")?.textContent.includes(${JSON.stringify(page)})`, `Settings page ${page} missing`)
      }
    },
    /** The workspace switcher also lives in the sidebar header. */
    async openWorkspaceSwitcher() {
      await api.openSidebar()
      await api.until(() => { const trigger = document.querySelector("#sidebar-panel .workspace-trigger"); if (!trigger) return false; trigger.click(); return true }, "Workspace switcher missing", 50)
    },
    workspaceName: () => window.webContents.executeJavaScript('document.querySelector(".workspace-trigger-name")?.textContent')
  }
  return api
}

module.exports = { driver, pause }
