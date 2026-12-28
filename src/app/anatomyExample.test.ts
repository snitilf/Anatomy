import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import oldText from '../../e2e/fixtures/anatomy.board.json?raw'
import raw from '../examples/how-anatomy-works.board.json?raw'
import { parseBoard } from '../board/validate'
import type { Layer } from '../layer/model'
import { noteStatus } from '../layer/status'
import { findStep } from '../layer/steps'
import { readLayer } from '../layer/upgrade'
import oldLayer from '../test/anatomy-example.layer.json?raw'
import newLayer from '../test/how-anatomy-works.layer.json?raw'
import { must } from '../util/must'
import { reduceBoard } from './boardState'
import { initialState } from './state'

/** The example that teaches Anatomy itself says what the app is now, and what a user made on it stays. */

const read = (text: string) => {
  const parsed = parseBoard(text)
  if (!parsed.ok) throw new Error('the example is not a valid board')
  return parsed.board
}
const board = read(raw)

const sources = Object.entries(import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.*', '!../test/**'], { query: '?raw', import: 'default', eager: true }))
  .map(([, text]) => text as string)
  .join('\n')

/** Whether the app has these words as a name: a text of its own in the code, or the start of one, such as `Send 3 to agent`. */
const inTheApp = (name: string) => new RegExp(`(?:['"\`>]|^\\s*)${name.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'm').test(sources)

describe('the example about Anatomy', () => {
  it('names only buttons that the app has', () => {
    const names = [...new Set([...raw.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => must(m[1])))]
    expect(names.sort()).toEqual(['Copy prompt', 'Send'])
    expect(names.filter((name) => !inTheApp(name))).toEqual([])
  })

  it('cites only files that are there', () => {
    const paths = board.components.flatMap((c) => c.source.references ?? []).flatMap((r) => (r.path === undefined ? [] : [r.path]))
    expect(paths.length).toBe(board.components.length)
    expect(paths.filter((path) => !existsSync(path))).toEqual([])
  })

  // Each layer was made on the board as it shipped: a note on the board, on every part and connection and on every step, moved
  // cards, a line of the pen, and an arrow between a part and a group. When this fails, an ID, or a step with its words and what
  // it lights, went away. The example before this one had an ID of its own, so its notes stay on it.
  it.each([
    ['this one', raw, newLayer, 1 + 6 + 6 + 8],
    ['the one before', oldText, oldLayer, 1 + 12 + 17 + 18],
  ])('leaves every note, mark and moved card that a user has on %s', (_, text, made, count) => {
    const board = read(text)
    const stored = readLayer(JSON.parse(made), board)
    if (!stored.ok) throw new Error('the layer does not read')
    const { layer } = stored
    expect(layer.notes).toHaveLength(count)
    const next = reduceBoard(initialState, { type: 'boardOpened', board, layer, warnings: [], now: new Date() }).layer!
    expect(next.notes).toEqual(layer.notes)
    // An arrow ends at the edge of what it sticks to, wherever that is, so it is compared by what its ends are on.
    const said = ({ marks }: Pick<Layer, 'marks'>) => marks.map((m) => (m.kind === 'arrow' ? { ...m, from: m.from.on, to: m.to.on } : m))
    expect(said(next)).toEqual(said(layer))
    expect(said(layer)).toHaveLength(2)
    expect(next.positions).toEqual(layer.positions)
    expect(next.sizes).toEqual(layer.sizes)
    expect(next.archive).toEqual([])
    expect(next.notes.filter((n) => noteStatus(board, n) === 'needs-relinking').map((n) => n.text)).toEqual([])
    for (const { target } of next.notes) if (target.type === 'step') expect(findStep(board, target), `${target.id} ${target.step}`).toBe(target.step)
  })
})
