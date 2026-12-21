import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

const icons = new URL('../../node_modules/@phosphor-icons/core/', import.meta.url)

/**
 * Adds the notice of the icons to the license file of the build. Their paths are copied into `src/icons` by `npm run icons`,
 * so no module of the build comes from the package, and Vite's own list leaves it out.
 */
export function iconLicense(fileName: string): Plugin {
  return {
    name: 'anatomy-icon-license',
    apply: 'build',
    generateBundle: {
      // After Vite's license plugin, which writes the file.
      order: 'post',
      handler(_, bundle) {
        const notices = bundle[fileName]
        if (notices?.type !== 'asset') return this.error(`${fileName} is not in the build, so the icons have no place for their notice`)
        const { name, version, license } = JSON.parse(readFileSync(new URL('package.json', icons), 'utf8')) as Record<string, string>
        notices.source = `${String(notices.source)}\n## ${name} - ${version} (${license})\n\n${readFileSync(new URL('LICENSE', icons), 'utf8').trim()}\n`
      },
    },
  }
}
