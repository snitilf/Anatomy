import { defineConfig } from '@playwright/test'

const PORT = 4174

// One Chromium-family project, run against a production build served on loopback.
// The build uses the "e2e" mode, which only adds a stand-in repository folder that a test turns on (see src/workspace/testFolder.ts).
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  retries: 0,
  // Four workers on the hosted runner, which has four cores. One locally, so a run opens one browser and leaves memory for the rest of the
  // machine; `--workers=N` runs more.
  workers: process.env.CI ? 4 : 1,
  reporter: 'list',
  projects: [{ name: 'chrome', use: { channel: 'chrome' } }],
  webServer: {
    // The preload ends the server when the run is gone. Playwright stops it itself only when the run ends or gets Ctrl+C.
    command: `npx vite build --mode e2e && node --import ./scripts/test/exitWithParent.ts node_modules/vite/bin/vite.js preview --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Every test is traced and a passed one is thrown away, so the trace holds only what a failure needs. The pictures of the screencast cost
    // about a tenth of the run; the page copies at each step stay, and they show what happened.
    trace: { mode: 'retain-on-failure', screenshots: false },
  },
})
