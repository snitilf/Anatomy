// Must come first: it turns off the code generation of Zod before any schema loads. The Content Security Policy blocks `new Function`.
import './cli/jitless'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './index.css'
import { initTheme } from './theme/theme'
import App from './App.tsx'
import { preloadExamples } from './app/examples'
import { whenIdle } from './app/idle'
import { loadOverviewPage } from './app/overviewPage'
import { viewFromHash } from './app/view'
import { must } from './util/must.ts'
import { takeTicket, ticketWaits } from './workspace/access'

takeTicket()
// The browser loads nothing when only the part after `#` changes, as when the user pastes the address of the command into this tab.
window.addEventListener('hashchange', () => {
  if (ticketWaits(window.location.hash)) window.location.reload()
})

initTheme()

const render = () =>
  createRoot(must(document.getElementById('root'))).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )

// An address on the Overview opens on it, so the first paint waits for the page's script rather than show the map first.
if (viewFromHash(window.location.hash) === 'overview') void loadOverviewPage().then(render)
else render()

// The map, the Overview page, and the examples load on their own scripts. They are fetched after the first paint, so they
// never compete with it. Then a board and its Overview open at once, and an example opens even if the local server has
// stopped.
whenIdle(() => {
  void import('./canvas/Canvas').catch(() => undefined)
  void loadOverviewPage()
  preloadExamples()
})
