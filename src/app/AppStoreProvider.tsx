import { useState, type ReactNode } from 'react'
import { initialState } from './state'
import { AppStoreContext, createAppStore } from './store'

/** Creates one store for each mounted app, so two apps never share state. */
export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [api] = useState(() => createAppStore(initialState))
  return <AppStoreContext.Provider value={api}>{children}</AppStoreContext.Provider>
}
