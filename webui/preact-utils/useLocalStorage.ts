import { signal, effect, type Signal } from '@preact/signals'

const cache = new Map<string | null, Signal<unknown>>()

// read with fallback
const readStored = <T>(key: string, initial: T): T => {
  try { const raw = localStorage.getItem(key); return raw === null ? initial : JSON.parse(raw) }
  catch { return initial }
}

// Persistent state, JSON-encoded in localStorage. A null key disables
// persistence (a shared ephemeral signal); a null value removes the key.
export const useLocalStorage = <T>(key: string | null, initial: T): Signal<T> => {
  const cached = cache.get(key) as Signal<T> | undefined
  if (cached) return cached

  const sig = signal<T>(key ? readStored(key, initial) : initial)
  effect(() => {
    if (!key) return
    try { sig.value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(sig.value)) }
    catch {}
  })
  cache.set(key, sig)
  return sig
}
