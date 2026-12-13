import { Schema } from "effect"

export const BrowserAction = Schema.Struct({
  action: Schema.Literals(["status", "open", "navigate", "back", "forward", "reload", "close", "snapshot", "screenshot", "click", "fill", "type", "press", "scroll", "resize", "evaluate", "pointer"]),
  url: Schema.optionalKey(Schema.String),
  selector: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  expression: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  phase: Schema.optionalKey(Schema.Literals(["move", "down", "up"])),
  button: Schema.optionalKey(Schema.Literals(["left", "middle", "right"])),
  count: Schema.optionalKey(Schema.Number),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number)
})
export type BrowserAction = typeof BrowserAction.Type
export interface BrowserState {
  readonly open: boolean
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly error?: string
  readonly width: number
  readonly height: number
}
