import { defineConfig } from '@playwright/test'

const PORT = 4174

// One Chromium-family project, run against a production build served on loopback.
// The build uses the "e2e" mode, which only adds a stand-in repository folder that a test turns on (see src/workspace/testFolder.ts).
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  retries: 0,
  // Two workers on the hosted runner; every core locally.
  ...(process.env.CI ? { workers: 2 } : {}),
  reporter: 'list',
  projects: [{ name: 'chrome', use: { channel: 'chrome' } }],
  webServer: {
    command: `npx vite build --mode e2e && npx vite preview --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
})
