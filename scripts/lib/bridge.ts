import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { createBridge } from '../release/bridge.mjs'
import { home } from '../release/home.mjs'
import { ticketStore } from '../release/tickets.mjs'

/**
 * Gives the dev server and the preview server the folder bridge of the release server (`scripts/release/bridge.mjs`).
 * Each server gets its own bridge and its own token. The build does not: `dist/index.html` keeps `connect-src 'none'`.
 * Only the HTML that a server with a bridge sends carries the token and `connect-src 'self'`.
 * It takes launch tickets only with `ANATOMY_HOME`, which a test sets, so it never reads the app data folder of the user.
 */
export function anatomyBridge(): Plugin {
  const bridge = createBridge(process.env.ANATOMY_HOME ? { tickets: ticketStore(home()) } : {})
  return {
    name: 'anatomy-bridge',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('x-frame-options', 'DENY')
        bridge.handle(req, res).then((answered) => (answered ? undefined : next()), next)
      })
    },
    transformIndexHtml: (html) => bridge.page(html),
    // The preview server serves the build. Its own file server would send `dist/index.html` as it is, so the page is answered here.
    // The middleware is added inside the hook, not in a function it returns, so that it runs before the file server of Vite.
    configurePreviewServer(server) {
      const answerPreview = async (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
        try {
          if (await bridge.handle(req, res)) return
          const path = (req.url ?? '').split(/[?#]/, 1)[0]
          if ((path !== '/' && path !== '/index.html') || (req.method !== 'GET' && req.method !== 'HEAD')) {
            next()
            return
          }
          const { root, build } = server.config
          const html = await readFile(resolve(root, build.outDir, 'index.html'), 'utf8')
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' })
          res.end(req.method === 'HEAD' ? undefined : bridge.page(html))
        } catch (error) {
          next(error)
        }
      }
      server.middlewares.use((req, res, next) => {
        res.setHeader('x-frame-options', 'DENY')
        void answerPreview(req, res, next)
      })
    },
  }
}
