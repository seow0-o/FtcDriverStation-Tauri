// Tiny global store: protocol modules mutate plain objects and call notify();
// React components subscribe with useStore() and re-render on the next change.
import { useSyncExternalStore } from "react"

const listeners = new Set<() => void>()
let version = 0
let queued = false

export function notify() {
  if (queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    version++
    for (const listener of listeners) listener()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-render the calling component whenever shared state changes. */
export function useStore() {
  return useSyncExternalStore(subscribe, () => version)
}

/**
 * Mutate shared state from the UI and re-render synchronously, so controlled
 * inputs see their new value within the same event (no caret jumps).
 */
export function update(mutate: () => void) {
  mutate()
  version++
  for (const listener of listeners) listener()
}
