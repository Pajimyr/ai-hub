import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent as ReactPointerEvent } from "react"

/** How long the pointer must rest on the workspace chip before the panel slides up. */
const OPEN_DELAY = 90
/** How often the hover panel checks whether the pointer and focus have both left it. */
const CLOSE_CHECK = 200

export interface SidebarPanel {
  readonly open: boolean
  /** Open on purpose (click, keyboard, Ctrl+K) rather than by hovering; stays until dismissed. */
  readonly pinned: boolean
  /** Callback ref of the element that holds the workspace chip and, inside it, the floating panel. */
  readonly rootRef: (node: HTMLDivElement | null) => void
  readonly containsFocus: () => boolean
  readonly focusTrigger: () => void
  /** Pins the panel open. `after` runs once it is visible, e.g. to focus the search field. */
  readonly show: (after?: () => void) => void
  readonly hide: () => void
  readonly toggle: () => void
  readonly rootProps: {
    readonly onPointerEnter: (event: ReactPointerEvent) => void
    readonly onPointerLeave: () => void
    readonly onBlur: (event: FocusEvent) => void
  }
}

/** Menus and dialogs that were opened from inside the panel live outside of it. */
const elsewhere = (target: Element | null | undefined) => !!target?.closest?.(".pop, dialog[open]")

/**
 * The floating sidebar opens while the pointer rests on the workspace chip or on the panel, and stays
 * while focus is inside it or one of its menus is open. A click or the keyboard pins it open instead,
 * which is also how touch screens reach it.
 */
/** `trigger` selects the chip inside the root that gets focus back when the panel is dismissed. */
export function useSidebarPanel(trigger = ".sb-workspace"): SidebarPanel {
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const root = useRef<HTMLDivElement | null>(null)
  const inside = useRef(false)
  /** After a click closed the panel, hovering the chip must not immediately reopen it. */
  const suppressed = useRef(false)
  const opening = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const after = useRef<(() => void) | undefined>(undefined)
  const open = hovered || pinned

  const hide = useCallback(() => {
    clearTimeout(opening.current)
    suppressed.current = inside.current
    setHovered(false)
    setPinned(false)
  }, [])

  const show = useCallback((callback?: () => void) => {
    clearTimeout(opening.current)
    after.current = callback
    setPinned(true)
  }, [])

  const toggle = useCallback(() => {
    if (pinned) hide()
    else show()
  }, [pinned, hide, show])

  useEffect(() => {
    if (!open || !after.current) return
    const run = after.current
    after.current = undefined
    run()
  }, [open])

  // A hover-opened panel closes once nothing keeps it: pointer, focus or a menu opened from it.
  useEffect(() => {
    if (!hovered || pinned) return
    const timer = setInterval(() => {
      const focused = root.current?.contains(document.activeElement) && document.activeElement !== document.body
      if (!inside.current && !focused && !document.querySelector(".pop")) setHovered(false)
    }, CLOSE_CHECK)
    return () => clearInterval(timer)
  }, [hovered, pinned])

  // A pinned panel closes on a click anywhere else, like a menu.
  useEffect(() => {
    if (!pinned) return
    const away = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target && !root.current?.contains(target) && !elsewhere(target)) hide()
    }
    document.addEventListener("pointerdown", away, true)
    return () => document.removeEventListener("pointerdown", away, true)
  }, [pinned, hide])

  useEffect(() => () => clearTimeout(opening.current), [])

  return {
    open,
    pinned,
    rootRef: (node) => {
      root.current = node
    },
    containsFocus: () => !!root.current?.contains(document.activeElement),
    focusTrigger: () => root.current?.querySelector<HTMLButtonElement>(trigger)?.focus(),
    show,
    hide,
    toggle,
    rootProps: {
      onPointerEnter: (event) => {
        // Touch has no hover: a tap on the chip arrives as a click and pins the panel.
        if (event.pointerType === "touch") return
        inside.current = true
        if (suppressed.current || open) return
        clearTimeout(opening.current)
        opening.current = setTimeout(() => setHovered(true), OPEN_DELAY)
      },
      onPointerLeave: () => {
        inside.current = false
        suppressed.current = false
        clearTimeout(opening.current)
      },
      onBlur: (event) => {
        // Tabbing out of a pinned panel dismisses it; a menu taking focus does not.
        const next = event.relatedTarget instanceof Element ? event.relatedTarget : null
        if (pinned && next && !root.current?.contains(next) && !elsewhere(next)) hide()
      }
    }
  }
}
