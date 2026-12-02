import type { Plugin } from 'vite'

/** The one font file that every screen uses: the Latin subset of Inter, whose hashed name starts like this. */
const LATIN = /(^|\/)inter-latin-wght-normal-[^/]+\.woff2$/

/**
 * Preloads the Latin file of Inter, so the browser asks for it with the style sheet and not after it has parsed the sheet.
 * Only the build gets it: the file is hashed, and the dev server serves the font from `node_modules`.
 * The other subsets stay as they are. A page that needs one of them loads it when it draws a character from its range.
 */
export function fontPreload(): Plugin {
  let base = './'
  return {
    name: 'anatomy-font-preload',
    apply: 'build',
    configResolved(config) {
      base = config.base
    },
    transformIndexHtml: {
      order: 'post',
      handler: (_html, context) => {
        const files = Object.keys(context.bundle ?? {}).filter((name) => LATIN.test(name))
        if (files.length !== 1) throw new Error(`Expected one Latin Inter file in the build, found ${files.length}.`)
        // A font preload needs `crossorigin` even on the same origin, because a font is always fetched in CORS mode.
        return [{ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `${base}${files[0]}` }, injectTo: 'head' }]
      },
    },
  }
}
