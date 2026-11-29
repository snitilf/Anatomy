import { describe, expect, it } from 'vitest'
import { runAnatomy } from './anatomy'
import { baseBoard, memoryIo } from './corpus'

// `stale` reads changed file paths from stdin and names the parts whose references cite them.
// It reads the board only: never a changed file, and it starts nothing.

const BOARD = '.anatomy/board.json'

type Part = { id: string; label: string; paths: string[] }

/** The base board, with the references of each part named by ID. A part not named keeps none. */
function boardWith(references: Record<string, (string | undefined)[]>): string {
  const board = baseBoard()
  for (const part of board.components) {
    const paths = references[part.id as string]
    if (paths === undefined) continue
    part.source = {
      kind: 'documented-intent',
      references: paths.map((path, i) => ({ label: `Reference ${i + 1}`, ...(path === undefined ? {} : { path }) })),
    }
  }
  return `${JSON.stringify(board, null, 2)}\n`
}

const SHOP = boardWith({
  cart: ['src/cart/Cart.tsx'],
  api: ['src/api/'],
  payment: ['src/payment', 'docs/payment.md'],
  database: ['db/schema.sql', 'db/migrations/'],
})

function stale(input: string | undefined, args: string[] = [], board: string = SHOP) {
  const files = new Map([[BOARD, board]])
  return runAnatomy(['stale', ...args], memoryIo(files, undefined, input))
}

const json = (input: string, args: string[] = [], board: string = SHOP) => JSON.parse(stale(input, ['--json', ...args], board).stdout) as { file: string; changed: number; parts: (Part & { omittedPaths: number })[]; omittedParts: number }
const ids = (input: string, board: string = SHOP) => json(input, [], board).parts.map((p) => p.id)

describe('stale matching', () => {
  it('matches a changed path that a reference names exactly', () => {
    expect(ids('src/cart/Cart.tsx\n')).toEqual(['cart'])
    expect(ids('docs/payment.md\n')).toEqual(['payment'])
  })

  it('matches a path inside a folder that ends with a slash', () => {
    expect(ids('src/api/routes/order.ts\n')).toEqual(['api'])
    expect(ids('db/migrations/0001_init.sql\n')).toEqual(['database'])
  })

  it('matches a path inside a folder named without a trailing slash', () => {
    expect(ids('src/payment/charge.ts\n')).toEqual(['payment'])
  })

  it('does not match a name that only shares the start of a folder', () => {
    expect(ids('src/payments/charge.ts\n')).toEqual([])
    expect(ids('src/api-docs/readme.md\n')).toEqual([])
    expect(ids('src/cart/Cart.tsx.bak\n')).toEqual([])
    expect(ids('db/schema.sql.orig\n')).toEqual([])
  })

  it('does not match a parent folder of a cited file', () => {
    expect(ids('src/cart/\n')).toEqual([])
    expect(ids('src\n')).toEqual([])
  })

  it('is case sensitive, as paths are', () => {
    expect(ids('src/cart/cart.tsx\n')).toEqual([])
  })

  it('normalizes ./ prefixes and backslashes on both sides', () => {
    expect(ids('./src/cart/Cart.tsx\n')).toEqual(['cart'])
    expect(ids('src\\cart\\Cart.tsx\n')).toEqual(['cart'])
    expect(ids('.\\src\\api\\routes\\order.ts\n')).toEqual(['api'])
    const board = boardWith({ cart: ['./src/cart/Cart.tsx'], api: ['.\\src\\api\\'], payment: ['src//payment/./'] })
    expect(ids('src/cart/Cart.tsx\nsrc/api/a.ts\nsrc/payment/b.ts\n', board)).toEqual(['cart', 'api', 'payment'])
    expect(ids('././src/./cart//Cart.tsx\n')).toEqual(['cart'])
  })

  it('ignores blank lines, spaces around a line, and Windows line ends', () => {
    expect(ids('\n  src/cart/Cart.tsx  \r\n\r\n\n')).toEqual(['cart'])
  })

  it('ignores references with no path, an empty path, or only a dot', () => {
    const board = boardWith({ cart: [undefined, '', '.', './', '/'], api: ['src/api/'] })
    expect(ids('src/api/a.ts\nanything/else.ts\n', board)).toEqual(['api'])
  })

  it('lists each part once, in board order, with the paths it matched in input order and no repeats', () => {
    const result = json('docs/payment.md\nsrc/payment/a.ts\nsrc/cart/Cart.tsx\n./docs/payment.md\ndb/migrations/x.sql\nsrc/payment/a.ts\n')
    expect(result.parts.map((p) => p.id)).toEqual(['cart', 'payment', 'database'])
    expect(result.parts[1]).toEqual({ id: 'payment', label: 'Payment', paths: ['docs/payment.md', 'src/payment/a.ts'], omittedPaths: 0 })
    expect(result.changed).toBe(5)
  })

  it('matches one changed path to every part that cites it', () => {
    const board = boardWith({ cart: ['src/shared/'], api: ['src/shared/util.ts'], payment: ['src/shared'] })
    expect(ids('src/shared/util.ts\n', board)).toEqual(['cart', 'api', 'payment'])
  })

  it('uses parts only, not the references of connections', () => {
    const board = baseBoard()
    board.relationships[0].source = { kind: 'documented-intent', references: [{ label: 'Spec', path: 'docs/flow.md' }] }
    expect(ids('docs/flow.md\n', `${JSON.stringify(board)}\n`)).toEqual([])
  })
})

describe('stale output', () => {
  it('prints the affected parts in plain text, each with the paths it matched', () => {
    const result = stale('src/payment/a.ts\nsrc/payment/b.ts\nsrc/cart/Cart.tsx\nREADME.md\n')
    expect(result).toEqual({
      code: 0,
      stdout: ['.anatomy/board.json: 2 parts cite files that changed', 'cart  "Cart"', '  src/cart/Cart.tsx', 'payment  "Payment"', '  src/payment/a.ts', '  src/payment/b.ts', ''].join('\n'),
      stderr: '',
    })
  })

  it('says "1 part" for one part', () => {
    expect(stale('src/cart/Cart.tsx\n').stdout.split('\n')[0]).toBe('.anatomy/board.json: 1 part cites files that changed')
  })

  it('prints one JSON object with --json', () => {
    const result = stale('src/payment/a.ts\nREADME.md\n', ['--json'])
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({
      file: '.anatomy/board.json',
      changed: 2,
      parts: [{ id: 'payment', label: 'Payment', paths: ['src/payment/a.ts'], omittedPaths: 0 }],
      omittedParts: 0,
    })
    expect(result.stdout.trimEnd().split('\n')).toHaveLength(1)
  })

  it('prints a short line, with exit 0, when no part cites the paths', () => {
    expect(stale('README.md\npackage.json\n')).toEqual({ code: 0, stdout: 'No part cites those files (2 paths read).\n', stderr: '' })
    expect(stale('README.md\n').stdout).toBe('No part cites those files (1 path read).\n')
    expect(json('README.md\n')).toEqual({ file: '.anatomy/board.json', changed: 1, parts: [], omittedParts: 0 })
  })

  it('treats no paths at all as no match', () => {
    for (const input of ['', '\n\n', '  \r\n']) {
      expect(stale(input)).toEqual({ code: 0, stdout: 'No part cites those files (0 paths read).\n', stderr: '' })
    }
  })

  it('never says that the other parts are current', () => {
    const outputs = [stale('src/payment/a.ts\n'), stale('src/payment/a.ts\n', ['--json']), stale('README.md\n'), stale('README.md\n', ['--json']), stale('')]
    for (const { stdout, stderr } of outputs) expect(stdout + stderr).not.toMatch(/up to date|up-to-date|current|fresh|unchanged|everything else|all other|still (?:true|valid)|not stale|\bsafe\b/i)
  })

  it('lists at most 25 paths of one part and counts the rest', () => {
    const input = `${Array.from({ length: 30 }, (_, i) => `src/payment/file-${i}.ts`).join('\n')}\n`
    const lines = stale(input).stdout.trimEnd().split('\n')
    expect(lines).toHaveLength(1 + 1 + 25 + 1)
    expect(lines.at(-1)).toBe('  5 more paths are not shown.')
    const part = json(input).parts[0]!
    expect(part.paths).toHaveLength(25)
    expect(part.omittedPaths).toBe(5)
  })

  it('escapes control characters in a path and cuts a long one', () => {
    const board = boardWith({ cart: ['src/'] })
    const text = stale('src/\u001b[2Jevil‮.ts\n', [], board).stdout
    expect(text).not.toMatch(/[\u001b‮]/)
    expect(text).toContain('src/\\x1b[2Jevil\\u202e.ts')
    const long = stale(`src/${'x'.repeat(2000)}\n`, [], board).stdout
    expect(Array.from(long.split('\n')[2]!).length).toBeLessThan(700)
    const report = JSON.parse(stale(`src/${'x'.repeat(2000)}\n`, ['--json'], board).stdout) as { parts: Part[] }
    expect(report.parts[0]!.paths[0]!.length).toBeLessThan(700)
  })

  it('prints the board it read, as the other commands do', () => {
    const files = new Map([['work/draft.json', SHOP]])
    const result = runAnatomy(['stale', '--board', 'work/draft.json'], memoryIo(files, undefined, 'src/cart/Cart.tsx\n'))
    expect(result.stdout.split('\n')[0]).toBe('work/draft.json: 1 part cites files that changed')
    expect(runAnatomy(['stale', '--board=work/draft.json', '--json'], memoryIo(files, undefined, 'x\n')).stdout).toContain('"file":"work/draft.json"')
  })
})

describe('stale errors', () => {
  it('exits 2 when the board cannot be read', () => {
    const result = runAnatomy(['stale'], memoryIo(new Map(), undefined, 'src/a.ts\n'))
    expect(result).toEqual({ code: 2, stdout: '', stderr: 'Cannot read .anatomy/board.json: no such file.\n' })
  })

  it('exits 2 when nothing was piped in', () => {
    const result = stale(undefined)
    expect(result).toEqual({ code: 2, stdout: '', stderr: 'Cannot read the changed paths from stdin: nothing was piped in.\n' })
  })

  it('exits 2 when the paths are more than one patch could hold', () => {
    const result = stale(`${'src/a.ts\n'.repeat(200_000)}`)
    expect(result.code).toBe(2)
    expect(result.stderr).toMatch(/^Too many changed paths: stdin has more than 1,000,000 bytes\./)
  })

  it('exits 1 on a board that is not valid, as outline does', () => {
    const board = JSON.stringify({ ...JSON.parse(SHOP), relationships: [{ id: 'x', from: 'cart', to: 'nope', kind: 'calls', label: 'x', source: { kind: 'agent-explanation' } }] })
    expect(stale('src/a.ts\n', [], board)).toEqual({ code: 1, stdout: '.anatomy/board.json: invalid, 1 error. Run validate to see them.\n', stderr: '' })
    expect(stale('src/a.ts\n', ['--json'], board)).toEqual({ code: 1, stdout: '{"file":".anatomy/board.json","valid":false,"errors":1}\n', stderr: '' })
    expect(stale('src/a.ts\n', [], 'not json').code).toBe(1)
  })

  it('exits 2 on a wrong option or a file argument', () => {
    expect(stale('x\n', ['board.json']).stderr).toMatch(/^stale takes no file\. Use --board to name the board\./)
    expect(stale('x\n', ['--strict']).stderr).toMatch(/^"--strict" works only with validate and fmt\./)
    expect(stale('x\n', ['--base', '2']).stderr).toMatch(/^"--base" works only with apply\./)
    expect(stale('x\n', ['--fix']).stderr).toMatch(/^"--fix" works only with fmt\./)
    expect(stale('x\n', ['--nope']).stderr).toMatch(/^Unknown option "--nope"\./)
    expect(stale('x\n', ['--board']).stderr).toMatch(/^"--board" needs a value\./)
    for (const args of [['board.json'], ['--strict'], ['--nope']]) expect(stale('x\n', args).code).toBe(2)
  })

  it('shows the help for -h', () => {
    const result = stale('x\n', ['-h'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('stale')
  })
})

describe('stale reads nothing but the board', () => {
  it('reads only the board file, never a changed path, and writes nothing', () => {
    const files = new Map([[BOARD, SHOP], ['src/cart/Cart.tsx', 'export {}\n']])
    const io = memoryIo(files, undefined, 'src/cart/Cart.tsx\nsrc/api/a.ts\n')
    const reads: string[] = []
    const read = io.read
    io.read = (path) => (reads.push(path), read(path))
    runAnatomy(['stale'], io)
    expect(reads).toEqual([BOARD])
    expect(io.written).toEqual([])
  })

  it('runs on the corpus boards without throwing', () => {
    for (const board of [JSON.stringify(baseBoard()), SHOP]) expect(stale('docs/shop.md\n', [], board).code).toBe(0)
    expect(ids('docs/shop.md\n', JSON.stringify(baseBoard()))).toEqual(['warehouse'])
  })

  it('answers quickly for many paths', () => {
    const input = `${Array.from({ length: 20_000 }, (_, i) => `packages/p${i % 50}/src/file-${i}.ts`).join('\n')}\n`
    const started = performance.now()
    expect(stale(input).code).toBe(0)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('stale in the help text', () => {
  it('is listed with the commands and the options it takes', () => {
    const help = runAnatomy(['help'], memoryIo(new Map())).stdout
    expect(help).toMatch(/^ {2}stale +\S/m)
    expect(help).toMatch(/--json .*\bstale\b/)
    expect(help).toMatch(/--board .*\bstale\b/)
  })
})
