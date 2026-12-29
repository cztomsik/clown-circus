import { signal, type Signal } from '@preact/signals'

const cache = new Map<string, Signal<boolean>>()

const mediaQuery = (query: string): Signal<boolean> => {
  const cached = cache.get(query)
  if (cached) return cached

  const mql = window.matchMedia(query)
  const sig = signal(mql.matches)
  mql.addEventListener('change', () => { sig.value = mql.matches })

  cache.set(query, sig)
  return sig
}

export const useMediaQuery = (query: string): boolean => mediaQuery(query).value
