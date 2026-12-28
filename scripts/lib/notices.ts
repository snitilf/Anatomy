// The license notices of what Anatomy ships and someone else wrote. Every one of these licenses asks for its text.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

/** The license texts of the packages that publish none, one file for each, named after the package. */
export const OWN_TEXTS = fileURLToPath(new URL('../licenses/', import.meta.url))
const icons = fileURLToPath(new URL('../../node_modules/@phosphor-icons/core/', import.meta.url))

const manifest = (folder: string) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Record<'name' | 'version' | 'license', string>

/** The kept text for a package that publishes none. */
function ownText(name: string): string {
  const file = join(OWN_TEXTS, `${name.replace('/', '__')}.txt`)
  if (!existsSync(file)) throw new Error(`${name} ships no license text. Put the one of its repository in ${file}.`)
  return readFileSync(file, 'utf8').trim()
}

/** The name, version, license, and license text of the package installed in `folder`. */
export function noticeOf(folder: string) {
  const { name, version, license } = manifest(folder)
  const file = readdirSync(folder).find((entry) => /^(licen[cs]e|copying)/i.test(entry))
  return { name, version, license, text: file === undefined ? ownText(name) : readFileSync(join(folder, file), 'utf8').trim() }
}

/**
 * Completes the license file of the build. It gives a text to every package that Vite lists without one, and adds the icons:
 * their paths are copied into `src/icons` by `npm run icons`, so no module of the build comes from the package.
 */
export function licenseNotices(fileName: string): Plugin {
  return {
    name: 'anatomy-license-notices',
    apply: 'build',
    generateBundle: {
      // After Vite's license plugin, which writes the file.
      order: 'post',
      handler(_, bundle) {
        const notices = bundle[fileName]
        if (notices?.type !== 'asset') return this.error(`${fileName} is not in the build, so the notices have no place to go`)
        const listed = String(notices.source).replace(
          /^(## (\S+) - .*\n)\n*(?=## \S+ - |(?![\s\S]))/gm,
          (_section, heading: string, name: string) => `${heading}\n${ownText(name)}\n\n`,
        )
        const { name, version, license, text } = noticeOf(icons)
        notices.source = `${listed}\n## ${name} - ${version} (${license})\n\n${text}\n`
      },
    },
  }
}
