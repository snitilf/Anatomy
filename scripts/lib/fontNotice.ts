import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

const LICENSE = new URL('../../src/styles/fonts/OFL.txt', import.meta.url)

/**
 * Adds the license of the font to the notices that Vite writes (`build.license`). Vite lists npm packages only, and Paper Mono is a
 * file that comes with the app, so its name, its version and the text of its license (the SIL Open Font License, which asks for
 * its notice to travel with the font) are appended here.
 */
export function fontNotice(fileName: string): Plugin {
  return {
    name: 'anatomy-font-notice',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const notices = bundle[fileName]
        if (notices?.type !== 'asset') throw new Error(`The build has no ${fileName} to add the license of the font to.`)
        const text = String(notices.source).trimEnd()
        notices.source = `${text}\n\n## Paper Mono - 1.000 (OFL-1.1)\n\n${readFileSync(LICENSE, 'utf8').trim()}\n`
      },
    },
  }
}
