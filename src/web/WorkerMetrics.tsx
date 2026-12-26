import { useEffect, useState, type ReactNode } from "react"
import type { SystemMetrics } from "../shared/metrics.ts"
import { formatBytes } from "./format.ts"
import { Icon, type IconName } from "./Icon.tsx"
import { workspaceRequest } from "./workspace-api.ts"

/** The worker samples every 2 s; asking more often would only repeat the same numbers. */
const REFRESH = 2000
/** Older than this, the numbers no longer describe the machine: the worker stopped reporting. */
const STALE = 15_000

interface Load {
  readonly metrics: SystemMetrics | undefined
  readonly error: string | undefined
  /** When the last answer arrived; absent until the first one. */
  readonly checkedAt: number | undefined
}
const EMPTY: Load = { metrics: undefined, error: undefined, checkedAt: undefined }

/** Polls the worker's machine load only while the panel is open. */
export function useWorkerMetrics(workerId: string | undefined, open: boolean): Load {
  const [state, setState] = useState<Load & { readonly workerId?: string }>(EMPTY)
  useEffect(() => {
    if (!open || !workerId) return
    let cancelled = false
    const load = () =>
      workspaceRequest<{ metrics: SystemMetrics | null }>(`/api/workspaces/workers/${encodeURIComponent(workerId)}/metrics`).then(
        (data) => !cancelled && setState({ workerId, metrics: data.metrics ?? undefined, error: undefined, checkedAt: Date.now() }),
        (error: unknown) =>
          !cancelled &&
          setState((previous) => ({
            ...(previous.workerId === workerId ? previous : EMPTY),
            workerId,
            error: error instanceof Error ? error.message : String(error),
            checkedAt: Date.now()
          }))
      )
    void load()
    const timer = setInterval(() => void load(), REFRESH)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [workerId, open])
  // Numbers of the previously shown worker must not appear under another one's name.
  return state.workerId === workerId ? state : EMPTY
}

const percent = (value: number) => `${Math.round(value)} %`
const ratio = (used: number, total: number) => (total > 0 ? (used / total) * 100 : 0)
/** Same thresholds for every meter: calm, busy, saturated. */
const tone = (value: number) => (value >= 90 ? "hot" : value >= 70 ? "warm" : undefined)
const heat = (temp: number) => (temp >= 85 ? "hot" : temp >= 70 ? "warm" : undefined)

function Temp({ value }: { value: number | undefined }) {
  if (value === undefined)
    return <span className="wm-temp none" title="Stroj pro tuto část nehlásí teplotní senzor"><Icon name="thermometer" size="x" />— °C</span>
  return <span className={`wm-temp${heat(value) ? ` ${heat(value)}` : ""}`} title="Nejteplejší senzor této části"><Icon name="thermometer" size="x" />{Math.round(value)} °C</span>
}

function Row({ label, value, meter, title }: { label: string; value: string; meter?: number; title?: string }) {
  const level = meter === undefined ? undefined : Math.min(100, Math.max(0, meter))
  return (
    <div className="wm-row" title={title}>
      <span className="wm-label">{label}</span>
      {level !== undefined ? (
        <span className="wm-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level)}>
          <i className={tone(level)} style={{ width: `${level}%` }} />
        </span>
      ) : (
        <span className="wm-meter-space" />
      )}
      <span className="wm-value">{value}</span>
    </div>
  )
}

function Section({ title, icon, temp, children }: { title: string; icon: IconName; temp: number | undefined; children: ReactNode }) {
  return (
    <section className="wm-sec" aria-label={title}>
      <h3 className="wm-sec-h">
        <span className="wm-sec-t"><Icon name={icon} size="s" />{title}</span>
        <Temp value={temp} />
      </h3>
      {children}
    </section>
  )
}

export function MetricsBody({ metrics, now }: { metrics: SystemMetrics; now: number }) {
  const { cpu, memory, disk, net, gpu } = metrics
  return (
    <>
      {now - metrics.at > STALE && (
        <p className="wm-note warn">Poslední data jsou {Math.round((now - metrics.at) / 1000)} s stará: worker nehlásí stav.</p>
      )}
      <div className="wm-cols">
        <div className="wm-col">
          <Section title="CPU" icon="cpu" temp={cpu.temp}>
            <Row label="Zatížení" value={percent(cpu.load)} meter={cpu.load} />
            <Row label="Load" value={`${cpu.loadavg.toLocaleString("cs-CZ", { maximumFractionDigits: 2 })} / ${cpu.cores}`} meter={ratio(cpu.loadavg, cpu.cores)} title="Průměrná zátěž za 1 minutu vůči počtu jader" />
          </Section>
          <Section title="Disk" icon="hard-drive" temp={disk.temp}>
            <Row label="Vytížení" value={percent(disk.util)} meter={disk.util} title="Jak velkou část času nejvytíženější disk obsluhoval požadavky" />
            <Row label="wai" value={percent(disk.wait)} meter={disk.wait} title="Čas CPU strávený čekáním na I/O (sloupec wai v dstat)" />
            <Row label="Čtení" value={`${formatBytes(disk.read)}/s`} />
            <Row label="Zápis" value={`${formatBytes(disk.write)}/s`} />
            <Row label="Swap" value={disk.swapTotal > 0 ? `${formatBytes(disk.swapUsed)} / ${formatBytes(disk.swapTotal)}` : "vypnutý"} meter={disk.swapTotal > 0 ? ratio(disk.swapUsed, disk.swapTotal) : undefined} />
          </Section>
        </div>
        <div className="wm-col">
          <Section title="RAM" icon="memory" temp={memory.temp}>
            <Row label="Obsazeno" value={`${formatBytes(memory.used)} / ${formatBytes(memory.total)}`} meter={ratio(memory.used, memory.total)} />
          </Section>
          <Section icon="gpu" title={gpu?.name ? `GPU · ${gpu.name}` : "GPU"} temp={gpu?.temp}>
            {gpu ? (
              <>
                <Row label="Zatížení" value={gpu.load !== undefined ? percent(gpu.load) : "—"} meter={gpu.load} />
                {gpu.vramTotal !== undefined && gpu.vramTotal > 0 && (
                  <Row label="VRAM" value={`${formatBytes(gpu.vramUsed ?? 0)} / ${formatBytes(gpu.vramTotal)}`} meter={ratio(gpu.vramUsed ?? 0, gpu.vramTotal)} />
                )}
              </>
            ) : (
              <p className="wm-note">Grafika nehlásí vytížení.</p>
            )}
          </Section>
          <Section title="Síť" icon="network" temp={net.temp}>
            <Row label="Příjem" value={`${formatBytes(net.rx)}/s`} />
            <Row label="Odesílání" value={`${formatBytes(net.tx)}/s`} />
          </Section>
        </div>
      </div>
    </>
  )
}

/** Contents of the floating panel above the worker chip. */
export function WorkerMetricsPanel({ worker, open }: { worker: { readonly id: string; readonly name: string; readonly online: boolean; readonly local: boolean }; open: boolean }) {
  const { metrics, error, checkedAt } = useWorkerMetrics(worker.id, open)
  return (
    <div className="worker-metrics">
      <div className="wm-head">
        <span className={`wm-dot${worker.online ? " ok" : ""}`} aria-hidden="true" />
        <span className="wm-name">{worker.name}</span>
        <span className="wm-kind">{worker.local ? "lokální" : "vzdálený"} · {worker.online ? "online" : "offline"}</span>
      </div>
      <div className="wm-body">
        {metrics && checkedAt !== undefined ? (
          <MetricsBody metrics={metrics} now={checkedAt} />
        ) : checkedAt === undefined ? (
          <p className="wm-note">Načítám metriky…</p>
        ) : error ? (
          <p className="wm-note warn">{error}</p>
        ) : (
          <p className="wm-note">Worker zatím neposílá metriky. Aktualizuj ho na novou verzi AI Hubu (nebo počkej pár sekund po startu).</p>
        )}
      </div>
    </div>
  )
}
