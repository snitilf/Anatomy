import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'
import { anatomyBridge } from './scripts/lib/bridge.ts'
import { anatomyCli } from './scripts/lib/cliBundle.ts'
import { contentSecurityPolicy } from './scripts/lib/csp.ts'
import { iconLicense } from './scripts/lib/iconLicense.ts'
import { hoverGate } from './scripts/lib/hoverGate.ts'
import { ringGate } from './scripts/lib/ringGate.ts'

/** The notices of everything the build ships that someone else wrote. */
const NOTICES = 'THIRD-PARTY-NOTICES.md'

// `.test.ts` files that read or write a DOM global, or import a module that does. Everything else under `.test.ts` runs in plain Node.
// A new `.test.ts` file that needs a DOM fails in Node with a ReferenceError. Add its path here then.
const domTests: string[] = [
  'scripts/test/violations.test.ts',
  'src/app/drawerFocus.test.ts',
  'src/app/idle.test.ts',
  'src/app/localhost.test.ts',
  'src/app/ui.test.ts',
  'src/canvas/bundleFrame.test.ts',
  'src/canvas/camera.test.ts',
  'src/canvas/pointing.test.ts',
  'src/canvas/textMeasure.test.ts',
  'src/canvas/useRouteBox.test.ts',
  'src/commands/keys.test.ts',
  'src/commands/list.test.ts',
  'src/layout/density.test.ts',
  'src/workspace/access.test.ts',
  'src/workspace/bridge.test.ts',
  'src/workspace/folder.test.ts',
  'src/workspace/watch.test.ts',
]

// Anatomy is a local tool. The dev and preview servers listen on loopback only.
export default defineConfig({
  // Every file the built page asks for is relative to the page, so one build runs from the root of a server, from a folder, and from a
  // subpath such as the hosted copy at /Anatomy/. The release zip, the hosted copy, and `e2e/pages.spec.ts` all use this build.
  // The dev server ignores this value and serves from the root.
  base: './',
  // anatomyCli bundles the `anatomy` tool that the app writes into a project as `.anatomy/anatomy.mjs`.
  plugins: [react(), anatomyCli(), contentSecurityPolicy(), anatomyBridge(), iconLicense(NOTICES)],
  // No rule on `:hover` draws unless the pointer moved, and none on `:focus-visible` unless the user moved the focus with a key.
  css: { postcss: { plugins: [hoverGate, ringGate] } },
  // `cors: false` turns off the CORS middleware of Vite. By default it answers a preflight and sends `Access-Control-Allow-Origin` to any
  // localhost origin, and the bridge must never send an `Access-Control-*` header (see scripts/release/bridge.mjs).
  server: { host: '127.0.0.1', strictPort: true, cors: false },
  preview: { host: '127.0.0.1', strictPort: true, cors: false },
  // The first script holds React, Base UI, and the start screen with the shell around it.
  // The board code (the board and layer rules, Zod, the sidebar, and the board half of the top bar), the layout and routing code,
  // the toast library, the map view with React Flow, the Overview page, the example boards, the how-to dialog, the text of
  // the files written into `.anatomy/`, and the command line tool load on their own scripts.
  // `scripts/firstLoad.test.ts` holds the same line in bytes.
  // The license of every bundled package, the font included, ships beside the build, because each one asks for its notice.
  build: { chunkSizeWarningLimit: 448, license: { fileName: NOTICES } },
  test: {
    exclude: [...configDefaults.exclude, 'e2e/**'],
    // Tests that solve a sixty part board or drive the whole app are CPU bound. A busy machine must not fail them on the default 5 seconds.
    testTimeout: 30_000,
    // What a fake clock stands in for. `setImmediate` stays real: the test database (fake-indexeddb) does its work with it. A task of the
    // database that waits on a fake clock is lost when the real one comes back, and closing that database then asks for ever.
    fakeTimers: {
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'performance',
        'Date',
      ],
    },
    // Creating a jsdom window costs about a second per file, so only the files that need a DOM get one. Every `.test.tsx` file is a `dom`
    // file. A `.test.ts` file is a `node` file unless its path is in `domTests` below.
    projects: [
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          setupFiles: ['./src/test/setup.ts'],
          include: ['**/*.test.tsx', ...domTests],
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['**/*.test.ts'],
          exclude: [...configDefaults.exclude, 'e2e/**', ...domTests],
        },
      },
    ],
  },
})
