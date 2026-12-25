"use client"

/** Element that had focus when each open dialog took it, keyed by the dialog's own node. */
const openers = new WeakMap<EventTarget, HTMLElement | null>()

/** A menu item disappears with its menu, so remember the button that opened the menu instead. */
function lastingOpener(element: Element | null): HTMLElement | null {
  const menu = element?.closest('[role="menu"]')
  const trigger = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : null
  return (trigger ?? element) as HTMLElement | null
}

export function focusIsLost(): boolean {
  return !document.activeElement || document.activeElement === document.body
}

/** Use after an action that removes its own button, when there is no more specific place to go. */
export function focusMain() {
  document.getElementById("konten-utama")?.focus({ preventScroll: true })
}

/** Radix fires this just before it moves focus into the dialog. */
export function rememberOpener(event: Event) {
  if (event.currentTarget) openers.set(event.currentTarget, lastingOpener(document.activeElement))
}

/**
 * Radix only returns focus to a `Trigger`. Dialogs here open from state, so without this the focus
 * falls to `body`. When the opener is gone, for example after deleting its row, use the main content.
 */
export function returnFocus(event: Event) {
  if (event.defaultPrevented) return
  event.preventDefault()
  if (!focusIsLost()) return
  if (event.currentTarget) openers.get(event.currentTarget)?.focus()
  if (focusIsLost()) focusMain()
}
