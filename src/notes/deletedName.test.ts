import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MARK_WORDS } from '../layer/markWords'
import { deletedMessage } from './deletedName'

describe('deletedMessage', () => {
  it('names every kind of the layer of the user', () => {
    expect(deletedMessage({ type: 'link' })).toBe('Link deleted')
    expect(deletedMessage({ type: 'proposal' })).toBe('Part deleted')
    expect(deletedMessage({ type: 'note' })).toBe('Note deleted')
    expect(deletedMessage({ type: 'question' })).toBe('Question deleted')
  })

  it('names every kind of mark', () => {
    const expected = {
      stroke: 'Drawing deleted',
      rect: 'Rectangle deleted',
      ellipse: 'Ellipse deleted',
      arrow: 'Arrow deleted',
      text: 'Text deleted',
      sticky: 'Sticky note deleted',
    }
    expect(Object.keys(MARK_WORDS).sort()).toEqual(Object.keys(expected).sort())
    for (const [kind, message] of Object.entries(expected)) {
      expect(deletedMessage({ type: 'mark', kind: kind as keyof typeof expected })).toBe(message)
    }
  })
})

describe('the toast of every delete', () => {
  // A toast that spells its own `... deleted` drifts from the others. Every delete names its kind through deletedMessage.
  it('comes from deletedMessage in every file of the app', () => {
    const root = join(process.cwd(), 'src')
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    const spelled = files.filter((f) => /deletedToast\(\s*[`'"][^`'"]* deleted[`'"]/.test(readFileSync(join(root, f), 'utf8')))
    expect(spelled).toEqual([])
  })
})
