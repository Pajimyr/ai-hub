process.env.AI_HUB_DEFAULT_RELAYS = "[]"
const { app, BrowserWindow } = require("electron")
const fs = require("node:fs")
const { join, resolve } = require("node:path")
const { registerLocalScheme, openLocalApp } = require("../electron/local-app.cjs")
const directory = fs.mkdtempSync(join(require("node:os").tmpdir(), "ai-hub-desktop-auth-"))
app.setPath("userData", directory)
app.disableHardwareAcceleration()
registerLocalScheme()
app.on("window-all-closed", () => {})
let runtime
let recoveryRuntime
let recipientRuntime
let relay
const windows = []
const requests = []
const pause = ms => new Promise(done => setTimeout(done, ms))
async function wait(window, expression, label, attempts = 150) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await window.webContents.executeJavaScript(expression)) return
    await pause(100)
  }
  const state = await window.webContents.executeJavaScript('({heading:document.querySelector("h1")?.textContent,alerts:Array.from(document.querySelectorAll("[role=alert]"),item=>item.textContent),loading:document.querySelector(".loading")?.textContent})')
  throw new Error(label + ": " + JSON.stringify(state))
}
async function open(partition, workspace, target = runtime) {
  const window = new BrowserWindow({ show: false, webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  windows.push(window)
  target.attachSession(window.webContents.session)
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    if (/^https?:/.test(details.url)) requests.push(details.url.split("?")[0])
    callback({ cancel: false })
  })
  await window.loadURL("ai-hub://app/" + (workspace ? "?workspace=" + workspace : ""))
  return window
}
async function fillProfile(window, nickname = "test-user", relayUrl = "") {
  await window.webContents.executeJavaScript(`(() => {
    for (const [name,value] of Object.entries({firstName:"Test",lastName:"Account",nickname:${JSON.stringify(nickname)}})) document.querySelector('[name="'+name+'"]').value=value;
    document.querySelector('[name="firstName"]').form.querySelector('[name="relays"]').value=${JSON.stringify(relayUrl)};
    document.querySelector('[name="firstName"]').form.requestSubmit();
  })()`)
  await wait(window, '!!document.querySelector(".identity-mnemonic")', "Backup phrase missing")
}
async function confirm(window) {
  await window.webContents.executeJavaScript('document.querySelector("[name=backedUp]").checked=true;document.querySelector("[name=backedUp]").form.requestSubmit()')
  await wait(window, '!document.querySelector(".identity-page") && !!document.querySelector(".workspace-trigger")', "Registered interface did not open", 300)
}
app.whenReady().then(async () => {
  const { register } = await import("tsx/esm/api")
  register()
  const { testRelay } = await import("../test/fixtures/relay.ts")
  relay = await testRelay(directory)
  const portProbe = require("node:net").createServer().listen(0, "127.0.0.1")
  await require("node:events").once(portProbe, "listening")
  const mobilePort = portProbe.address().port
  await new Promise(done => portProbe.close(done))
  process.env.AI_HUB_MOBILE_PORT = String(mobilePort)
  runtime = await openLocalApp(resolve(__dirname, ".."), join(directory, "data"), { mobileOrigin: "https://hub.example.test" })
  const mobileRequest = (path, options = {}) => new Promise((done, reject) => {
    const request = require("node:http").request({
      hostname: "127.0.0.1",
      port: mobilePort,
      path,
      method: options.method,
      signal: AbortSignal.timeout(6000),
      headers: { host: "hub.example.test", authorization: `Bearer ${runtime.mobile.token}`, ...options.headers }
    }, response => done(new Response(require("node:stream").Readable.toWeb(response), {
      status: response.statusCode,
      headers: response.headers
    })))
    request.once("error", reject)
    request.end(options.body)
  })
  const closedProfile = await mobileRequest("/api/mobile/profile")
  if (closedProfile.status !== 401) throw new Error(`Closed desktop profile returned HTTP ${closedProfile.status}: ${await closedProfile.text()}`)
  await closedProfile.body.cancel()
  const window = await open("persist:registration")
  await wait(window, '!!document.querySelector("[name=firstName]")', "Registration missing on first start")
  if (fs.existsSync(join(directory, "data"))) throw new Error("An account was created before registration")
  await window.webContents.executeJavaScript('document.querySelector("details").open=true;document.querySelector("[name=mnemonic]").value="invalid recovery phrase";document.querySelector("[name=mnemonic]").form.requestSubmit()')
  await wait(window, 'document.body.innerText.includes("fráze není platná")', "Invalid mnemonic was accepted")
  await fillProfile(window, "test-user", relay.url)
  const phrase = await window.webContents.executeJavaScript('document.querySelector(".identity-mnemonic").textContent')
  if (fs.existsSync(join(directory, "data"))) throw new Error("Registration completed before backup confirmation")
  await confirm(window)
  const original = await window.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.json()).then(view=>({account:view.account,workers:view.workers.length}))')
  if (original.account.name !== "test-user" || original.workers !== 0) throw new Error("Wrong profile or inherited workers")
  const mobileProfile = await mobileRequest("/api/mobile/profile").then(response => response.json())
  if (mobileProfile.nickname !== "test-user") throw new Error("Mobile did not use the active desktop profile")
  const paired = await mobileRequest("/mobile/connect")
  if (paired.status !== 303 || paired.headers.get("location") !== "/mobile/app") throw new Error("Mobile renderer login failed")
  const mobilePage = await mobileRequest("/mobile/app")
  if (!mobilePage.ok || !(await mobilePage.text()).includes('<div id="root">')) throw new Error("Mobile renderer was not served")
  const mobileWorkspaces = await mobileRequest("/api/workspaces").then(response => response.json())
  if (mobileWorkspaces.account.id !== original.account.id) throw new Error("Mobile workspaces used a different desktop account")
  const mobileProject = await mobileRequest("/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: directory })
  })
  if (!mobileProject.ok) throw new Error(`Mobile could not create a project: ${mobileProject.status} ${await mobileProject.text()}`)
  const mobileProjectId = (await mobileProject.json()).id
  const stream = await mobileRequest("/api/events", { signal: AbortSignal.timeout(6000) })
  if (!stream.ok) throw new Error("Mobile event stream was refused")
  const reader = stream.body.getReader()
  try {
    let events = ""
    while (!events.includes("\n\n")) {
      const chunk = await reader.read()
      if (chunk.done) throw new Error("Mobile event stream ended before the snapshot")
      events += Buffer.from(chunk.value).toString("utf8")
    }
    if (!events.includes(mobileProjectId)) throw new Error("Mobile did not receive the new project")
  } finally { await reader.cancel() }
  const selectedAtRegistration = await window.webContents.executeJavaScript('fetch("/api/relays").then(r=>r.json())')
  if (JSON.stringify(selectedAtRegistration) !== JSON.stringify([relay.url])) throw new Error("Registration did not use selected relay")
  recoveryRuntime = await openLocalApp(resolve(__dirname, ".."), join(directory, "recovery-data"), { registerDefault: false })
  const recoveredOnNewPC = await open("persist:fresh-recovery", undefined, recoveryRuntime)
  await wait(recoveredOnNewPC, '!!document.querySelector("[name=mnemonic]")', "Fresh recovery missing")
  await recoveredOnNewPC.webContents.executeJavaScript(`(() => {
    document.querySelector("details").open=true;
    const field=document.querySelector("[name=mnemonic]");field.value=${JSON.stringify(phrase)};
    field.form.querySelector("[name=relays]").value="https://invalid.example";field.form.requestSubmit();
  })()`)
  await wait(recoveredOnNewPC, 'document.body.innerText.includes("Relay musí být platná")', "Invalid login relay was accepted")
  if (!await recoveredOnNewPC.webContents.executeJavaScript(`document.querySelector("[name=mnemonic]").value===${JSON.stringify(phrase)} && document.querySelector("[name=mnemonic]").form.querySelector("[name=relays]").value==="https://invalid.example"`)) throw new Error("Failed login cleared the mnemonic or relay")
  await recoveredOnNewPC.webContents.executeJavaScript(`document.querySelector("[name=mnemonic]").form.querySelector("[name=relays]").value=${JSON.stringify(relay.url)};document.querySelector("[name=mnemonic]").form.requestSubmit()`)
  await wait(recoveredOnNewPC, '!!document.querySelector(".workspace-trigger")', "Fresh identity did not restore through selected relay", 300)
  const fresh = await recoveredOnNewPC.webContents.executeJavaScript('Promise.all([fetch("/api/workspaces").then(r=>r.json()),fetch("/api/relays").then(r=>r.json())])')
  if (fresh[0].account.id !== original.account.id || JSON.stringify(fresh[1]) !== JSON.stringify([relay.url])) throw new Error("Fresh recovery has wrong identity or relay")
  recoveredOnNewPC.destroy(); await recoveryRuntime.dispose(); recoveryRuntime = undefined

  const loaded = require("node:events").once(window.webContents, "did-finish-load")
  window.reload()
  await loaded
  await wait(window, '!!document.querySelector(".workspace-trigger")', "Saved account was not reopened")
  const restored = await open("persist:restoration")
  await wait(restored, '!!document.querySelector("[name=mnemonic]")', "Recovery form missing")
  await restored.webContents.executeJavaScript(`document.querySelector("details").open=true;document.querySelector("[name=mnemonic]").value=${JSON.stringify(phrase)};document.querySelector("[name=mnemonic]").form.querySelector("[name=relays]").value="";document.querySelector("[name=mnemonic]").form.requestSubmit()`)
  await wait(restored, '!!document.querySelector(".workspace-trigger")', "Recovered account did not reopen automatically")
  const recoveredId = await restored.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.json()).then(view=>view.account.id)')
  if (recoveredId !== original.account.id) throw new Error("Recovered account has a different identity")
  window.destroy()
  await restored.webContents.executeJavaScript('document.querySelector("button[aria-label=Nastavení]").click()')
  await wait(restored, '!!document.querySelector("button[aria-label=Profil]")', "Profile settings navigation missing")
  await restored.webContents.executeJavaScript('document.querySelector("button[aria-label=Profil]").click()')
  await wait(restored, '!!document.querySelector(".profile-details")', "Profile details missing")
  const fields = await restored.webContents.executeJavaScript('Array.from(document.querySelectorAll(".profile-details dd"), item=>item.textContent)')
  if (JSON.stringify(fields) !== JSON.stringify(["Test", "Account", "test-user"])) throw new Error("Incorrect profile fields")
  await restored.webContents.executeJavaScript(`document.querySelector('button[aria-label="Evolu relays"]').click()`)
  await wait(restored, '!!document.querySelector("#evolu-relay-url")', "Relay settings missing")
  await restored.webContents.executeJavaScript('document.querySelector("#evolu-relay-url").value="ws://127.0.0.1:9";document.querySelector("#evolu-relay-url").form.requestSubmit()')
  await wait(restored, 'Array.from(document.querySelectorAll("code")).some(item=>item.textContent==="ws://127.0.0.1:9/")', "Relay was not added")
  const savedRelays = await restored.webContents.executeJavaScript('fetch("/api/relays").then(r=>r.json())')
  if (JSON.stringify(savedRelays) !== JSON.stringify(["ws://127.0.0.1:9/"])) throw new Error("Relay was not saved to Evolu")
  await restored.webContents.executeJavaScript('document.querySelector("#evolu-relay-url").value="ws://127.0.0.1:9/";document.querySelector("#evolu-relay-url").form.requestSubmit()')
  await wait(restored, 'document.body.innerText.includes("Tento relay už je v seznamu")', "Duplicate relay was accepted")
  await restored.webContents.executeJavaScript('document.querySelector("button[name=remove]").click()')
  await wait(restored, 'document.body.innerText.includes("Žádný relay není nastavený")', "Relay was not removed")
  await restored.webContents.executeJavaScript('document.querySelector("button[aria-label=Profil]").click()')
  await wait(restored, '!!document.querySelector(".profile-details")', "Profile did not reopen")
  await restored.webContents.executeJavaScript('fetch("/api/workspaces",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"Kept after logout",kind:"local"})}).then(r=>{if(!r.ok)throw Error("Workspace persistence fixture failed")})')
  await restored.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(button=>button.textContent==="Odhlásit").click()')
  await wait(restored, 'document.querySelector("h1")?.textContent === "Vítej v AI Hubu"', "Logout did not return to login")
  const status = await restored.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.status)')
  if (status !== 401) throw new Error("Local account remained active after logout")
  if ((await mobileRequest("/api/mobile/profile")).status !== 401) throw new Error("Mobile profile remained active after desktop logout")
  const loggedOutLoaded = require("node:events").once(restored.webContents, "did-finish-load")
  restored.reload(); await loggedOutLoaded
  await wait(restored, 'document.querySelector("h1")?.textContent === "Vítej v AI Hubu"', "Logout did not survive reload")
  await restored.webContents.executeJavaScript(`document.querySelector("details").open=true;document.querySelector("[name=mnemonic]").value=${JSON.stringify(phrase)};document.querySelector("[name=mnemonic]").form.querySelector("[name=relays]").value="";document.querySelector("[name=mnemonic]").form.requestSubmit()`)
  await wait(restored, '!!document.querySelector(".workspace-trigger")', "Login after logout failed")
  const kept = await restored.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.json()).then(view=>view.workspaces.some(item=>item.name==="Kept after logout"))')
  if (!kept) throw new Error("Logout removed account data")
  const configured = await restored.webContents.executeJavaScript(`fetch("/api/relays",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({urls:[${JSON.stringify(relay.url)}]})}).then(r=>r.status)`)
  if (configured !== 200) throw new Error("Test relay setup failed")
  const shared = await restored.webContents.executeJavaScript('fetch("/api/workspaces",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"Shared through relay",kind:"server"})}).then(r=>r.json())')
  const projectStatus = await restored.webContents.executeJavaScript(`fetch("/api/projects?workspace=${shared.id}",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({path:${JSON.stringify(directory)}})}).then(r=>r.status)`)
  if (projectStatus !== 200) throw new Error("Shared project fixture failed")
  restored.destroy()
  const alice = await open("persist:restoration", shared.id)
  await wait(alice, '!!document.querySelector(".workspace-trigger")', "Alice did not reopen")
  await alice.webContents.executeJavaScript('document.querySelector("button[aria-label=Nastavení]").click()')
  await wait(alice, '!!document.querySelector("button[aria-label=Členové]")', "Members navigation missing")
  await alice.webContents.executeJavaScript('document.querySelector("button[aria-label=Členové]").click()')
  await wait(alice, 'Array.from(document.querySelectorAll("button")).some(button=>button.textContent.trim()==="Pozvat uživatele")', "Invite button missing")
  if (await alice.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.trim()==="Nový účet")')) throw new Error("Legacy token account creation is still offered")
  await alice.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="Pozvat uživatele").click()')
  await alice.webContents.executeJavaScript('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="Vytvořit pozvánku").click()')
  await wait(alice, '!!document.querySelector("textarea[name=workspace-invitation]")', "Portable invite missing")
  const invitation = await alice.webContents.executeJavaScript('document.querySelector("textarea[name=workspace-invitation]").value')
  if (invitation.includes(phrase)) throw new Error("Invitation exposed personal mnemonic")
  // The receiving application has an entirely separate installation directory.
  recipientRuntime = await openLocalApp(resolve(__dirname, ".."), join(directory, "recipient-data"), { registerDefault: false })
  const bob = await open("persist:bob", undefined, recipientRuntime)
  await wait(bob, '!!document.querySelector("[name=firstName]")', "Second account registration missing")
  await fillProfile(bob, "bob")
  await confirm(bob)
  const before = await bob.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.json())')
  if (before.account.id === original.account.id || before.accounts.some(account=>account.id===original.account.id) || before.workspaces.some(item=>item.id===shared.id)) throw new Error("PC accounts leaked into the receiving installation")
  await bob.webContents.executeJavaScript('document.querySelector(".workspace-trigger").click()')
  await wait(bob, '!!document.querySelector(".workspace-join")', "Join invitation missing from switcher")
  await bob.webContents.executeJavaScript(`document.querySelector(".workspace-join").open=true;document.querySelector("textarea[name=inviteCode]").value=${JSON.stringify(invitation)};document.querySelector("textarea[name=inviteCode]").form.requestSubmit()`)
  await wait(bob, 'document.querySelector(".workspace-trigger-name")?.textContent === "Shared through relay" && !document.body.innerText.includes("Načítám workspace z relay")', "Accepted workspace did not synchronize")
  await wait(bob, 'document.body.innerText.includes(' + JSON.stringify(require("node:path").basename(directory)) + ')', "Shared project did not appear in recipient UI")
  const accepted = await bob.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.json())')
  if (accepted.workspaces.find(item=>item.id===shared.id)?.members[before.account.id] !== "member") throw new Error("Invite did not become membership")
  alice.destroy()
  await runtime.dispose(); runtime = undefined
  const independent = await bob.webContents.executeJavaScript('fetch("/api/workspaces").then(r=>r.json()).then(view=>view.workspaces.some(item=>item.name==="Shared through relay"))')
  if (!independent) throw new Error("Recipient depends on the creator application")
  if (requests.length) throw new Error("Desktop attempted an HTTP request")
  console.log("Desktop registration, recovery, profile fields, logout, persistent logout, login again, retained data, portable relay invitation between isolated installations, relay add/remove/validation and zero HTTP requests passed.")
  for (const item of windows) if (!item.isDestroyed()) item.destroy()
  await runtime?.dispose(); runtime = undefined
  await recipientRuntime?.dispose(); recipientRuntime = undefined
  await relay?.close(); relay = undefined
  app.quit()
}).catch(async error => { console.error(error.stack); for (const item of windows) if (!item.isDestroyed()) item.destroy(); await runtime?.dispose(); await recoveryRuntime?.dispose(); await recipientRuntime?.dispose(); await relay?.close(); app.exit(1) })
setTimeout(() => app.exit(2), 120000).unref()
app.on("will-quit", () => fs.rmSync(directory, { recursive: true, force: true }))
