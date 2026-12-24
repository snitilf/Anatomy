import { describe, expect, it } from 'vitest'
import { trackedFiles, trackedText } from './lib/tracked.ts'

/*
 * A fixture, a golden file or a saved picture that nothing reads is taken out, not kept. A file is read when a test, a script or a
 * document holds its name, or holds its folder and its name without the extension, as `golden/${name}.json` and `['name']` do.
 */
const SAVED = /(?:^|\/)(?:fixtures|golden|images)\/|\.(?:golden|baseline)\./

/** The saved files that no other file names. A saved file that names another one does not read it. */
function unread(paths: readonly string[], texts: readonly { path: string; text: string }[]): string[] {
  const readers = texts.filter(({ path }) => !SAVED.test(path))
  const word = (text: string) => new RegExp(`(?<![\\w-])${text.replace(/[.\\]/g, '\\$&')}(?![\\w-])`)
  return paths
    .filter((path) => SAVED.test(path))
    .filter((path) => {
      const [name = '', folder = ''] = path.split('/').reverse()
      const whole = word(name)
      const stem = new RegExp(`(['"\`])${name.replace(/\..*$/, '')}\\1`)
      return !readers.some(({ text }) => whole.test(text) || (text.includes(`${folder}/`) && stem.test(text)))
    })
}

describe('a saved file', () => {
  it('is read by a test, a script or a document', () => {
    const root = process.cwd()
    expect(unread(trackedFiles(root), trackedText(root)), 'Unused saved files: nothing names them. Delete them.').toEqual([])
  })

  it('is found when no file names it', () => {
    const paths = ['a/fixtures/one.json', 'a/fixtures/two.json', 'a/golden/three.json', 'a/golden/four.json', 'b.golden.txt', 'a/kept.json']
    const texts = [
      { path: 'a.test.ts', text: "read('one.json', 'stale-two.json'); const golden = `golden/${name}.json`; const names = ['three']" },
      { path: 'a/golden/three.json', text: 'four.json two.json' },
    ]
    expect(unread(paths, texts)).toEqual(['a/fixtures/two.json', 'a/golden/four.json', 'b.golden.txt'])
  })
})
