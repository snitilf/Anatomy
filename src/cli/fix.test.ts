import { describe, expect, it } from 'vitest'
import { LIMITS } from '../board/schema'
import { inSchemaOrder } from '../board/shape'
import { slugify } from '../board/suggest'
import { parseBoard } from '../board/validate'
import { LESSON_IDS } from '../lessons/ids'
import { runAnatomy } from './anatomy'
import { baseBoard, memoryIo } from './corpus'
import { fixIds } from './fix'
import type { LooseJson } from '../util/json.ts'

// `fmt --fix`: the repairs that cannot change what a board means. It adds a missing part or connection ID made from its
// name, and turns an ID of the wrong form into a valid one along with every reference to it. Anything it cannot do
// for certain is reported and left alone, and it never writes a board that is worse than it was.

const BOARD = '.anatomy/board.json'
const pretty = (board: unknown) => `${JSON.stringify(inSchemaOrder(board), null, 2)}\n`
type Json = LooseJson

/** Every board in the repository: the bundled examples, the eval tasks, and the browser test fixtures. */
const allBoards = Object.entries(
  import.meta.glob(['../examples/*.board.json', '../../eval/tasks/*/board.json', '../../e2e/fixtures/*.board.json'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
).sort(([a], [b]) => a.localeCompare(b))
/** The valid ones. A fixture made to be broken has its own tests. */
const boards = allBoards.filter(([, text]) => parseBoard(text).ok)

/** A board file, changed by `change`, in memory. `text` replaces the whole file. */
function setup(change: (board: Json) => void = () => {}, text?: string) {
  const board = baseBoard()
  change(board)
  const map = new Map<string, string>([[BOARD, text ?? pretty(board)]])
  const io = memoryIo(map)
  return { map, io, run: (...args: string[]) => runAnatomy(args, io), board: () => JSON.parse(map.get(BOARD)!) as Json }
}

const source = { kind: 'agent-explanation' }
const part = (label: string, extra: Json = {}) => ({ label, summary: 'Checks the order for fraud.', source, ...extra })
const link = (from: string, to: string, extra: Json = {}) => ({
  from,
  to,
  kind: 'calls',
  label: 'check',
  explanation: 'The API asks for a check.',
  source,
  ...extra,
})

/**
 * The text of a valid board of `bytes` bytes on one line, changed by `change`. Written with two spaces, as fmt writes
 * it, it is more than 10,000 bytes longer.
 */
function oneLine(bytes: number, change: (board: Json) => void = () => {}) {
  const b = baseBoard()
  change(b)
  for (let i = b.components.length; i < LIMITS.components - 2; i++) b.components.push(part(`Part ${i}`, { id: `part-${i}` }))
  for (let i = b.relationships.length; i < LIMITS.relationships; i++) b.relationships.push({ id: `save-${i}`, ...link('api', 'database') })
  const all: Json[] = [...b.components, ...b.relationships]
  for (const x of all) x.explanation ??= 'S'
  let missing = bytes - JSON.stringify(b).length
  for (const x of all) {
    const add = Math.max(0, Math.min(missing, LIMITS.markdown - x.explanation.length))
    x.explanation += 'x'.repeat(add)
    missing -= add
  }
  const text = JSON.stringify(b)
  expect(text.length).toBe(bytes)
  return text
}

/** The base board with one part and one connection that have no ID. */
const missingIds = (b: Json) => {
  b.components.push(part('Fraud check'))
  b.relationships.push(link('api', 'fraud-check'))
}

describe('fmt --fix with nothing to fix', () => {
  it('says so in one line, exits 0, and writes nothing', () => {
    const s = setup()
    expect(s.run('fmt', '--fix')).toEqual({ code: 0, stdout: '.anatomy/board.json: nothing to fix, valid, revision 3\n', stderr: '' })
    expect(s.io.written).toEqual([])
  })

  it('formats a valid board the same way fmt does', () => {
    const s = setup(() => {}, JSON.stringify(baseBoard()))
    expect(s.run('fmt', '--fix')).toEqual({ code: 0, stdout: '.anatomy/board.json: formatted, valid, revision 3\n', stderr: '' })
    expect(s.map.get(BOARD)).toBe(pretty(baseBoard()))
  })

  it.each(boards)('changes nothing on %s but its format', (_name, text) => {
    const viaFmt = setup(() => {}, text)
    viaFmt.run('fmt')
    const s = setup(() => {}, text)
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout).toMatch(/^\.anatomy\/board\.json: (nothing to fix|formatted), valid, /)
    expect(s.map.get(BOARD)).toBe(viaFmt.map.get(BOARD))
    expect(s.run('fmt', '--fix').stdout).toMatch(/^\.anatomy\/board\.json: nothing to fix, valid, /)
  })
})

describe('fmt --fix adds a missing ID', () => {
  it('makes a part ID from its label and a connection ID from its ends', () => {
    const s = setup(missingIds)
    const result = s.run('fmt', '--fix')
    expect(result).toEqual({
      code: 0,
      stdout: '.anatomy/board.json: fixed 2 IDs, valid, revision 3\ncomponents[6].id: added "fraud-check"\nrelationships[5].id: added "api-to-fraud-check"\n',
      stderr: '',
    })
    const expected = baseBoard()
    expected.components.push({ id: 'fraud-check', ...part('Fraud check') })
    expected.relationships.push({ id: 'api-to-fraud-check', ...link('api', 'fraud-check') })
    expect(s.map.get(BOARD)).toBe(pretty(expected))
    expect(s.io.written).toEqual([BOARD])
  })

  it('changes nothing the second time', () => {
    const s = setup(missingIds)
    s.run('fmt', '--fix')
    const after = s.map.get(BOARD)
    expect(s.run('fmt', '--fix')).toEqual({ code: 0, stdout: '.anatomy/board.json: nothing to fix, valid, revision 3\n', stderr: '' })
    expect(s.map.get(BOARD)).toBe(after)
    expect(s.io.written).toEqual([BOARD])
  })

  it('treats an ID that is null or only spaces as missing', () => {
    const s = setup((b) => {
      b.components.push(part('Fraud check', { id: null }))
      b.relationships.push(link('api', 'fraud-check', { id: '   ' }))
    })
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(s.board().components[6].id).toBe('fraud-check')
    expect(s.board().relationships[5].id).toBe('api-to-fraud-check')
  })

  it('never takes an ID that any item of the board uses, the board itself included', () => {
    const s = setup((b) => {
      b.components.push(part('Payment'), part('Shop'), part('Q timeout'))
      b.relationships.push(link('api', 'payment', { label: 'retry' }))
    })
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(0)
    expect(
      s
        .board()
        .components.slice(6)
        .map((c: Json) => c.id),
    ).toEqual(['payment-2', 'shop-2', 'q-timeout-2'])
    expect(s.board().relationships[5].id).toBe('api-to-payment-2')
  })

  it('numbers parts with the same name in the order of the file when nothing names either', () => {
    const s = setup((b) => b.components.push(part('Worker'), part('Worker')))
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(
      s
        .board()
        .components.slice(6)
        .map((c: Json) => c.id),
    ).toEqual(['worker', 'worker-2'])
  })

  it('gives a part the ID of its own name before it numbers another one', () => {
    const s = setup((b) => b.components.push(part('Worker', { id: 'worker' }), part('Worker'), part('Worker 2')))
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(
      s
        .board()
        .components.slice(6)
        .map((c: Json) => c.id),
    ).toEqual(['worker', 'worker-3', 'worker-2'])
  })

  it('numbers a part to the ID a reference names when no other part could take it', () => {
    const s = setup((b) => {
      b.components.push(part('Worker', { id: 'worker' }), part('Worker'))
      b.relationships.push(link('api', 'worker-2', { id: 'api-to-worker-2' }))
    })
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(s.board().components[7].id).toBe('worker-2')
  })

  it('makes a connection ID from its label when its ends have no letters or digits', () => {
    for (const [from, to] of [
      ['', ''],
      [' ', ' '],
      ['支付', 'api'],
    ] as const) {
      const doc = baseBoard()
      doc.relationships.push(link(from, to))
      expect(fixIds(doc).fixes).toEqual([{ path: 'relationships[5].id', id: 'check' }])
    }
  })

  it('numbers connections between the same two parts', () => {
    const s = setup((b) => b.relationships.push(link('api', 'payment', { kind: 'reads-from' }), link('api', 'payment', { kind: 'depends-on' })))
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(
      s
        .board()
        .relationships.slice(5)
        .map((r: Json) => r.id),
    ).toEqual(['api-to-payment-2', 'api-to-payment-3'])
  })

  it('makes a valid ID from accents, capitals, and symbols, within 64 characters', () => {
    const s = setup((b) => b.components.push(part('Café & Ünïcode: checks'), part('Long name '.repeat(6))))
    expect(s.run('fmt', '--fix').code).toBe(0)
    const [accents, long] = s
      .board()
      .components.slice(6)
      .map((c: Json) => c.id as string)
    expect(accents).toBe('cafe-unicode-checks')
    expect(long!.length).toBeLessThanOrEqual(64)
    expect(long).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })

  it('gives a name such as __proto__ an ID like any other, as data', () => {
    const s = setup((b) => b.components.push(part('__proto__'), part('constructor')))
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(
      s
        .board()
        .components.slice(6)
        .map((c: Json) => c.id),
    ).toEqual(['proto', 'constructor'])
    expect(({} as Json).id).toBeUndefined()
  })

  it('gives every part and connection of a full board an ID, all different', () => {
    const s = setup((b) => {
      b.components = Array.from({ length: 60 }, (_, i) => part(`Part ${i}`))
      b.groups = []
      b.items = []
      b.scenarios = []
      b.relationships = Array.from({ length: 200 }, (_, i) => link(`part-${i % 60}`, `part-${(i + 1) % 60}`))
    })
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(0)
    const ids = [...s.board().components, ...s.board().relationships].map((x: Json) => x.id as string)
    expect(new Set(ids).size).toBe(260)
    expect(result.stdout.split('\n')[0]).toMatch(/^\.anatomy\/board\.json: fixed 260 IDs, valid, revision 3\b/)
  })
})

describe('fmt --fix leaves alone what it cannot fix for certain', () => {
  /** Runs fmt --fix, expects it to write nothing, and returns the output. */
  function refused(change: (b: Json) => void) {
    const s = setup(change)
    const before = s.map.get(BOARD)
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(1)
    expect(result.stdout).toMatch(/^\.anatomy\/board\.json: not changed, invalid, \d+ errors?\n/)
    expect(s.map.get(BOARD)).toBe(before)
    expect(s.io.written).toEqual([])
    return result.stdout
  }

  it('two parts with the same name and a reference that could mean either', () => {
    const out = refused((b) => {
      b.components.push(part('Worker'), part('Worker'))
      b.relationships.push(link('api', 'worker', { id: 'api-to-worker' }))
    })
    expect(out).toContain('components[6].id: ')
    expect(out).toContain('components[7].id: ')
    expect(out).toMatch(/A reference names "worker", and 2 items without a valid ID could get it\. Set their IDs by hand\./)
  })

  it('three parts with the same name, and says how many', () => {
    const out = refused((b) => {
      b.components.push(part('Worker'), part('Worker'), part('Worker'))
      b.relationships.push(link('api', 'worker', { id: 'api-to-worker' }))
    })
    for (const i of [6, 7, 8])
      expect(out).toMatch(new RegExp(`components\\[${i}\\]\\.id: .*A reference names "worker", and 3 items without a valid ID could get it`))
  })

  it('a part and a connection whose names would give the ID a reference names', () => {
    const out = refused((b) => {
      b.components.push(part('cart to payment'))
      b.relationships.push(link('cart', 'payment'))
      b.items.push({ id: 'q-cart', kind: 'question', text: 'Which one?', about: 'cart-to-payment' })
    })
    expect(out).toMatch(/components\[6\]\.id: .*A reference names "cart-to-payment", and 2 items/)
    expect(out).toMatch(/relationships\[5\]\.id: .*A reference names "cart-to-payment", and 2 items/)
  })

  it.each([
    ['"Fraud"', 'Fraud', 'fraud'],
    ['"Fraud Check"', 'Fraud Check', 'fraud-check'],
  ])('an ID of the wrong form, %s, and a part without one that would both give the ID a reference names', (_name, wrong, id) => {
    const out = refused((b) => {
      b.components.push(part(`${wrong} A`, { id: wrong }), part(wrong))
      b.relationships.push(link('api', id, { id: `api-to-${id}` }))
    })
    expect(out).toMatch(new RegExp(`components\\[6\\]\\.id: .*A reference names "${id}", and 2 items`))
    expect(out).toMatch(new RegExp(`components\\[7\\]\\.id: .*A reference names "${id}", and 2 items`))
  })

  it.each([
    ['a part named for the number', (b: Json) => b.components.push(part('Worker', { id: 'worker' }), part('Worker'), part('Worker 2'))],
    ['two parts with the same name, one numbered', (b: Json) => b.components.push(part('Worker', { id: 'worker' }), part('Worker'), part('Worker'))],
    ['two parts with the same name and no ID taken', (b: Json) => b.components.push(part('Worker', { id: 'unused' }), part('Worker'), part('Worker'))],
  ])('a reference to a numbered ID that %s could take', (_name, change) => {
    const out = refused((b) => {
      change(b)
      b.relationships.push(link('api', 'worker-2', { id: 'api-to-worker-2' }))
    })
    expect(out).toMatch(/components\[7\]\.id: .*A reference names "worker-2", and 2 items/)
    expect(out).toMatch(/components\[8\]\.id: .*A reference names "worker-2", and 2 items/)
  })

  it('a part with no label', () => {
    expect(refused((b) => b.components.push({ summary: 'No name.', source }))).toMatch(/components\[6\]\.id: .*no label to make an ID from/)
  })

  it('a label with no letter or digit an ID can keep', () => {
    expect(refused((b) => b.components.push(part('支付')))).toMatch(/components\[6\]\.id: .*"支付" has no letters or digits/)
  })

  it('a label that tries to move the cursor, which is printed escaped', () => {
    const out = refused((b) => b.components.push(part('\u001b\u202e!')))
    expect(out.includes('\u001b') || out.includes('\u202e')).toBe(false)
    expect(out).toContain('\\x1b\\u202e!')
  })

  it('an ID of the wrong form that would take an ID already in use', () => {
    expect(refused((b) => b.components.push(part('Payment twin', { id: 'Payment' })))).toMatch(
      /components\[6\]\.id: .*"Payment" would become "payment", which is already an ID/,
    )
  })

  it('two IDs of the wrong form that would become the same ID', () => {
    const out = refused((b) => b.components.push(part('A', { id: 'Fraud Check' }), part('B', { id: 'fraud_check' })))
    expect(out).toMatch(/components\[6\]\.id: .*both become "fraud-check"/)
    expect(out).toMatch(/components\[7\]\.id: .*both become "fraud-check"/)
  })

  it('an ID of the wrong form that two items share', () => {
    const out = refused((b) => {
      b.components.push(part('A', { id: 'Fraud Check' }))
      b.items.push({ id: 'Fraud Check', kind: 'question', text: 'Which one?' })
    })
    expect(out).toMatch(/components\[6\]\.id: .*"Fraud Check" is the ID of 2 items/)
  })

  it('a group, an item, or a scenario with no ID, which it does not name', () => {
    refused((b) => b.groups.push({ label: 'Payments' }))
    refused((b) => b.items.push({ kind: 'question', text: 'Why?' }))
  })

  it.each([
    ['text that is not JSON', '{ "format": '],
    ['a JSON file that is not a board', '{"version":"1.0.0","name":"shop","components":[{"label":"A"}]}'],
    ['a board of another schema version', JSON.stringify({ ...baseBoard(), schemaVersion: 2, components: [part('A')] })],
    [
      'a board nested 200,000 levels deep',
      JSON.stringify({ ...baseBoard(), components: [part('A')] }).replace('"revision":3', `"revision":3,"deep":${'['.repeat(200_000)}${']'.repeat(200_000)}`),
    ],
    ['a board over the size limit', JSON.stringify({ ...baseBoard(), components: [part('A')], goal: 'x'.repeat(1_000_001) })],
  ])('%s', (_name, text) => {
    const s = setup(() => {}, text)
    const result = s.run('fmt', '--fix')
    expect(result.code).toBe(1)
    expect(result.stdout).toMatch(/^\.anatomy\/board\.json: (not changed, )?invalid, /)
    expect(s.io.written).toEqual([])
  })
})

describe('fmt --fix on a board that has other errors', () => {
  it('repairs the IDs, writes the board, and lists the errors that are left', () => {
    const s = setup((b) => {
      missingIds(b)
      delete b.components[0].summary
    })
    const result = s.run('fmt', '--fix')
    expect(result.code).toBe(1)
    expect(result.stdout).toBe(
      [
        '.anatomy/board.json: fixed 2 IDs, invalid, 1 error',
        'components[6].id: added "fraud-check"',
        'relationships[5].id: added "api-to-fraud-check"',
        'components[0].summary: Invalid input: expected string, received undefined. The field is missing.',
        '',
      ].join('\n'),
    )
    expect(s.io.written).toEqual([BOARD])
    expect(s.board().components[6].id).toBe('fraud-check')
    expect(s.board().relationships[5].id).toBe('api-to-fraud-check')
    expect(s.board().components[0].summary).toBeUndefined()
    // A second run has nothing left to repair, and writes nothing.
    expect(s.run('fmt', '--fix').stdout).toMatch(/^\.anatomy\/board\.json: not changed, invalid, 1 error\n/)
    expect(s.io.written).toEqual([BOARD])
  })

  it('moves every reference with an ID of the wrong form, and names the items in the errors that are left by their new IDs', () => {
    const s = setup((b) => {
      b.components.push(part('Fraud check', { id: 'Fraud Check', group: 'risk' }))
      b.relationships.push(link('api', 'Fraud Check'))
    })
    const result = s.run('fmt', '--fix')
    expect(result.stdout).toBe(
      [
        '.anatomy/board.json: fixed 2 IDs, invalid, 1 error',
        'components[6].id: changed "Fraud Check" to "fraud-check", and 1 reference to it',
        'relationships[5].id: added "api-to-fraud-check"',
        'components[6].group: Component "fraud-check" is in group "risk", which is not a group on this board.',
        '',
      ].join('\n'),
    )
    expect(s.board().relationships[5].to).toBe('fraud-check')
  })

  it('writes nothing in a dry run, and lists the fixes it would make', () => {
    const s = setup((b) => {
      missingIds(b)
      delete b.components[0].summary
    })
    const before = s.map.get(BOARD)
    const report = JSON.parse(s.run('fmt', '--fix', '--dry-run', '--json').stdout) as Json
    expect(report).toMatchObject({ valid: false, formatted: false, dryRun: true })
    expect(report.fixes).toHaveLength(2)
    expect(s.map.get(BOARD)).toBe(before)
    expect(s.io.written).toEqual([])
  })

  it('keeps the rest of the board as it is, and the IDs it cannot repair', () => {
    const s = setup((b) => {
      missingIds(b)
      b.components.push(part('Worker'), part('Worker'))
      b.relationships.push(link('api', 'worker', { id: 'api-to-worker' }))
      b.scope.extra = 'kept'
    })
    const before = s.board()
    const result = s.run('fmt', '--fix')
    expect(result.stdout).toMatch(/^\.anatomy\/board\.json: fixed 2 IDs, invalid, 3 errors\n/)
    const after = s.board()
    expect(after.components[7].id).toBeUndefined()
    expect(after.components[8].id).toBeUndefined()
    expect(after.scope).toEqual(before.scope)
    expect(after.components.slice(0, 6)).toEqual(before.components.slice(0, 6))
  })

  it('writes the repairs when more than 25 errors are reported', () => {
    const s = setup((b) => {
      for (let i = 0; i < 30; i++) b.components.push(part(`Extra ${i}`))
      delete b.components[0].summary
      b.scenarios[0].title = ''
    })
    const result = s.run('fmt', '--fix')
    expect(result.stdout.split('\n')[0]).toBe('.anatomy/board.json: fixed 30 IDs, invalid, 2 errors')
    expect(s.io.written).toEqual([BOARD])
    expect(s.board().components[35].id).toBe('extra-29')
  })

  it.each([
    ['a number that is not finite', '1e999'],
    ['an integer too large to keep', '12345678901234567890'],
  ])('leaves a board alone when it holds %s', (_name, number) => {
    const s = setup(
      missingIds,
      pretty(Object.assign(baseBoard(), { components: [...baseBoard().components, part('Fraud check')] })).replace('"revision": 3', `"revision": ${number}`),
    )
    const before = s.map.get(BOARD)
    expect(s.run('fmt', '--fix').stdout).toMatch(/^\.anatomy\/board\.json: not changed, invalid, /)
    expect(s.map.get(BOARD)).toBe(before)
    expect(s.io.written).toEqual([])
  })

  it('leaves a board alone when the repaired file would be over the size limit', () => {
    const s = setup(
      () => {},
      oneLine(995_000, (b) => {
        b.components.push(part('Fraud check'))
        delete b.components[0].summary
      }),
    )
    const result = s.run('fmt', '--fix')
    expect(result.stdout).toMatch(/^\.anatomy\/board\.json: not changed, invalid, 2 errors\n/)
    expect(result.stdout).toContain('fmt --fix can fix 1 ID once these errors are gone.')
    expect(s.io.written).toEqual([])
  })

  it('leaves a board alone when the repairs would not leave it better', () => {
    // 200,000 levels deep is data that cannot be written again.
    const text = JSON.stringify({ ...baseBoard(), components: [part('A')] }).replace(
      '"revision":3',
      `"revision":3,"deep":${'['.repeat(200_000)}${']'.repeat(200_000)}`,
    )
    const s = setup(() => {}, text)
    expect(s.run('fmt', '--fix').stdout).toMatch(/^\.anatomy\/board\.json: not changed, invalid, /)
    expect(s.io.written).toEqual([])
  })
})

describe('fmt and fmt --fix on a board that formatting makes too large', () => {
  const near = oneLine(995_000)
  expect(parseBoard(near).ok).toBe(true)
  const formatted = pretty(JSON.parse(near))
  const size = new TextEncoder().encode(formatted).length.toLocaleString('en-US')

  it.each(['fmt', 'fmt --fix', 'fmt --dry-run'])('%s writes nothing and gives the size it would have', (command) => {
    const s = setup(() => {}, near)
    const result = s.run(...command.split(' '))
    expect(result.stdout).toBe(
      `.anatomy/board.json: ${command.includes('--fix') ? 'not changed, ' : ''}invalid, 1 error\n(file): Formatted, the board would be ${size} bytes. The limit is 1,000,000 bytes.\n`,
    )
    expect(result.code).toBe(1)
    expect(s.io.written).toEqual([])
  })

  it('fmt --fix says the same when it would also add an ID', () => {
    const s = setup(
      () => {},
      oneLine(995_000, (b) => b.components.push(part('Fraud check'))),
    )
    const result = s.run('fmt', '--fix')
    expect(result.code).toBe(1)
    expect(result.stdout).toMatch(/^\(file\): Formatted, the board would be [\d,]+ bytes\. The limit is 1,000,000 bytes\.$/m)
    expect(result.stdout).not.toMatch(/The file is/)
    expect(s.io.written).toEqual([])
  })
})

describe('fmt --fix corrects an ID of the wrong form', () => {
  it('and every reference to it, in connections, items, steps, and answers', () => {
    const s = setup((b) => {
      b.components.push(part('Fraud check', { id: 'Fraud Check' }))
      b.relationships.push(link('api', 'Fraud Check', { id: 'api-to-fraud' }))
      b.items.push({ id: 'q-fraud', kind: 'question', text: 'How strict?', about: 'Fraud Check' })
      b.scenarios[0].steps.push({ caption: 'The order is checked.', highlight: ['api-to-fraud', 'Fraud Check'] })
      b.responses = { respondsTo: 'feedback-1', items: [{ feedbackId: 'note-1', status: 'adopted', text: 'Added.', changed: ['Fraud Check'] }] }
    })
    const result = s.run('fmt', '--fix')
    expect(result.stdout).toBe(
      '.anatomy/board.json: fixed 1 ID, valid, revision 3\ncomponents[6].id: changed "Fraud Check" to "fraud-check", and 4 references to it\n',
    )
    expect(result.code).toBe(0)
    const b = s.board()
    expect(b.components[6].id).toBe('fraud-check')
    expect(b.relationships[5]).toMatchObject({ from: 'api', to: 'fraud-check' })
    expect(b.items[1].about).toBe('fraud-check')
    expect(b.scenarios[0].steps[3].highlight).toEqual(['api-to-fraud', 'fraud-check'])
    expect(b.responses.items[0].changed).toEqual(['fraud-check'])
    // The text of the board is data: a label or caption that repeats the old ID stays as written.
    expect(b.components[6].label).toBe('Fraud check')
  })

  it('a connection ID too, and an ID that is too long', () => {
    const long = `Check-${'x'.repeat(70)}`
    const s = setup((b) => {
      b.components.push(part('Fraud check', { id: long }))
      b.relationships.push(link('api', long, { id: 'API_to_Fraud' }))
      b.scenarios[0].steps.push({ caption: 'Checked.', highlight: ['API_to_Fraud'] })
    })
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(0)
    const b = s.board()
    expect(b.components[6].id).toBe(slugify(long).slice(0, 64))
    expect(b.relationships[5]).toMatchObject({ id: 'api-to-fraud', to: b.components[6].id })
    expect(b.scenarios[0].steps[3].highlight).toEqual(['api-to-fraud'])
  })

  it('then makes the ID of a connection with no ID from the corrected ends', () => {
    const s = setup((b) => {
      b.components.push(part('Fraud check', { id: 'FraudCheck' }))
      b.relationships.push(link('api', 'FraudCheck'))
    })
    expect(s.run('fmt', '--fix').code).toBe(0)
    expect(s.board().relationships[5]).toMatchObject({ id: 'api-to-fraudcheck', to: 'fraudcheck' })
  })

  it.each(boards)('restores %s after every part and connection ID is written in capitals with underscores', (_name, text) => {
    const original = JSON.parse(text) as Json
    const ids = new Set<string>([...original.components, ...(original.relationships ?? [])].map((x: Json) => x.id))
    const wrong = (id: unknown) => (typeof id === 'string' && ids.has(id) ? id.toUpperCase().replace(/-/g, '_') : id)
    const broken = structuredClone(original)
    for (const c of broken.components) c.id = wrong(c.id)
    for (const r of broken.relationships ?? []) Object.assign(r, { id: wrong(r.id), from: wrong(r.from), to: wrong(r.to) })
    for (const it of broken.items ?? []) if (it.about !== undefined) it.about = wrong(it.about)
    for (const sc of broken.scenarios ?? []) for (const step of sc.steps) if (step.highlight) step.highlight = step.highlight.map(wrong)
    for (const answer of broken.responses?.items ?? []) if (answer.changed) answer.changed = answer.changed.map(wrong)
    const s = setup(() => {}, JSON.stringify(broken))
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(0)
    expect(s.map.get(BOARD)).toBe(pretty(original))
  })

  it.each(boards)('gives back the IDs of %s that were made from labels and ends, and changes nothing else', (_name, text) => {
    const original = JSON.parse(text) as Json
    const named = new Set<string>()
    for (const c of original.components) if (c.id === slugify(c.label)) named.add(c.id)
    // A connection named after its ends that nothing else names can lose its ID too.
    const cited = new Set<string>([
      ...(original.items ?? []).map((it: Json) => it.about),
      ...(original.scenarios ?? []).flatMap((sc: Json) => sc.steps.flatMap((step: Json) => step.highlight ?? [])),
      ...(original.responses?.items ?? []).flatMap((a: Json) => a.changed ?? []),
    ])
    for (const r of original.relationships ?? []) if (r.id === slugify(`${r.from}-to-${r.to}`) && !cited.has(r.id)) named.add(r.id)
    const broken = structuredClone(original)
    for (const x of [...broken.components, ...(broken.relationships ?? [])]) if (named.has(x.id)) delete x.id
    const s = setup(() => {}, JSON.stringify(broken))
    const result = s.run('fmt', '--fix')
    expect(result.code, result.stdout).toBe(0)
    expect(result.stdout.split('\n')[0]).toMatch(named.size === 0 ? /: formatted, valid/ : new RegExp(`: fixed ${named.size} IDs?, valid`))
    expect(s.map.get(BOARD)).toBe(pretty(original))
  })

  it('runs on every board in the repository, and finds IDs made from names on most of them', () => {
    expect(boards.length).toBeGreaterThanOrEqual(10)
    const named = boards.filter(([, text]) => (JSON.parse(text) as Json).components.some((c: Json) => c.id === slugify(c.label)))
    expect(named.length).toBeGreaterThan(boards.length / 2)
  })
})

describe('fmt --fix --dry-run', () => {
  it('prints the fixes and writes nothing', () => {
    const s = setup(missingIds)
    const before = s.map.get(BOARD)
    const result = s.run('fmt', '--fix', '--dry-run')
    expect(result).toEqual({
      code: 0,
      stdout:
        '.anatomy/board.json: dry run, nothing written, would fix 2 IDs, valid, revision 3\ncomponents[6].id: added "fraud-check"\nrelationships[5].id: added "api-to-fraud-check"\n',
      stderr: '',
    })
    expect(s.map.get(BOARD)).toBe(before)
    expect(s.io.written).toEqual([])
  })

  it('works with fmt alone too', () => {
    const s = setup(() => {}, JSON.stringify(baseBoard()))
    expect(s.run('fmt', '--dry-run').stdout).toBe('.anatomy/board.json: dry run, nothing written, would format, valid, revision 3\n')
    expect(s.io.written).toEqual([])
    expect(setup().run('fmt', '--dry-run').stdout).toBe('.anatomy/board.json: already formatted, valid, revision 3\n')
  })
})

describe('fmt --fix with other options', () => {
  it('prints the fixes as JSON', () => {
    const s = setup((b) => {
      missingIds(b)
      b.components.push(part('Ledger', { id: 'Ledger' }))
    })
    const report = JSON.parse(s.run('fmt', '--fix', '--json').stdout) as Json
    expect(report).toMatchObject({ file: BOARD, valid: true, revision: 3, formatted: true, dryRun: false, errors: [], omittedErrors: 0 })
    expect(report.fixes).toEqual([
      { path: 'components[6].id', id: 'fraud-check' },
      { path: 'components[7].id', id: 'ledger', was: 'Ledger', references: 0 },
      { path: 'relationships[5].id', id: 'api-to-fraud-check' },
    ])
    expect(report.fixable).toBeUndefined()
  })

  it('in a dry run, lists the fixes it would make and says it wrote nothing', () => {
    const dry = JSON.parse(setup(missingIds).run('fmt', '--fix', '--dry-run', '--json').stdout) as Json
    expect(dry).toMatchObject({ dryRun: true, formatted: false, valid: true })
    expect(dry.fixes).toHaveLength(2)
    const plainFmt = JSON.parse(setup(() => {}, JSON.stringify(baseBoard())).run('fmt', '--dry-run', '--json').stdout) as Json
    expect(plainFmt).toMatchObject({ dryRun: true, formatted: false, valid: true })
    expect(JSON.parse(setup().run('fmt', '--json').stdout)).toMatchObject({ dryRun: false, formatted: false })
  })

  it('lists the fixes that it made when errors are left', () => {
    const s = setup((b) => {
      b.components.push(part('Worker'), part('Worker'))
      b.relationships.push(link('api', 'worker'))
    })
    const report = JSON.parse(s.run('fmt', '--fix', '--json').stdout) as Json
    expect(report).toMatchObject({ valid: false, formatted: true, fixes: [{ path: 'relationships[5].id', id: 'api-to-worker' }] })
    expect(report.fixable).toBeUndefined()
    expect(s.io.written).toEqual([BOARD])
  })

  it('counts the fixes it could make when it writes nothing', () => {
    const text = JSON.stringify({ ...baseBoard(), components: [part('A')] }).replace(
      '"revision":3',
      `"revision":3,"deep":${'['.repeat(200_000)}${']'.repeat(200_000)}`,
    )
    const s = setup(() => {}, text)
    expect(JSON.parse(s.run('fmt', '--fix', '--json').stdout)).toMatchObject({ valid: false, fixable: 1 })
    expect(s.io.written).toEqual([])
  })

  it('raises the revision too with --bump', () => {
    const s = setup(missingIds)
    expect(s.run('fmt', '--fix', '--bump').stdout.split('\n')[0]).toBe('.anatomy/board.json: fixed 2 IDs, valid, revision 3 to 4')
    expect(s.board().revision).toBe(4)
  })

  it('writes a board that the app opens the same way', () => {
    const s = setup(missingIds)
    s.run('fmt', '--fix')
    const parsed = parseBoard(s.map.get(BOARD)!, { knownLessons: LESSON_IDS })
    expect(parsed.ok).toBe(true)
  })

  it('works only with fmt, and --dry-run only with fmt and apply', () => {
    for (const command of ['validate', 'apply', 'outline']) {
      const result = runAnatomy([command, '--fix'], memoryIo(new Map()))
      expect(result.code).toBe(2)
      expect(result.stderr).toMatch(/^"--fix" works only with fmt\.\n/)
    }
    expect(runAnatomy(['validate', '--dry-run'], memoryIo(new Map())).stderr).toMatch(/^"--dry-run" works only with fmt and apply\.\n/)
  })

  it('is in the help', () => {
    const help = runAnatomy(['help'], memoryIo(new Map())).stdout
    expect(help).toMatch(/^ {2}--fix +\S.*\(fmt\)\.$/m)
    expect(help).toMatch(/^ {2}--dry-run +\S.*\(fmt, apply\)\.$/m)
  })
})
