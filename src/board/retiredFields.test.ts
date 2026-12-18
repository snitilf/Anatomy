import { describe, expect, it } from 'vitest'
import { baseBoard, memoryIo } from '../cli/corpus'
import { runAnatomy } from '../cli/anatomy'
import { noteStatus } from '../layer/status'
import { parseOpenedFile } from '../layer/files'
import { emptyLayer } from '../layer/model'
import type { LooseJson } from '../util/json.ts'
import { inSchemaOrder } from './shape'
import { parseBoard } from './validate'

// A part of an older board may hold `lesson`, a field this version does not have. Such a board still opens with a warning,
// `fmt --fix` takes the field out, and every other unknown field is still a problem.

const BOARD = '.anatomy/board.json'

/** A valid board whose first part has the old field, changed by `change`. */
function oldBoard(change: (board: LooseJson) => void = () => {}): LooseJson {
  const board = baseBoard()
  board.components[0].lesson = 'approval-gate'
  change(board)
  return board
}

const text = (board: unknown) => `${JSON.stringify(inSchemaOrder(board), null, 2)}\n`

function setup(board: LooseJson = oldBoard()) {
  const map = new Map<string, string>([[BOARD, text(board)]])
  const io = memoryIo(map)
  return { run: (...args: string[]) => runAnatomy(args, io), written: io.written, text: () => map.get(BOARD)! }
}

const warning = {
  path: 'components[0].lesson',
  code: 'retired-field',
  message: 'Component "cart" has a "lesson" field, which is no longer used.',
  hint: 'Run fmt --fix to remove it.',
}

describe('a board with the old lesson field', () => {
  it('opens with a warning, and the field is not part of the board', () => {
    const result = parseBoard(text(oldBoard()))
    if (!result.ok) throw new Error(JSON.stringify(result.errors))
    expect(result.warnings).toEqual([warning])
    expect(result.board.components[0]).not.toHaveProperty('lesson')
  })

  it('opens whatever the field holds, since nothing reads it', () => {
    for (const value of ['flux-capacitor', 'Not An ID', 7, null, { a: 1 }]) {
      const result = parseBoard(text(oldBoard((b) => (b.components[0].lesson = value))))
      expect(result.ok && result.warnings).toEqual([warning])
    }
  })

  it('still refuses every other unknown field, also next to the old one', () => {
    const places: ((b: LooseJson) => void)[] = [
      (b) => (b.components[0].lessons = 'x'),
      (b) => (b.components[0].colour = 'red'),
      (b) => (b.relationships[0].lesson = 'approval-gate'),
      (b) => (b.groups[0].lesson = 'approval-gate'),
      (b) => (b.lesson = 'approval-gate'),
    ]
    for (const change of places) {
      const result = parseBoard(text(oldBoard(change)))
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors.map((e) => e.code)).toEqual(['unknown-key'])
    }
  })

  it('passes validate with the warning, and fails validate --strict', () => {
    const s = setup()
    const result = s.run('validate')
    expect(result.code).toBe(0)
    expect(result.stdout).toBe(
      '.anatomy/board.json: valid, revision 3, 1 warning\ncomponents[0].lesson: Component "cart" has a "lesson" field, which is no longer used. Run fmt --fix to remove it.\n',
    )
    expect(s.run('validate', '--strict').code).toBe(1)
  })

  it('keeps the field on fmt, which changes no meaning', () => {
    const s = setup()
    expect(s.run('fmt').code).toBe(0)
    expect(s.text()).toContain('"lesson": "approval-gate"')
  })

  it('loses the field, and nothing else, on fmt --fix', () => {
    const s = setup()
    const result = s.run('fmt', '--fix')
    expect(result).toEqual({ code: 0, stdout: '.anatomy/board.json: removed 1 old field, valid, revision 3\ncomponents[0].lesson: removed\n', stderr: '' })
    expect(s.text()).toBe(text(baseBoard()))
    expect(s.run('fmt', '--fix').stdout).toBe('.anatomy/board.json: nothing to fix, valid, revision 3\n')
  })

  it('writes nothing on fmt --fix --dry-run', () => {
    const s = setup()
    expect(s.run('fmt', '--fix', '--dry-run').stdout).toBe(
      '.anatomy/board.json: dry run, nothing written, would remove 1 old field, valid, revision 3\ncomponents[0].lesson: removed\n',
    )
    expect(s.written).toEqual([])
  })

  it('reports the IDs it adds and the fields it removes in JSON', () => {
    const s = setup(oldBoard((b) => b.components.push({ label: 'Fraud check', summary: 'Checks the order for fraud.', source: { kind: 'agent-explanation' } })))
    const report = JSON.parse(s.run('fmt', '--fix', '--json').stdout) as LooseJson
    expect(report.fixes).toEqual([{ path: 'components[6].id', id: 'fraud-check' }])
    expect(report.removed).toEqual(['components[0].lesson'])
    expect(s.text()).not.toContain('lesson')
  })

  it('loses the field on fmt --fix even when other errors remain', () => {
    const s = setup(oldBoard((b) => (b.relationships[0].to = 'nothing')))
    const result = s.run('fmt', '--fix')
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('removed 1 old field, invalid, 1 error\ncomponents[0].lesson: removed\n')
    expect(s.text()).not.toContain('lesson')
  })

  // The fingerprint is the one the app with lessons stored for this part. A note must not turn outdated or lose its part.
  it('keeps the notes on the part current, and the revision the reader last saw', () => {
    const board = {
      format: 'anatomy-board',
      schemaVersion: 1,
      id: 'shop',
      revision: 2,
      title: 'Shop',
      goal: 'Understand the shop.',
      scope: { includes: [], excludes: [] },
      components: [{ id: 'gate', label: 'Gate', summary: 'Asks before a send.', source: { kind: 'agent-explanation' }, lesson: 'approval-gate' }],
    }
    const note = {
      id: 'note-abcdef',
      kind: 'note',
      text: 'Ask Sam about this.',
      target: { type: 'component', id: 'gate' },
      targetFingerprint: '105780a407d457',
      createdAt: '2026-03-04T05:06:07.000Z',
      updatedAt: '2026-03-04T05:06:07.000Z',
    }
    const file = {
      format: 'anatomy-export',
      schemaVersion: 2,
      exportedAt: '2026-03-04T05:06:07.000Z',
      board,
      layer: { ...emptyLayer('shop'), notes: [note], reviewed: { ...board, revision: 1 } },
    }
    const opened = parseOpenedFile(JSON.stringify(file))
    if (!opened.ok || opened.kind !== 'export') throw new Error(JSON.stringify(opened))
    expect(opened.layer.notes).toEqual([note])
    expect(noteStatus(opened.board, opened.layer.notes[0]!)).toBe('current')
    expect(opened.layer.reviewed?.revision).toBe(1)
    expect(opened.warnings.map((w) => w.code)).toEqual(['retired-field'])
  })
})
