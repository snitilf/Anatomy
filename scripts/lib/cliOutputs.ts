// What the `anatomy` tool prints in typical and worst cases. `npm run tokens` shows the sizes, and
// src/app/tokenBudget.test.ts holds them to tokens.baseline.json, because an agent reads every line of it.
import { runAnatomy } from '../../src/cli/anatomy.ts'
import { CORPUS, memoryIo, runCase } from '../../src/cli/corpus.ts'
import type { TextKind } from './estimate.ts'

export interface CliOutput {
  name: string
  text: string
  kind: TextKind
}

function corpus(name: string, args: string[] = ['validate']): string {
  const found = CORPUS.find((c) => c.name === name)
  if (!found) throw new Error(`No corpus case named "${name}".`)
  const result = runCase(found, args)
  return result.stdout + result.stderr
}

/** `examples` maps a file name to the text of a bundled example board. */
/** The output of `apply` on the corpus base board, for a patch that works and a patch that does not. */
function applied(patch: unknown[], args: string[] = []): string {
  const found = CORPUS.find((c) => c.name === 'base board')
  if (!found) throw new Error('No base board in the corpus.')
  const files = new Map([['.anatomy/board.json', found.text]])
  return runAnatomy(['apply', '-', ...args], memoryIo(files, undefined, JSON.stringify(patch))).stdout
}

/** The output of `fmt --fix` on the corpus base board with a part ID of the wrong form and a connection with no ID. */
function fixed(): string {
  const found = CORPUS.find((c) => c.name === 'base board')
  if (!found) throw new Error('No base board in the corpus.')
  const board = JSON.parse(found.text) as { components: unknown[]; relationships: unknown[] }
  const source = { kind: 'agent-proposal' }
  board.components.push({ id: 'Fraud Check', label: 'Fraud check', summary: 'Scores each order before it is charged.', source })
  board.relationships.push({ from: 'api', to: 'Fraud Check', kind: 'calls', label: 'score', explanation: 'The API asks for a score first.', source })
  return runAnatomy(['fmt', '--fix'], memoryIo(new Map([['.anatomy/board.json', JSON.stringify(board)]]))).stdout
}

/** The output of a read command on the corpus case `name`, with the example feedback when it has one. */
function read(name: string, args: string[]): string {
  const found = CORPUS.find((c) => c.name === name)
  if (!found) throw new Error(`No corpus case named "${name}".`)
  return runCase(found, args).stdout
}

/** The output of `stale` on the corpus base board, for a few changed paths of which one is cited. */
function stale(): string {
  const found = CORPUS.find((c) => c.name === 'base board')
  if (!found) throw new Error('No base board in the corpus.')
  const files = new Map([['.anatomy/board.json', found.text]])
  return runAnatomy(['stale'], memoryIo(files, undefined, 'docs/shop.md\nsrc/api/order.ts\nREADME.md\n')).stdout
}

/** The texts the bundled tool carries: the authoring guide and the field list. */
export interface CliTexts {
  guide: string
  fields: string
}

export function cliOutputs(examples: Record<string, string>, texts: CliTexts): CliOutput[] {
  const [firstName, firstText] = Object.entries(examples).sort(([a], [b]) => a.localeCompare(b))[0] ?? []
  if (firstName === undefined || firstText === undefined) throw new Error('No example boards.')
  const valid = runAnatomy(['validate', firstName], memoryIo(new Map([[firstName, firstText]])))
  const exampleFiles = () => new Map([[firstName, firstText]])
  return [
    { name: 'anatomy help', text: runAnatomy(['help'], memoryIo(new Map())).stdout, kind: 'prose' },
    { name: 'anatomy topic', text: runAnatomy(['topic'], { ...memoryIo(new Map()), guide: () => texts.guide }).stdout, kind: 'prose' },
    { name: 'anatomy schema', text: runAnatomy(['schema'], { ...memoryIo(new Map()), schemaSheet: () => texts.fields }).stdout, kind: 'prose' },
    { name: 'anatomy validate, valid example', text: valid.stdout, kind: 'prose' },
    { name: 'anatomy validate, one broken reference', text: corpus('relationship to a misspelled component'), kind: 'prose' },
    { name: 'anatomy validate, four faults', text: corpus('several faults at once'), kind: 'prose' },
    { name: 'anatomy validate, five feedback warnings', text: corpus('feedback partly answered, revision not raised'), kind: 'prose' },
    { name: 'anatomy validate, over 25 errors', text: corpus('more problems than the report shows'), kind: 'prose' },
    { name: 'anatomy validate --json, over 25 errors', text: corpus('more problems than the report shows', ['validate', '--json']), kind: 'json' },
    {
      name: 'anatomy apply, three changes',
      text: applied([
        { op: 'replace', path: '/components/payment/summary', value: 'Charges the card and retries twice.' },
        {
          op: 'add',
          path: '/relationships',
          value: { id: 'api-to-queue', from: 'api', to: 'warehouse', kind: 'calls', label: 'jobs', source: { kind: 'agent-explanation' } },
        },
        { op: 'remove', path: '/relationships/api-to-database' },
      ]),
      kind: 'prose',
    },
    {
      name: 'anatomy apply, a removed part that is still used',
      text: applied([{ op: 'remove', path: '/components/payment' }]),
      kind: 'prose',
    },
    {
      name: 'anatomy apply, two added parts with no ID',
      text: applied([
        {
          op: 'add',
          path: '/components',
          value: { label: 'Fraud check', summary: 'Scores each order before it is charged.', source: { kind: 'agent-proposal' } },
        },
        {
          op: 'add',
          path: '/relationships',
          value: {
            from: 'api',
            to: 'payment',
            kind: 'calls',
            label: 'score',
            explanation: 'The API asks for a score first.',
            source: { kind: 'agent-proposal' },
          },
        },
      ]),
      kind: 'prose',
    },
    { name: 'anatomy id, a taken slug', text: read('base board', ['id', 'Checkout page']), kind: 'prose' },
    { name: 'anatomy fmt --bump', text: read('base board', ['fmt', '--bump']), kind: 'prose' },
    { name: 'anatomy fmt --fix, one ID of the wrong form and one missing', text: fixed(), kind: 'prose' },
    {
      name: 'anatomy validate, no explanations and a revision that did not rise',
      text: corpus('connections with no explanation') + corpus('revision not above the last version'),
      kind: 'prose',
    },
    { name: 'anatomy feedback, three items', text: read('feedback not answered yet', ['feedback']), kind: 'prose' },
    { name: 'anatomy feedback --json, three items', text: read('feedback not answered yet', ['feedback', '--json']), kind: 'json' },
    { name: 'anatomy outline, corpus board', text: read('base board', ['outline']), kind: 'prose' },
    { name: 'anatomy outline, example board', text: runAnatomy(['outline', '--board', firstName], memoryIo(exampleFiles())).stdout, kind: 'prose' },
    { name: 'anatomy stale, one part', text: stale(), kind: 'prose' },
    { name: 'anatomy show, two parts', text: read('base board', ['show', 'payment', 'api-to-payment']), kind: 'prose' },
  ]
}
