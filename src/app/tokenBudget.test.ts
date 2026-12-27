import { describe, expect, it } from 'vitest'
import baselineText from '../../tokens.baseline.json?raw'
import guideText from '../../docs/authoring-guide.md?raw'
import skillText from '../../skills/anatomy/SKILL.md?raw'
import fieldsText from '../../schema/board.v1.fields.txt?raw'
import { cliOutputs } from '../../scripts/lib/cliOutputs.ts'
import { estimateTokens } from '../../scripts/lib/estimate.ts'
import { splitGuide } from '../cli/topics'
import { agentReadme } from './agentReadme'

// The skill, the README, and the topics are what an agent reads before it works, and it reads every line the anatomy
// tool prints, so their sizes are a budget.
// To let it grow on purpose, edit tokens.baseline.json in the same change and say why.
// Run `npm run tokens` to see the numbers.

interface Size {
  characters: number
  tokens: number
}

interface Baseline {
  readme: Size
  hardCap: Size
  allowedGrowth: number
  /** One entry per output in scripts/lib/cliOutputs.ts. */
  cli: Record<string, Size>
  cliHardCap: Size
  skill: Size
  skillHardCap: Size
  /** One entry per topic in src/cli/topics.ts. */
  topics: Record<string, Size>
  topicHardCap: Size
  /** The most tokens an agent may read before a first map, and before a change to a map. */
  readingPathCap: { firstMap: number; update: number }
}

const baseline = JSON.parse(baselineText) as Baseline
const readme = agentReadme()
const characters = readme.length
const tokens = estimateTokens(readme, 'prose')

describe('the agent README size', () => {
  it('stays within the allowed growth over the baseline', () => {
    const growth = 1 + baseline.allowedGrowth
    expect(characters, 'characters over baseline; edit tokens.baseline.json if the growth is intended').toBeLessThanOrEqual(
      Math.floor(baseline.readme.characters * growth),
    )
    expect(tokens, 'estimated tokens over baseline; edit tokens.baseline.json if the growth is intended').toBeLessThanOrEqual(
      Math.floor(baseline.readme.tokens * growth),
    )
  })

  it('is not far below the baseline, so the baseline ratchets down on purpose', () => {
    const floor = 1 - baseline.allowedGrowth
    expect(characters, 'README shrank; lower the baseline in tokens.baseline.json').toBeGreaterThanOrEqual(Math.ceil(baseline.readme.characters * floor))
    expect(tokens, 'README shrank; lower the baseline in tokens.baseline.json').toBeGreaterThanOrEqual(Math.ceil(baseline.readme.tokens * floor))
  })

  it('stays under the hard cap', () => {
    expect(characters).toBeLessThanOrEqual(baseline.hardCap.characters)
    expect(tokens).toBeLessThanOrEqual(baseline.hardCap.tokens)
  })

  it('has a baseline below the hard cap', () => {
    expect(baseline.readme.characters).toBeLessThanOrEqual(baseline.hardCap.characters)
    expect(baseline.readme.tokens).toBeLessThanOrEqual(baseline.hardCap.tokens)
  })
})

const examples = Object.fromEntries(
  Object.entries(import.meta.glob('../examples/*.board.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).map(
    ([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text],
  ),
)
const outputs = cliOutputs(examples, { guide: guideText, fields: fieldsText }).map((o) => ({
  name: o.name,
  characters: o.text.length,
  tokens: estimateTokens(o.text, o.kind),
}))

describe('the anatomy tool output size', () => {
  it('has a baseline for every measured output, and no stale ones', () => {
    expect(Object.keys(baseline.cli).sort()).toEqual(outputs.map((o) => o.name).sort())
  })

  it.each(outputs.map((o) => [o.name, o] as const))('keeps "%s" within 5 percent of its baseline and under the hard cap', (name, output) => {
    const base = baseline.cli[name]!
    expect(output.characters, 'output grew; edit tokens.baseline.json if the growth is intended').toBeLessThanOrEqual(
      Math.floor(base.characters * (1 + baseline.allowedGrowth)),
    )
    expect(output.characters, 'output shrank; lower the baseline in tokens.baseline.json').toBeGreaterThanOrEqual(
      Math.ceil(base.characters * (1 - baseline.allowedGrowth)),
    )
    expect(output.characters).toBeLessThanOrEqual(baseline.cliHardCap.characters)
    expect(output.tokens).toBeLessThanOrEqual(baseline.cliHardCap.tokens)
  })
})

const prose = (text: string) => ({ characters: text.length, tokens: estimateTokens(text, 'prose') })
const topics = splitGuide(guideText).map((topic) => ({ name: topic.name, ...prose(topic.text) }))
const skill = prose(skillText)

/** The same rule as for the README: close to the baseline on both sides, and under a hard cap. */
function holds(size: Size, base: Size, cap: Size): void {
  for (const unit of ['characters', 'tokens'] as const) {
    expect(size[unit], `${unit} grew; edit tokens.baseline.json if the growth is intended`).toBeLessThanOrEqual(
      Math.floor(base[unit] * (1 + baseline.allowedGrowth)),
    )
    expect(size[unit], `${unit} shrank; lower the baseline in tokens.baseline.json`).toBeGreaterThanOrEqual(
      Math.ceil(base[unit] * (1 - baseline.allowedGrowth)),
    )
    expect(size[unit]).toBeLessThanOrEqual(cap[unit])
    expect(base[unit]).toBeLessThanOrEqual(cap[unit])
  }
}

describe('the size of the skill and of each topic', () => {
  it('keeps SKILL.md within 5 percent of its baseline and under the hard cap', () => {
    holds(skill, baseline.skill, baseline.skillHardCap)
  })

  it('has a baseline for every topic, and no stale ones', () => {
    expect(Object.keys(baseline.topics).sort()).toEqual(topics.map((t) => t.name).sort())
  })

  it.each(topics.map((t) => [t.name, t] as const))('keeps the topic "%s" within 5 percent of its baseline and under the hard cap', (name, topic) => {
    holds(topic, baseline.topics[name]!, baseline.topicHardCap)
  })
})

// What an agent reads before it can work, each file or output once.
describe('the reading paths of an agent', () => {
  const read = (names: string[]) => names.reduce((sum, name) => sum + topics.find((t) => t.name === name)!.tokens, skill.tokens + tokens)
  const schema = outputs.find((o) => o.name === 'anatomy schema')!.tokens
  const startHere = readme.split('## Start here')[1]!.split('\n## ')[0]!
  const bullets = startHere.split('\n').filter((line) => line.startsWith('- '))

  it('keeps a first map under its cap: SKILL.md, the README, ask, writing, and `anatomy schema`', () => {
    expect(read(['ask', 'writing']) + schema).toBeLessThanOrEqual(baseline.readingPathCap.firstMap)
  })

  it('keeps a change to a map under its cap: SKILL.md, the README, and revise', () => {
    expect(read(['revise'])).toBeLessThanOrEqual(baseline.readingPathCap.update)
  })

  it('counts the same topics that the README sends an agent to, and no other', () => {
    const named = (line: string) => [...line.matchAll(/`(?:\.anatomy\/guide\/)?([a-z-]+)(?:\.md)?`/g)].map((m) => m[1]!)
    const all = topics.map((t) => t.name)
    expect(bullets).toHaveLength(2)
    expect(named(bullets[0]!).filter((n) => all.includes(n))).toEqual(['ask', 'writing'])
    expect(named(bullets[1]!).filter((n) => all.includes(n))).toEqual(['revise'])
    expect(startHere).not.toContain('board.schema.json')
  })
})
