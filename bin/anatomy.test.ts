import { execFile, spawn } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import script from 'virtual:anatomy-cli'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseBoard } from '../src/board/validate.ts'
import { clip, runAnatomy } from '../src/cli/anatomy.ts'
import { baseBoard, CORPUS, memoryIo, type CorpusCase } from '../src/cli/corpus.ts'
import { keepScript, SCRIPT_BANNER, SCRIPT_MARK } from '../src/cli/script.ts'
import { splitGuide, TOPICS } from '../src/cli/topics.ts'
import { LESSON_IDS } from '../src/lessons/ids.ts'

// These tests run the file the app writes, `.anatomy/anatomy.mjs`, in a real Node process, the way an agent does.
// They prove that the bundle and the app's own `parseBoard` agree on every board in the corpus and the repository.

const run = promisify(execFile)

// Vitest runs from the repository root.
const boardsIn = (folder: string, match: (name: string) => boolean): CorpusCase[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter(match)
    .sort()
    .map((name) => ({ name: `${folder}${name}`, text: readFileSync(join(folder, name), 'utf8') }))

/** The corpus, and every board file in the repository. */
const cases: CorpusCase[] = [
  ...CORPUS,
  ...boardsIn('src/examples/', (name) => name.endsWith('.board.json')),
  ...boardsIn('e2e/fixtures/', (name) => name.endsWith('.board.json')),
  ...boardsIn('eval/tasks/', (name) => name.endsWith('/board.json')),
]

let root = ''
let tool = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'anatomy-cli-'))
  mkdirSync(join(root, '.anatomy'))
  tool = join(root, '.anatomy', 'anatomy.mjs')
  writeFileSync(tool, script)
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Runs the bundled tool. A non-zero exit is a result here, not a failure. */
async function node(args: string[], cwd: string, nodeArgs: string[] = []): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [...nodeArgs, tool, ...args], { cwd, timeout: 20_000 })
    return { code: 0, stdout, stderr }
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string }
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr }
  }
}

/** Runs one case in its own folder, with the bundle and in this process, in the same mode. */
async function both(c: CorpusCase, index: number, args: string[]) {
  const dir = join(root, `case-${index}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'board.json'), c.text)
  if (c.feedback !== undefined) writeFileSync(join(dir, 'feedback.json'), c.feedback)
  if (c.previous !== undefined) writeFileSync(join(dir, 'board.prev.json'), c.previous)
  const files = new Map([['board.json', c.text]])
  if (c.feedback !== undefined) files.set('feedback.json', c.feedback)
  if (c.previous !== undefined) files.set('board.prev.json', c.previous)
  const local = runAnatomy([...args, 'board.json'], memoryIo(files))
  return { bundled: await node([...args, 'board.json'], dir), local }
}

/** Runs the cases a few at a time. */
async function eachCase<T>(work: (c: CorpusCase, i: number) => Promise<T>): Promise<T[]> {
  const results: T[] = []
  for (let i = 0; i < cases.length; i += 8) results.push(...(await Promise.all(cases.slice(i, i + 8).map((c, j) => work(c, i + j)))))
  return results
}

describe('the bundled tool', () => {
  it('starts with the banner and carries no source maps', () => {
    expect(script.startsWith(SCRIPT_BANNER)).toBe(true)
    expect(SCRIPT_BANNER).toContain('/* eslint-disable */')
    expect(script.split('\n')[0]).toBe(SCRIPT_MARK)
    expect(script).not.toMatch(/sourceMappingURL/)
  })

  it('imports only the node:fs, node:path, and node:url modules', () => {
    // Import statements only: the guide text inside the bundle has JSON such as "from": "api", which is data.
    const imports = [...script.matchAll(/\bimport\s*(?:[\w$*{},\s]+?\bfrom\s*)?["']([^"']+)["']/g)].map((m) => m[1]).sort()
    expect(imports).toEqual(['node:fs', 'node:path', 'node:url'])
    expect(script).not.toMatch(
      /\bimport\s*\(|\brequire\s*\(|createRequire|process\.binding|child_process|node:(?:http|https|net|dgram|tls|dns|worker_threads|vm|module)|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\beval\s*\(|\bnew\s+Function\s*\(/,
    )
  })

  it('stays small, with the topics and the field sheet inside it', () => {
    // The file holds Zod, the validator, the guide, and the commands. The three read commands added about 9 KB, and fmt --fix
    // about 6 KB, with its checks for references that two repairs could take. stale added about 1 KB of code and docs. Checking references on the parts that read, and writing the ID repairs when other errors remain, added about 1.6 KB. The limit keeps the file the app writes small, and it is not a product rule: raise it on purpose, with
    // the reason, when a command needs it.
    expect(Buffer.byteLength(script)).toBeLessThan(175_500)
    expect(script).toContain('The decision tree')
    expect(script).toContain('anatomy-board')
  })

  it('prints every topic as the guide splits it, and the field sheet, with no file but itself', async () => {
    const dir = join(root, 'topics')
    mkdirSync(dir)
    for (const topic of splitGuide(readFileSync('docs/authoring-guide.md', 'utf8'))) {
      expect(await node(['topic', topic.name], dir), topic.name).toEqual({ code: 0, stdout: topic.text, stderr: '' })
    }
    const list = await node(['topic'], dir)
    expect(list.code).toBe(0)
    for (const topic of TOPICS) expect(list.stdout).toContain(topic.when)
    expect(await node(['schema'], dir)).toEqual({ code: 0, stdout: readFileSync('schema/board.v1.fields.txt', 'utf8'), stderr: '' })
  })

  it('reads board.prev.json next to the board, as the app does', async () => {
    const c = CORPUS.find((x) => x.name === 'revision not above the last version')!
    const index = CORPUS.indexOf(c)
    const { bundled, local } = await both(c, index, ['validate'])
    expect(local.stdout).toContain('is not above revision 3 of the last version, board.prev.json')
    expect(bundled.stdout).toBe(local.stdout)
  })

  it('agrees with the app on every board, in text and in JSON', async () => {
    const results = await eachCase(async (c, i) => ({ c, text: await both(c, i, ['validate']), json: await both(c, i, ['validate', '--json']) }))
    for (const { c, text, json } of results) {
      expect(text.bundled, c.name).toEqual(text.local)
      expect(json.bundled, c.name).toEqual(json.local)
      const report = JSON.parse(json.bundled.stdout) as {
        valid: boolean
        errors: { path: string; message: string }[]
        omittedErrors: number
        warnings: { path: string; message: string }[]
        omittedWarnings: number
      }
      const app = parseBoard(c.text, { knownLessons: LESSON_IDS })
      // The tool cuts long quoted values, so the app side is cut the same way before the comparison.
      const pick = (list: { path: string; message: string; code?: string }[]) =>
        list.filter((p) => p.code !== 'more-problems').map(({ path, message }) => ({ path, message: clip(message) }))
      expect(report.valid, c.name).toBe(app.ok)
      if (app.ok) {
        // Feedback warnings come first, and the tool lists at most 25, so every app warning is there unless the list is cut.
        if (report.omittedWarnings === 0) expect(pick(report.warnings), c.name).toEqual(expect.arrayContaining(pick(app.warnings)))
      } else {
        expect(pick(report.errors), c.name).toEqual(pick(app.errors))
        expect(report.omittedErrors, c.name).toBe(app.omitted ?? 0)
      }
    }
  })

  it('prints outline, show, and feedback exactly as the app does, with the board and the feedback in files', async () => {
    // Every case with feedback, and every fourth of the rest: each run starts a Node process.
    const picked = cases.filter((c, i) => c.feedback !== undefined || i % 4 === 0)
    const results: { name: string; bundled: unknown; local: unknown }[] = []
    for (let i = 0; i < picked.length; i += 8) {
      const batch = await Promise.all(
        picked.slice(i, i + 8).map(async (c, j) => {
          const dir = join(root, `read-${i + j}`)
          mkdirSync(dir, { recursive: true })
          const feedback = c.feedback ?? '{ "format": "anatomy-feedback" }'
          writeFileSync(join(dir, 'board.json'), c.text)
          writeFileSync(join(dir, 'feedback.json'), feedback)
          const files = new Map([
            ['board.json', c.text],
            ['feedback.json', feedback],
          ])
          const out: { name: string; bundled: unknown; local: unknown }[] = []
          for (const args of [
            ['outline', '--board', 'board.json'],
            ['show', 'cart', 'payment', 'nope', '--board', 'board.json'],
            ['feedback', '--board', 'board.json'],
            ['outline', '--json', '--board', 'board.json'],
          ]) {
            out.push({ name: `${c.name}: ${args[0]}`, bundled: await node(args, dir), local: runAnatomy(args, memoryIo(new Map(files))) })
          }
          return out
        }),
      )
      results.push(...batch.flat())
    }
    for (const { name, bundled, local } of results) expect(bundled, name).toEqual(local)
  }, 120_000)

  it('finds .anatomy/board.json next to itself, from any folder', async () => {
    const board = CORPUS.find((c) => c.name === 'relationship to a misspelled component')!
    writeFileSync(join(root, '.anatomy', 'board.json'), board.text)
    const fromProject = await node(['validate'], root)
    expect(fromProject.code).toBe(1)
    expect(fromProject.stdout).toMatch(/^\.anatomy\/board\.json: invalid, 1 error\nrelationships\[2\]\.to: .* Did you mean "payment"\?\n$/)
    const fromInside = await node(['validate'], join(root, '.anatomy'))
    expect(fromInside.stdout).toMatch(/^board\.json: invalid/)
    expect((await node(['help'], root)).stdout).toMatch(/^Usage: node \.anatomy\/anatomy\.mjs /)
  })

  it('exits 2 when the board is missing', async () => {
    const dir = join(root, 'empty')
    mkdirSync(join(dir, '.anatomy'), { recursive: true })
    expect(await node(['validate', '.anatomy/board.json'], dir)).toEqual({ code: 2, stdout: '', stderr: 'Cannot read .anatomy/board.json: no such file.\n' })
  })

  it('formats in place and leaves no temporary file', async () => {
    const dir = join(root, 'fmt')
    mkdirSync(dir)
    const base = CORPUS.find((c) => c.name === 'base board')!
    writeFileSync(join(dir, 'board.json'), JSON.stringify(JSON.parse(base.text)))
    const result = await node(['fmt', 'board.json'], dir)
    expect(result).toEqual({ code: 0, stdout: 'board.json: formatted, valid, revision 3\n', stderr: '' })
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(base.text)
    expect(readdirSync(dir)).toEqual(['board.json'])
  })
})

/** A Node --import file that counts every call to Function. With `block`, each call throws instead. */
function functionTrap(block: boolean): string {
  const file = join(root, `trap-${block ? 'block' : 'count'}.mjs`)
  writeFileSync(
    file,
    `const Original = globalThis.Function
let calls = 0
const handle = (run) => (...args) => { calls++; if (${block}) throw new Error('Function is blocked'); return run(...args) }
const trap = new Proxy(Original, { apply: handle((t, self, args) => Reflect.apply(t, self, args)), construct: handle((t, args, nt) => Reflect.construct(t, args, nt)) })
globalThis.Function = trap
Original.prototype.constructor = trap
process.on('exit', () => process.stderr.write('Function calls: ' + calls + '\\n'))
`,
  )
  return file
}

describe('what the bundled tool runs', () => {
  const board = () => CORPUS.find((c) => c.name === 'feedback partly answered, revision not raised')!

  it('never builds code with Function, on a valid board and on an invalid one', async () => {
    const dir = join(root, 'jit')
    mkdirSync(dir)
    const trap = functionTrap(false)
    writeFileSync(join(dir, 'board.json'), board().text)
    writeFileSync(join(dir, 'feedback.json'), board().feedback!)
    writeFileSync(join(dir, 'broken.json'), CORPUS.find((c) => c.name === 'several faults at once')!.text)
    for (const file of ['board.json', 'broken.json']) {
      const result = await node(['validate', file], dir, ['--import', trap])
      expect(result.stderr).toBe('Function calls: 0\n')
    }
  })

  it('prints the normal output when Function throws', async () => {
    const dir = join(root, 'no-function')
    mkdirSync(dir)
    writeFileSync(join(dir, 'board.json'), board().text)
    writeFileSync(join(dir, 'feedback.json'), board().feedback!)
    const normal = await node(['validate', 'board.json'], dir)
    const blocked = await node(['validate', 'board.json'], dir, ['--import', functionTrap(true)])
    expect(blocked.stdout).toBe(normal.stdout)
    expect(blocked.code).toBe(normal.code)
    expect(blocked.stderr).toBe('Function calls: 0\n')
  })
})

describe('files the bundled tool refuses', () => {
  it.each([
    ['a link to /dev/zero', (path: string) => symlinkSync('/dev/zero', path)],
    ['a folder', (path: string) => mkdirSync(path)],
  ])('does not read %s as the board or the feedback', async (_name, make) => {
    const dir = join(root, `refuse-${_name.replace(/\W+/g, '-')}`)
    mkdirSync(dir)
    make(join(dir, 'board.json'))
    const board = await node(['validate', 'board.json'], dir)
    expect(board.code).toBe(2)
    expect(board.stderr).toMatch(/^Cannot read board\.json: it is (not a regular file|a folder)\.\n$/)
    // Feedback that cannot be read only skips the feedback checks.
    rmSync(join(dir, 'board.json'), { recursive: true })
    writeFileSync(join(dir, 'board.json'), JSON.stringify({ ...baseBoard(), revision: 4 }))
    make(join(dir, 'feedback.json'))
    const feedback = await node(['validate', 'board.json'], dir)
    expect(feedback).toEqual({ code: 0, stdout: expect.stringContaining('feedback.json is not a feedback file'), stderr: '' })
  })
})

describe('fmt in the bundled tool', () => {
  const compact = JSON.stringify(baseBoard())
  const pretty = `${JSON.stringify(baseBoard(), null, 2)}\n`

  it('keeps the permissions of the board and leaves no temporary file', async () => {
    const dir = join(root, 'fmt-mode')
    mkdirSync(dir)
    writeFileSync(join(dir, 'board.json'), compact)
    chmodSync(join(dir, 'board.json'), 0o640)
    expect((await node(['fmt', 'board.json'], dir)).code).toBe(0)
    expect(statSync(join(dir, 'board.json')).mode & 0o777).toBe(0o640)
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(pretty)
    expect(readdirSync(dir)).toEqual(['board.json'])
  })

  it('leaves a read-only board alone', async () => {
    const dir = join(root, 'fmt-read-only')
    mkdirSync(dir)
    writeFileSync(join(dir, 'board.json'), compact)
    chmodSync(join(dir, 'board.json'), 0o444)
    expect(await node(['fmt', 'board.json'], dir)).toEqual({ code: 2, stdout: '', stderr: 'Cannot write board.json: it is read-only.\n' })
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(compact)
  })

  it('writes through a link to a file in the same folder and keeps the link', async () => {
    const dir = join(root, 'fmt-link-inside')
    mkdirSync(join(dir, 'boards'), { recursive: true })
    writeFileSync(join(dir, 'boards', 'shop.json'), compact)
    symlinkSync(join('boards', 'shop.json'), join(dir, 'board.json'))
    expect((await node(['fmt', 'board.json'], dir)).code).toBe(0)
    expect(lstatSync(join(dir, 'board.json')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(dir, 'board.json'))).toBe(join('boards', 'shop.json'))
    expect(readFileSync(join(dir, 'boards', 'shop.json'), 'utf8')).toBe(pretty)
  })

  it('writes through a link to a file whose name starts with two dots', async () => {
    const dir = join(root, 'fmt-link-dots')
    mkdirSync(dir)
    writeFileSync(join(dir, '..e.json'), compact)
    symlinkSync('..e.json', join(dir, 'board.json'))
    expect((await node(['fmt', 'board.json'], dir)).code).toBe(0)
    expect(readFileSync(join(dir, '..e.json'), 'utf8')).toBe(pretty)
  })

  it('refuses a link to a file outside the board folder', async () => {
    const dir = join(root, 'fmt-link-outside')
    mkdirSync(join(dir, 'project'), { recursive: true })
    writeFileSync(join(dir, 'elsewhere.json'), compact)
    symlinkSync(join('..', 'elsewhere.json'), join(dir, 'project', 'board.json'))
    expect(await node(['fmt', 'board.json'], join(dir, 'project'))).toEqual({
      code: 2,
      stdout: '',
      stderr: 'Cannot write board.json: it is a link to a file outside its folder.\n',
    })
    expect(readFileSync(join(dir, 'elsewhere.json'), 'utf8')).toBe(compact)
  })

  it('never follows a link planted where a temporary file could go', async () => {
    const dir = join(root, 'fmt-planted')
    mkdirSync(dir)
    writeFileSync(join(dir, 'board.json'), compact)
    writeFileSync(join(dir, 'victim.txt'), 'keep me')
    // The names are random, so plant links for the ones a careless writer would use.
    for (const name of ['.board.json.tmp', `.board.json.${process.pid}.tmp`]) symlinkSync('victim.txt', join(dir, name))
    expect((await node(['fmt', 'board.json'], dir)).code).toBe(0)
    expect(readFileSync(join(dir, 'victim.txt'), 'utf8')).toBe('keep me')
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(pretty)
  })

  it('fixes IDs in place as the source does, without building code with Function', async () => {
    const dir = join(root, 'fmt-fix')
    mkdirSync(dir)
    const broken = baseBoard()
    broken.components.push({ id: 'Fraud Check', label: 'Fraud check', summary: 'Checks the order.', source: { kind: 'agent-explanation' } })
    broken.relationships.push({
      from: 'api',
      to: 'Fraud Check',
      kind: 'calls',
      label: 'check',
      explanation: 'The API asks for a check.',
      source: { kind: 'agent-explanation' },
    })
    const text = JSON.stringify(broken)
    writeFileSync(join(dir, 'board.json'), text)
    const files = new Map([['board.json', text]])
    const local = runAnatomy(['fmt', '--fix', 'board.json'], memoryIo(files))
    const bundled = await node(['fmt', '--fix', 'board.json'], dir, ['--import', functionTrap(false)])
    expect(local.code, local.stdout).toBe(0)
    expect(bundled).toEqual({ code: 0, stdout: local.stdout, stderr: 'Function calls: 0\n' })
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(files.get('board.json'))
    expect(readdirSync(dir)).toEqual(['board.json'])
  })
})

describe('apply in the bundled tool', () => {
  const board = baseBoard()
  const pretty = `${JSON.stringify(board, null, 2)}\n`
  const patch = JSON.stringify([
    { op: 'test', path: '/revision', value: 3 },
    { op: 'replace', path: '/components/payment/summary', value: 'Charges the card and retries twice.' },
  ])

  /** Runs the bundled tool with `input` on stdin. */
  function piped(args: string[], cwd: string, input: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [tool, ...args], { cwd })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (d) => (stdout += d))
      child.stderr.on('data', (d) => (stderr += d))
      child.on('close', (code) => resolve({ code, stdout, stderr }))
      // The tool stops reading at the limit, so a huge input meets a closed pipe.
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    })
  }

  function folder(name: string, text = pretty): string {
    const dir = join(root, name)
    mkdirSync(dir)
    writeFileSync(join(dir, 'board.json'), text)
    return dir
  }

  it('writes the new board and board.prev.json, reading the patch from stdin, and leaves no temporary file', async () => {
    const dir = folder('apply-stdin')
    const result = await piped(['apply', '-', '--board', 'board.json'], dir, patch)
    expect(result).toEqual({ code: 0, stdout: 'board.json: applied, revision 3 to 4\n~ components/payment.summary\n', stderr: '' })
    expect(readdirSync(dir).sort()).toEqual(['board.json', 'board.prev.json'])
    expect(readFileSync(join(dir, 'board.prev.json'), 'utf8')).toBe(pretty)
    expect(JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8')).revision).toBe(4)
    expect((await node(['fmt', 'board.json'], dir)).stdout).toBe('board.json: already formatted, valid, revision 4\n')
  })

  it('reads patch.json next to the board by default and gives the same output as the source', async () => {
    const dir = folder('apply-file')
    writeFileSync(join(dir, 'patch.json'), patch)
    const files = new Map([
      ['board.json', pretty],
      ['patch.json', patch],
    ])
    const local = runAnatomy(['apply', '--board', 'board.json'], memoryIo(files))
    expect(await node(['apply', '--board', 'board.json'], dir)).toEqual({ code: local.code, stdout: local.stdout, stderr: local.stderr })
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(files.get('board.json'))
  })

  it('changes nothing when the patch is wrong, and exits with 1', async () => {
    const dir = folder('apply-wrong')
    const result = await piped(['apply', '-', '--board', 'board.json', '--base', '2'], dir, patch)
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('stale-revision')
    expect(readdirSync(dir)).toEqual(['board.json'])
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(pretty)
  })

  it('keeps the permissions of the board and writes the old board with the usual ones', async () => {
    const dir = folder('apply-mode')
    chmodSync(join(dir, 'board.json'), 0o640)
    expect((await piped(['apply', '-', '--board', 'board.json'], dir, patch)).code).toBe(0)
    expect(statSync(join(dir, 'board.json')).mode & 0o777).toBe(0o640)
    expect(statSync(join(dir, 'board.prev.json')).mode & 0o200).not.toBe(0)
  })

  it('does not write a dry run', async () => {
    const dir = folder('apply-dry')
    const result = await piped(['apply', '-', '--board', 'board.json', '--dry-run'], dir, patch)
    expect(result.stdout).toContain('dry run, nothing written')
    expect(readdirSync(dir)).toEqual(['board.json'])
  })

  it('leaves a read-only board alone, and a link to a file outside its folder', async () => {
    const dir = folder('apply-read-only')
    chmodSync(join(dir, 'board.json'), 0o444)
    const locked = await piped(['apply', '-', '--board', 'board.json'], dir, patch)
    expect(locked).toEqual({ code: 2, stdout: '', stderr: 'Cannot write board.json: it is read-only. It is unchanged.\n' })
    expect(readFileSync(join(dir, 'board.json'), 'utf8')).toBe(pretty)

    const outer = join(root, 'apply-link')
    mkdirSync(join(outer, 'project'), { recursive: true })
    writeFileSync(join(outer, 'elsewhere.json'), pretty)
    symlinkSync(join('..', 'elsewhere.json'), join(outer, 'project', 'board.json'))
    const linked = await piped(['apply', '-', '--board', 'board.json'], join(outer, 'project'), patch)
    expect(linked.code).toBe(2)
    expect(linked.stderr).toContain('it is a link to a file outside its folder')
    expect(readFileSync(join(outer, 'elsewhere.json'), 'utf8')).toBe(pretty)
  })

  it('never follows a link planted where board.prev.json goes', async () => {
    const dir = folder('apply-planted')
    writeFileSync(join(dir, 'victim.txt'), 'keep me')
    symlinkSync('victim.txt', join(dir, 'board.prev.json'))
    // The link points into the same folder, so the tool writes through it to its target, as for the board.
    expect((await piped(['apply', '-', '--board', 'board.json'], dir, patch)).code).toBe(0)
    expect(lstatSync(join(dir, 'board.prev.json')).isSymbolicLink()).toBe(true)
    const outer = join(root, 'apply-planted-out')
    mkdirSync(join(outer, 'project'), { recursive: true })
    writeFileSync(join(outer, 'victim.txt'), 'keep me')
    writeFileSync(join(outer, 'project', 'board.json'), pretty)
    symlinkSync(join('..', 'victim.txt'), join(outer, 'project', 'board.prev.json'))
    expect((await piped(['apply', '-', '--board', 'board.json'], join(outer, 'project'), patch)).code).toBe(2)
    expect(readFileSync(join(outer, 'victim.txt'), 'utf8')).toBe('keep me')
    expect(readFileSync(join(outer, 'project', 'board.json'), 'utf8')).toBe(pretty)
  })

  it('refuses a patch that is a folder, and a patch that never ends is cut at the limit', async () => {
    const dir = folder('apply-refuse')
    mkdirSync(join(dir, 'patch.json'))
    expect((await node(['apply', '--board', 'board.json'], dir)).stderr).toBe('Cannot read patch.json: it is a folder.\n')
    const huge = await piped(['apply', '-', '--board', 'board.json'], dir, `[{"op":"replace","path":"/goal","value":"${'x'.repeat(2_000_000)}"}]`)
    expect(huge.code).toBe(1)
    expect(huge.stdout).toContain('too-big')
  })

  it('never builds code with Function while it applies a patch', async () => {
    const dir = folder('apply-function')
    writeFileSync(join(dir, 'patch.json'), patch)
    const result = await node(['apply', '--board', 'board.json'], dir, ['--import', functionTrap(false)])
    expect(result.stderr).toBe('Function calls: 0\n')
    expect(result.code).toBe(0)
  })
})

describe('keepScript', () => {
  it('replaces an older Anatomy script and keeps a script the user took over', () => {
    expect(keepScript(script, script)).toBe(true)
    expect(keepScript(`${SCRIPT_MARK}\nold code`, script)).toBe(false)
    expect(keepScript('// my own version\ncode', script)).toBe(true)
  })
})
