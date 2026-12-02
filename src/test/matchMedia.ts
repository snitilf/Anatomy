/** A stand-in for `window.matchMedia` whose answers a test controls and whose listeners it can fire. */
export type MatchMediaStub = {
  matchMedia: typeof window.matchMedia
  /** Tells every change listener, as a resize would. */
  fire: () => void
  /** The change listeners that are on. */
  readonly listening: number
}

export function stubMatchMedia(matches: (query: string) => boolean): MatchMediaStub {
  const listeners = new Set<EventListenerOrEventListenerObject>()
  const matchMedia = (query: string): MediaQueryList => ({
    get matches() {
      return matches(query)
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => {
      if (listener) listeners.add(listener)
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => {
      if (listener) listeners.delete(listener)
    },
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })
  return {
    matchMedia,
    fire() {
      const event = new Event('change')
      listeners.forEach((l) => (typeof l === 'function' ? l(event) : l.handleEvent(event)))
    },
    get listening() {
      return listeners.size
    },
  }
}
