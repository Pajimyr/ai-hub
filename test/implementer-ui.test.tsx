// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { Schema } from "effect"
import { Settings, type Thread } from "../src/shared/schema.ts"
import { NewThread } from "../src/web/NewThread.tsx"
import { SettingsModal } from "../src/web/SettingsModal.tsx"

const settings: Settings = { defaultProvider: "claude", defaultModel: "sonnet", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" }
const thread: Thread = { id: "recent", title: "Rozdělaná práce", provider: "claude", model: "sonnet", mode: "ask", cwd: "/tmp", createdAt: 1, updatedAt: 1, messages: [{ id: "message", role: "user", text: "Úkol", status: "done", createdAt: 1 }] }
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren() })

it("accepts existing settings without a palette and preserves all six palette values through decoding", () => {
  const decode = Schema.decodeUnknownOption(Settings)
  expect(decode(settings)).toMatchObject({ _tag: "Some", value: settings })
  for (const palette of ["A", "B", "C", "D", "E", "F"]) {
    expect(decode({ ...settings, palette })).toMatchObject({ _tag: "Some", value: { palette } })
  }
  expect(decode({ ...settings, palette: "invalid" })).toMatchObject({ _tag: "None" })
})

it("starts a thread with the selected project, honours Ctrl+Enter and protects modal keyboard interaction", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const onStart = vi.fn(), onSelect = vi.fn()
  await act(async () => root.render(<NewThread threads={[thread]} projects={[{ id: "p", name: "Projekt", path: "/tmp", createdAt: 1, missing: false }]} approvals={{}} sendKey="mod-enter" onStart={onStart} onSelect={onSelect} />))
  try {
    const input = host.querySelector("textarea")!
    const project = host.querySelector("select")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "  Oprav chybu  ")
      input.dispatchEvent(new Event("input", { bubbles: true }))
      project.value = "p"
      project.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })))
    expect(onStart).not.toHaveBeenCalled()
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })))
    expect(onStart).toHaveBeenCalledWith("Oprav chybu", "p")
    const dialog = document.createElement("dialog")
    dialog.open = true
    document.body.append(dialog)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", altKey: true }))
    expect(onSelect).not.toHaveBeenCalled()
    dialog.remove()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", altKey: true }))
    expect(onSelect).toHaveBeenCalledWith("recent")
  } finally { await act(async () => root.unmount()) }
})

it("saves the chosen palette without changing theme or other settings", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn()
  await act(async () => root.render(<SettingsModal settings={settings} projects={[]} threads={[]} approvals={{}} harnesses={[]} initial="appearance" onSave={save} onClose={() => {}} onError={() => {}} />))
  try {
    const ink = [...host.querySelectorAll("button")].find(button => button.textContent === "Ink")!
    await act(async () => ink.click())
    expect(save).toHaveBeenCalledWith({ ...settings, palette: "C" })
  } finally { await act(async () => root.unmount()) }
})

it("shows the custom-instructions prefix, hint and count, flushes with Ctrl+Enter and keeps the breadcrumb on Nastavení", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn()
  await act(async () => root.render(<SettingsModal settings={settings} projects={[]} threads={[]} approvals={{}} harnesses={[]} initial="general" onSave={save} onClose={() => {}} onError={() => {}} />))
  try {
    expect(host.querySelector(".instr .glyph")?.textContent).toBe(">")
    expect(host.querySelector(".instr .foot")?.textContent).toContain("0 znaků")
    expect(host.querySelector(".s-head .crumb")?.textContent).toContain("Nastavení")
    const field = host.querySelector<HTMLTextAreaElement>(".instr textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Odpovídej česky")
      field.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector(".instr .count")?.textContent).toBe("15 znaků")
    expect(save).not.toHaveBeenCalled()
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })))
    expect(save).toHaveBeenCalledWith({ ...settings, systemPrompt: "Odpovídej česky" })
  } finally { await act(async () => root.unmount()) }
})
