import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import raw from '../examples/anatomy.board.json?raw'
import { parseBoard } from '../board/validate'
import type { Layer } from '../layer/model'
import { noteStatus } from '../layer/status'
import { findStep } from '../layer/steps'
import { readLayer } from '../layer/upgrade'
import oldLayer from '../test/anatomy-example.layer.json?raw'
import { must } from '../util/must'
import { reduceBoard } from './boardState'
import { initialState } from './state'

/** The example that teaches Anatomy itself says what the app is now, and what a user made on it stays. */

const parsed = parseBoard(raw)
if (!parsed.ok) throw new Error('the example is not a valid board')
const { board } = parsed

const sources = Object.entries(import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.*', '!../test/**'], { query: '?raw', import: 'default', eager: true }))
  .map(([, text]) => text as string)
  .join('\n')

/** Whether the app has these words as a name: a text of its own in the code, or the start of one, such as `Send 3 to agent`. */
const inTheApp = (name: string) => new RegExp(`(?:['"\`>]|^\\s*)${name.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'm').test(sources)

/** Keys, and the count on a label, are no names. */
const isKey = (name: string) => name.length < 3 || name === 'Esc' || name.includes('+')

describe('the example about Anatomy', () => {
  it('names only buttons, pages and sections that the app has', () => {
    const names = [...new Set([...raw.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => must(m[1])))].filter((name) => !isKey(name))
    expect(names.length).toBeGreaterThan(8)
    expect(names.filter((name) => !inTheApp(name))).toEqual([])
  })

  it('names the page of the notes and Send as the app does, and every tool and page', () => {
    const label = (id: string) => board.components.find((c) => c.id === id)?.label
    expect([label('update-review'), label('send-to-agent')]).toEqual(['Notes page', 'Send'])
    expect(raw).not.toMatch(/Send to agent|the Review|Start here|Needs you/)
    const says = (id: string) => board.components.find((c) => c.id === id)?.explanation ?? ''
    for (const tool of ['Select', 'Hand', 'Pen', 'Arrow']) expect(says('canvas')).toContain(`**${tool}**`)
    for (const page of ['Goal', 'Scope', 'Walkthroughs', 'Open items', 'References']) expect(says('overview')).toContain(`**${page}**`)
    for (const section of ['New answers', 'Changes', 'To check', 'Not sent', 'Not finished', 'Waiting for agent', 'Done', 'Older'])
      expect(says('update-review')).toContain(`**${section}**`)
  })

  it('cites only files that are there', () => {
    const paths = board.components.flatMap((c) => c.source.references ?? []).flatMap((r) => (r.path === undefined ? [] : [r.path]))
    expect(paths.length).toBeGreaterThan(20)
    expect(paths.filter((path) => !existsSync(path))).toEqual([])
  })

  // The layer was made on revision 4: a note on the board, on every part and connection and on every step, moved cards, a line of the
  // pen, and an arrow between a part and a group. When this fails, an ID, or a step with its words and what it lights, went away.
  it('keeps every note, mark and moved card that a user has on it', () => {
    const read = readLayer(JSON.parse(oldLayer), board)
    if (!read.ok) throw new Error('the layer does not read')
    const { layer } = read
    expect(layer.notes).toHaveLength(1 + 12 + 17 + 18)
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
