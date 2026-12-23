import { expect, it } from "vitest"
import { difference, parseCpu, parseDisks, parseMeminfo, parseNet, type Counters } from "../src/server/system-metrics.ts"

it("reads CPU idle and iowait from /proc/stat", () => {
  expect(parseCpu("cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3 4\n")).toEqual({ total: 1000, idle: 850, iowait: 50 })
})

it("counts only whole physical disks and physical network interfaces", () => {
  const diskstats = [
    "   7       0 loop0 14 0 34 1 0 0 999 0 0 2 1",
    "   8       0 sda 10 0 100 5 20 0 200 7 0 300 12",
    "   8       1 sda1 10 0 100 5 20 0 200 7 0 300 12"
  ].join("\n")
  expect(parseDisks(diskstats, new Set(["sda"]))).toEqual({ read: 100 * 512, write: 200 * 512, ticks: { sda: 300 } })
  const dev = "Inter-|\n face |\n    lo: 500 1 0 0 0 0 0 0 500 1 0 0 0 0 0 0\nenp3s0: 1000 9 0 0 0 0 0 0 400 3 0 0 0 0 0 0\n"
  expect(parseNet(dev, new Set(["enp3s0"]))).toEqual({ rx: 1000, tx: 400 })
})

it("reads /proc/meminfo in bytes", () => {
  expect(parseMeminfo("MemTotal:       1000 kB\nSwapFree:          0 kB\n")).toEqual({ MemTotal: 1024000, SwapFree: 0 })
})

it("turns two readings into loads and per-second rates like dstat", () => {
  const before: Counters = { at: 0, cpu: { total: 1000, idle: 800, iowait: 10 }, disk: { read: 0, write: 0, ticks: { sda: 0, sdb: 100 } }, net: { rx: 0, tx: 0 } }
  const after: Counters = { at: 2000, cpu: { total: 1200, idle: 900, iowait: 30 }, disk: { read: 4000, write: 2000, ticks: { sda: 500, sdb: 2600 } }, net: { rx: 1000, tx: 500 } }
  expect(difference(before, after)).toEqual({ cpu: 50, wait: 10, read: 2000, write: 1000, util: 100, rx: 500, tx: 250 })
})
