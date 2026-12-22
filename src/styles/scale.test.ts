import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { filesUnder, parse, type Declaration } from '../../scripts/lib/css.ts'

/*
 * One scale holds the room between things, and one set of tokens holds how things move. The jobs of both are written
 * beside the tokens in tokens.css.
 */
const files = filesUnder(['src'])
const tokens = readFileSync('src/styles/tokens.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const declarations = files.filter((path) => path.endsWith('.css')).flatMap((path) => parse(path, readFileSync(path, 'utf8')))
const at = (d: Declaration) => `${d.path}:${d.line} ${d.property}: ${d.value}`

/** A property that puts room between things or places a thing, and a custom property that a rule reads into one. */
const ROOM =
  /^(?:(?:padding|margin|scroll-padding|scroll-margin|inset)(?:-.+)?|(?:row-|column-)?gap|top|right|bottom|left|translate|--.*(?:pad|gap|bleed|indent).*)$/

/** The raw lengths of a value that are too large to be an optical correction: more than 3px either way. */
const raw = (value: string) =>
  [...value.matchAll(/(\d*\.?\d+)(px|rem)\b/g)].filter(([, n, unit]) => Number(n) > (unit === 'px' ? 3 : 0)).map(([length]) => length)

describe('the spacing scale', () => {
  it('has one step for each job: 4, 8, 12, 16, 24, 32 and 48', () => {
    expect([...tokens.matchAll(/--space-(\d+):\s*([^;]+);/g)].map(([, n, value]) => [Number(n), value])).toEqual(
      [1, 2, 3, 4, 6, 8, 12].map((n) => [n, `${n * 4}px`]),
    )
  })

  it('takes every space from the scale in a style sheet: only an optical correction of 3px or less is a number', () => {
    expect(declarations.filter((d) => ROOM.test(d.property) && raw(d.value).length > 0).map(at)).toEqual([])
  })

  it('takes every space from the scale in a style that a component writes', () => {
    const found = files
      .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
      .flatMap((path) =>
        [...readFileSync(path, 'utf8').matchAll(/\b(?:padding|margin|gap)[A-Za-z]*:\s*(?:(['"`])(.*?)\1|(\d+)\b)/g)]
          .filter(([, , text, number]) => (number === undefined ? raw(text!).length > 0 : Number(number) > 3))
          .map(([style]) => `${path}: ${style}`),
      )
    expect(found).toEqual([])
  })

  it('reads a raw length in a sum, a negative one and a shorthand, and passes a correction', () => {
    expect(raw('calc(var(--space-6) + 104px)')).toEqual(['104px'])
    expect(raw('-8px 0 0 var(--space-2)')).toEqual(['8px'])
    expect(raw('calc(var(--space-1) + 2px) 3px')).toEqual([])
    expect(['padding-inline', 'column-gap', '--bleed', '--lead-gap'].filter((name) => ROOM.test(name))).toHaveLength(4)
    expect(['width', 'border-top', 'background'].filter((name) => ROOM.test(name))).toEqual([])
  })
})

/** A time or a curve written as itself. What a `var()` names is a token's, and `0s` is no time at all. */
function ownMotion(value: string) {
  const bare = value.replace(/var\(--[a-z0-9-]+\)/g, '')
  const times = [...bare.matchAll(/(?<![-\w.])(\d*\.?\d+)m?s\b/g)].filter(([, n]) => Number(n) !== 0).map(([time]) => time)
  return [...times, ...(bare.match(/(?<![-\w])(?:linear|ease(?:-in)?(?:-out)?|step-start|step-end)(?![-\w(])|(?:cubic-bezier|steps|linear)\(/g) ?? [])]
}

/** A time or a curve that a script writes as itself where something moves. */
const MOVED_BY_HAND = /\b(?:duration|delay):\s*(?:0?\.)?[1-9]|\beasing:\s*['"`]|\.animate\([^;]*?\]\s*,\s*\d/g
/** A motion token that is read, not defined. */
const READ = /--(?:dur|ease|press)(?:-[a-z0-9]+)*(?![a-z0-9-]|\s*:)/g
const sources = files.filter((path) => /\.(?:css|tsx?)$/.test(path) && !/\.test\.tsx?$/.test(path))

describe('motion', () => {
  const MOVES = /^(?:transition|animation)(?:-.+)?$/

  it('takes every duration and every curve in a style sheet from a token', () => {
    const found = declarations.filter(
      (d) => d.path !== 'src/styles/tokens.css' && (MOVES.test(d.property) || d.property.startsWith('--')) && ownMotion(d.value).length > 0,
    )
    expect(found.map(at)).toEqual([])
  })

  it('reads no motion token that tokens.css does not define', () => {
    const defined = new Set([...tokens.matchAll(/(--(?:dur|ease|press)(?:-[a-z0-9]+)*)\s*:/g)].map(([, name]) => name))
    const found = sources.flatMap((path) =>
      (readFileSync(path, 'utf8').match(READ) ?? []).filter((name) => !defined.has(name)).map((name) => `${path}: ${name}`),
    )
    expect(found).toEqual([])
  })

  it('takes the times and curves of a script that moves something from motion.ts or drawTiming.ts', () => {
    const found = sources
      .filter((path) => /^src\/(?:app|canvas|inspector)\/.*\.tsx?$/.test(path) && !/\/(?:motion|drawTiming)\.ts$/.test(path))
      .flatMap((path) => (readFileSync(path, 'utf8').match(MOVED_BY_HAND) ?? []).map((call) => `${path}: ${call}`))
    expect(found).toEqual([])
  })

  it('reads a time and a curve that a script writes as themselves, and passes a named one and no time', () => {
    const read = (code: string) => (code.match(MOVED_BY_HAND) ?? []).length
    expect([read('{ duration: 180 }'), read("{ easing: 'ease-out' }"), read('el.animate([{ opacity: 0 }], 90)')]).toEqual([1, 1, 1])
    expect([read('{ duration: 0 }'), read('{ duration: DUR.base, easing: EASE_OUT }'), read('el.animate([frame], timing)')]).toEqual([0, 0, 0])
    expect('var(--dur-quick) --press-icon --dur-gone: 1ms'.match(READ)).toEqual(['--dur-quick', '--press-icon'])
  })

  it('reads a duration and a curve written as themselves, and passes a token and no time', () => {
    expect(ownMotion('opacity 120ms var(--ease-out), transform .2s linear')).toEqual(['120ms', '.2s', 'linear'])
    expect(ownMotion('color var(--dur-quick) cubic-bezier(0.2, 0, 0, 1)')).toEqual(['cubic-bezier('])
    expect(ownMotion('transform var(--dur-long) var(--ease-out), visibility 0s var(--dur-long)')).toEqual([])
    expect(ownMotion('none')).toEqual([])
  })
})
