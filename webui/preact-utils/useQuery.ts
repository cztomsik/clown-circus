import { signal } from '@preact/signals'
import { useEffect } from 'preact/hooks'

type State<T> = { data: T | undefined; fetching: boolean; error: unknown }

// NOTE: stable fetcher -> stable cache key -> shared useQuery() instance
const fids = new WeakMap<any, number>()
let nextFid = 0
const fid = (fn: any) => fids.get(fn) ?? (fids.set(fn, ++nextFid), nextFid)

// NOTE: useQuery() auto-cleans this during unmount
const cache = new Map<string, Query<any>>()
const cacheKey = (fn: any, args: any) => `${fn.name}:${fid(fn)}:${JSON.stringify(args)}`

export const useQuery = <F extends (...args: any[]) => any>(
  fetcher: F,
  args: Parameters<F> | null | undefined | false | 0 | "",
): Query<Awaited<ReturnType<F>>> => {
  const key = cacheKey(fetcher, args)
  let query: Query<Awaited<ReturnType<F>>> = args ? cache.get(key) : IDLE

  if (!query) {
    query = new Query(fetcher, args)
    cache.set(key, query)
  }

  useEffect(() => {
    query.rc++
    if (!query.fetching) query.refetch()

    // NOTE: this whole thing holds together because queueMicrotask() is not run in the same RAF that Preact is using
    return () => { if (!--query.rc) queueMicrotask(() => { if (!query.rc && cache.get(key) === query) cache.delete(key) }) }
  }, [query])

  return query
}

export const invalidate = (target: any, args?: readonly unknown[]) => {
  const wanted = new Set([...collectFns(target)].filter((fn) => fids.has(fn)).map(fid))
  if (!wanted.size) return
  for (const q of cache.values())
    if (q.rc && wanted.has(fid(q.fetcher)) && argsMatch(q.args, args)) void q.refetch()
}

const collectFns = (target: any, out = new Set<any>()): Set<any> => {
  if (typeof target === 'function') out.add(target)
  else if (Array.isArray(target) || (target && typeof target === 'object'))
    for (const v of Object.values(target)) collectFns(v, out)
  return out
}

const argsMatch = (queryArgs: any, prefix: readonly unknown[] | undefined) =>
  !prefix || (Array.isArray(queryArgs) && prefix.every((a, i) => a === queryArgs[i]))

export class Query<T> {
  rc = 0 // liveness tracking (TODO: consider `new Signal(x, { unwatched: ... })
  epoch = 0 // simple barrier to ignore all but the most recent refetch() response
  sig = signal<State<T>>({ data: undefined, fetching: false, error: undefined })

  constructor(public fetcher: any, public args: any) {}

  get data(): T | undefined {
    return this.sig.value.data
  }

  get loading() {
    return this.sig.value.fetching && this.sig.value.data === undefined
  }

  get fetching() {
    return this.sig.value.fetching
  }

  get error(): unknown {
    return this.sig.value.error
  }

  refetch = async () => {
    if (!this.fetcher) return // IDLE

    const rid = ++this.epoch
    this.sig.value = { ...this.sig.value, fetching: true }

    try {
      const data = await this.fetcher(...this.args)
      if (rid === this.epoch) this.sig.value = { ...this.sig.value, fetching: false, data, error: undefined }
    } catch (e) {
      if (rid === this.epoch) this.sig.value = { ...this.sig.value, fetching: false, error: e }
    }
  }
}

const IDLE = new Query<any>(null, null)
