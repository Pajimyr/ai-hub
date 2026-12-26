import { Schema } from "effect"

const Temp = Schema.optionalKey(Schema.Number)

/**
 * A snapshot of the machine a worker runs on. Rates are bytes per second and loads are 0–100 %.
 * A missing temperature means the machine exposes no sensor for it.
 */
export const SystemMetrics = Schema.Struct({
  at: Schema.Number,
  cpu: Schema.Struct({ load: Schema.Number, cores: Schema.Number, loadavg: Schema.Number, temp: Temp }),
  memory: Schema.Struct({ used: Schema.Number, total: Schema.Number, temp: Temp }),
  disk: Schema.Struct({
    read: Schema.Number,
    write: Schema.Number,
    /** Share of time the busiest disk was serving requests. */
    util: Schema.Number,
    /** Share of CPU time spent waiting for I/O, the "wai" column of dstat. */
    wait: Schema.Number,
    swapUsed: Schema.Number,
    swapTotal: Schema.Number,
    temp: Temp
  }),
  net: Schema.Struct({ rx: Schema.Number, tx: Schema.Number, temp: Temp }),
  gpu: Schema.optionalKey(Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    load: Schema.optionalKey(Schema.Number),
    vramUsed: Schema.optionalKey(Schema.Number),
    vramTotal: Schema.optionalKey(Schema.Number),
    temp: Temp
  }))
})
export type SystemMetrics = typeof SystemMetrics.Type
