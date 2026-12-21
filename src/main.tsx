import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './index.css'
import App from './App.tsx'
import { preloadExamples } from './app/examples'
import { whenIdle } from './app/idle'
import { leaveLocalhost } from './app/localhost'
import { commandMenuScript, loadForBoard, pickerListScript, settingsMenuScript, shortcutsScript } from './app/onDemand'
import { loadOverviewPage } from './app/overviewPage'
import { viewFromHash } from './app/view'
import { must } from './util/must.ts'
import { followTickets, hasFolderToOpen, takeTicket } from './workspace/access'

function start(): void {
  takeTicket()
  followTickets()
  // A folder waits to be opened, so what shows it loads while the server is asked for it.
  if (hasFolderToOpen()) loadForBoard()

  const render = () =>
    createRoot(must(document.getElementById('root'))).render(
      <StrictMode>
        <App />
      </StrictMode>,
    )

  // An address on the Overview opens on it, so the first paint waits for the page's script rather than show the map first.
  if (viewFromHash(window.location.hash) === 'overview') void loadOverviewPage().then(render)
  else render()

  // What opens a board, the map, the Overview page, the examples, and the command menu, the pickers, the shortcut sheet, and the
  // Settings menu load on their own scripts. They are fetched after the first paint, so they never compete with it. Then a board
  // and its Overview open at once, an example opens even if the local server has stopped, and the first Cmd+K, ?, picker, or
  // Settings press shows its content in one frame. A script that fails here is tried again, and reported, when it is first used.
  whenIdle(() => {
    loadForBoard()
    void loadOverviewPage()
    preloadExamples()
    void commandMenuScript.load()
    void pickerListScript.load()
    void shortcutsScript.load()
    void settingsMenuScript.load()
  })
}

// A page that moves on to 127.0.0.1 draws nothing and takes nothing from its address.
void leaveLocalhost().then((left) => {
  if (!left) start()
})
