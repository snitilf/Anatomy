import { defineConfig } from '@playwright/test'

const PORT = 4175

// The journey and the folder bridge tests in WebKit and Firefox. CI runs them in the e2e-browsers job, and `npm run test:browsers` runs them by hand.
// The build uses the "e2e" mode, as in playwright.config.ts. Both browsers come from `npx playwright install webkit firefox`.
export default defineConfig({
  testDir: 'e2e',
  testMatch: ['journey.spec.ts', 'bridge.spec.ts'],
  fullyParallel: false,
  reporter: 'list',
  projects: [
    { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
  webServer: {
    command: `npm run build -- --mode e2e && npx vite preview --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
})
