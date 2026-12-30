import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import { cpus, loadavg } from "node:os"
import { join } from "node:path"
import type { SystemMetrics } from "../shared/metrics.ts"

/** How often the monitor samples the counters; rates are averaged over this window. */
const INTERVAL = 2000
const SECTOR = 512

/** Cumulative kernel counters; a snapshot is the difference of two of them. */
export interface Counters {
  readonly at: number
  readonly cpu: { readonly total: number; readonly idle: number; readonly iowait: number }
  readonly disk: { readonly read: number; readonly write: number; readonly ticks: Readonly<Record<string, number>> }
  readonly net: { readonly rx: number; readonly tx: number }
}

const text = (path: string) => readFile(path, "utf8").catch(() => undefined)
const number = async (path: string) => {
  const value = Number((await text(path))?.trim())
  return Number.isFinite(value) ? value : undefined
}

/** The first line of /proc/stat: user nice system idle iowait irq softirq steal … */
export const parseCpu = (stat: string): Counters["cpu"] => {
  const fields = (stat.split("\n").find((line) => line.startsWith("cpu ")) ?? "").trim().split(/\s+/).slice(1, 9).map(Number)
  const [, , , idle = 0, iowait = 0] = fields
  return { total: fields.reduce((sum, value) => sum + (value || 0), 0), idle: idle + iowait, iowait }
}

/** Sums sectors over whole physical disks and keeps per-disk busy time in ms. */
export const parseDisks = (diskstats: string, disks: ReadonlySet<string>): Counters["disk"] => {
  let read = 0
  let write = 0
  const ticks: Record<string, number> = {}
  for (const line of diskstats.split("\n")) {
    const fields = line.trim().split(/\s+/)
    const name = fields[2]
    if (!name || !disks.has(name)) continue
    read += Number(fields[5]) * SECTOR
    write += Number(fields[9]) * SECTOR
    ticks[name] = Number(fields[12])
  }
  return { read, write, ticks }
}

export const parseNet = (dev: string, interfaces: ReadonlySet<string>): Counters["net"] => {
  let rx = 0
  let tx = 0
  for (const line of dev.split("\n").slice(2)) {
    const [name, rest] = line.split(":")
    if (!rest || !interfaces.has(name!.trim())) continue
    const fields = rest.trim().split(/\s+/).map(Number)
    rx += fields[0] ?? 0
    tx += fields[8] ?? 0
  }
  return { rx, tx }
}

/** Values of /proc/meminfo in bytes. */
export const parseMeminfo = (meminfo: string): Readonly<Record<string, number>> =>
  Object.fromEntries(meminfo.split("\n").flatMap((line) => {
    const match = /^(\w+):\s+(\d+)/.exec(line)
    return match ? [[match[1]!, Number(match[2]) * 1024]] : []
  }))

const percent = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0)
const rate = (now: number, before: number, seconds: number) => (seconds > 0 ? Math.max(0, now - before) / seconds : 0)

/** Turns two counter readings into rates and loads. */
export const difference = (previous: Counters, current: Counters) => {
  const seconds = (current.at - previous.at) / 1000
  const total = current.cpu.total - previous.cpu.total
  const util = Object.entries(current.disk.ticks).reduce(
    (busiest, [name, ticks]) => Math.max(busiest, percent(ticks - (previous.disk.ticks[name] ?? ticks), seconds * 1000)),
    0
  )
  return {
    cpu: percent(total - (current.cpu.idle - previous.cpu.idle), total),
    wait: percent(current.cpu.iowait - previous.cpu.iowait, total),
    read: rate(current.disk.read, previous.disk.read, seconds),
    write: rate(current.disk.write, previous.disk.write, seconds),
    util,
    rx: rate(current.net.rx, previous.net.rx, seconds),
    tx: rate(current.net.tx, previous.net.tx, seconds)
  }
}

/** Real devices only: loop, ram, zram, device-mapper, veth and bridges would count the same bytes twice. */
const physical = async (directory: string) => {
  const names = await readdir(directory).catch(() => [] as string[])
  return new Set(names.filter((name) => existsSync(join(directory, name, "device"))))
}

interface Sensors {
  cpu?: number
  gpu?: number
  disk?: number
  memory?: number
  net?: number
}

const CPU_SENSORS = new Set(["k10temp", "coretemp", "zenpower", "cpu_thermal", "soc_thermal"])
const GPU_SENSORS = new Set(["amdgpu", "radeon", "nouveau", "i915", "xe"])
const DISK_SENSORS = new Set(["drivetemp", "nvme"])
const MEMORY_SENSORS = new Set(["spd5118", "jc42"])

/** The hottest sensor of each kind, in °C. */
const sensors = async (): Promise<Sensors> => {
  const found: Sensors = {}
  const keep = (kind: keyof Sensors, value: number | undefined) => {
    if (value !== undefined && value > -40 && value < 200) found[kind] = Math.max(found[kind] ?? -Infinity, value)
  }
  const root = "/sys/class/hwmon"
  for (const entry of await readdir(root).catch(() => [] as string[])) {
    const dir = join(root, entry)
    const name = (await text(join(dir, "name")))?.trim() ?? ""
    const files = await readdir(dir).catch(() => [] as string[])
    const inputs = files.filter((file) => /^temp\d+_input$/.test(file))
    if (!inputs.length) continue
    const values = await Promise.all(inputs.map(async (file) => ({
      label: (await text(join(dir, file.replace("_input", "_label"))))?.trim(),
      value: ((await number(join(dir, file))) ?? NaN) / 1000
    })))
    const valid = values.filter((item) => Number.isFinite(item.value))
    if (!valid.length) continue
    const hottest = Math.max(...valid.map((item) => item.value))
    if (CPU_SENSORS.has(name)) {
      // Tctl/Tdie on AMD and "Package id" on Intel describe the whole chip.
      keep("cpu", valid.find((item) => /^(Tdie|Tctl|Package id)/.test(item.label ?? ""))?.value ?? hottest)
    } else if (GPU_SENSORS.has(name)) keep("gpu", valid.find((item) => item.label === "edge")?.value ?? hottest)
    else if (DISK_SENSORS.has(name)) keep("disk", valid.find((item) => item.label === "Composite")?.value ?? hottest)
    else if (MEMORY_SENSORS.has(name)) keep("memory", hottest)
    else if (existsSync(join(dir, "device", "net"))) keep("net", hottest)
  }
  return found
}

const mib = (value?: string) => (value && Number.isFinite(Number(value)) ? Number(value) * 1024 * 1024 : undefined)

const nvidia = () =>
  new Promise<SystemMetrics["gpu"] | undefined>((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"],
      { timeout: 1500 },
      (error, stdout) => {
        const [name, load, used, total, temp] = (error ? "" : stdout.split("\n")[0] ?? "").split(",").map((field) => field.trim())
        if (!name) return resolve(undefined)
        resolve({
          name,
          ...(Number.isFinite(Number(load)) ? { load: Number(load) } : {}),
          ...(mib(used) !== undefined ? { vramUsed: mib(used)! } : {}),
          ...(mib(total) !== undefined ? { vramTotal: mib(total)! } : {}),
          ...(Number.isFinite(Number(temp)) ? { temp: Number(temp) } : {})
        })
      }
    )
  })

/** AMD exposes load and VRAM in sysfs; the busiest card wins. */
const drmGpu = async (): Promise<SystemMetrics["gpu"] | undefined> => {
  const root = "/sys/class/drm"
  let best: { load?: number; vramUsed?: number; vramTotal?: number } | undefined
  for (const card of (await readdir(root).catch(() => [] as string[])).filter((name) => /^card\d+$/.test(name))) {
    const device = join(root, card, "device")
    const [load, vramUsed, vramTotal] = await Promise.all([
      number(join(device, "gpu_busy_percent")),
      number(join(device, "mem_info_vram_used")),
      number(join(device, "mem_info_vram_total"))
    ])
    if (load === undefined && vramTotal === undefined) continue
    if (!best || (load ?? 0) > (best.load ?? 0))
      best = { ...(load !== undefined ? { load } : {}), ...(vramUsed !== undefined ? { vramUsed } : {}), ...(vramTotal !== undefined ? { vramTotal } : {}) }
  }
  return best
}

/** Samples the machine in the background so a request never waits for a measurement. */
export class SystemMonitor {
  private previous: Counters | undefined
  private snapshot: SystemMetrics | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private stopped = false
  private readonly hasNvidia = existsSync("/proc/driver/nvidia")

  /** Linux only: other systems do not have the /proc and /sys files it reads. */
  static readonly supported = process.platform === "linux"

  start() {
    if (!SystemMonitor.supported || this.timer || this.stopped) return this
    const loop = async () => {
      try {
        await this.sample()
      } catch (error) {
        console.error(`Metriky: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!this.stopped) {
        this.timer = setTimeout(() => void loop(), INTERVAL)
        this.timer.unref?.()
      }
    }
    this.timer = setTimeout(() => void loop(), 0)
    this.timer.unref?.()
    return this
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  latest(): SystemMetrics | undefined {
    return this.snapshot
  }

  private async sample() {
    const [stat, diskstats, dev, meminfo, disks, interfaces, temps, gpu] = await Promise.all([
      text("/proc/stat"),
      text("/proc/diskstats"),
      text("/proc/net/dev"),
      text("/proc/meminfo"),
      physical("/sys/block"),
      physical("/sys/class/net"),
      sensors(),
      this.hasNvidia ? nvidia() : drmGpu()
    ])
    const current: Counters = {
      at: Date.now(),
      cpu: parseCpu(stat ?? ""),
      disk: parseDisks(diskstats ?? "", disks),
      net: parseNet(dev ?? "", interfaces)
    }
    const previous = this.previous
    this.previous = current
    if (!previous) return
    const delta = difference(previous, current)
    const memory = parseMeminfo(meminfo ?? "")
    const total = memory.MemTotal ?? 0
    const gpuTemp = gpu?.temp ?? temps.gpu
    this.snapshot = {
      at: current.at,
      cpu: { load: delta.cpu, cores: cpus().length, loadavg: loadavg()[0] ?? 0, ...(temps.cpu !== undefined ? { temp: temps.cpu } : {}) },
      memory: { used: Math.max(0, total - (memory.MemAvailable ?? memory.MemFree ?? 0)), total, ...(temps.memory !== undefined ? { temp: temps.memory } : {}) },
      disk: {
        read: delta.read,
        write: delta.write,
        util: delta.util,
        wait: delta.wait,
        swapUsed: Math.max(0, (memory.SwapTotal ?? 0) - (memory.SwapFree ?? 0)),
        swapTotal: memory.SwapTotal ?? 0,
        ...(temps.disk !== undefined ? { temp: temps.disk } : {})
      },
      net: { rx: delta.rx, tx: delta.tx, ...(temps.net !== undefined ? { temp: temps.net } : {}) },
      ...(gpu || gpuTemp !== undefined ? { gpu: { ...gpu, ...(gpuTemp !== undefined ? { temp: gpuTemp } : {}) } } : {})
    }
  }
}
