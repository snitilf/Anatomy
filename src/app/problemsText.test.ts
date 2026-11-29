import { describe, expect, it } from 'vitest'
import type { BoardProblem } from '../board/validate'
import { problemsForAgent } from './problemsText'

const problems: BoardProblem[] = [
  { path: 'goal', code: 'missing', message: 'Invalid input: expected string, received undefined', hint: 'The field is missing.' },
  { path: 'relationships[2].to', code: 'unknown-component', message: 'Relationship "r" points to "dbb", which is not a component on this board.', hint: 'Did you mean "db"?' },
  { path: '', code: 'not-json', message: 'The file is not valid JSON: Unexpected end of JSON input' },
]

describe('problemsForAgent', () => {
  it('names the file, counts the problems, and gives each one with its path, message, and hint', () => {
    const text = problemsForAgent({ fileName: 'board.json', errors: problems })
    expect(text).toBe(
      [
        'Anatomy did not open board.json. It has 3 problems:',
        '',
        '1. goal: Invalid input: expected string, received undefined The field is missing.',
        '2. relationships[2].to: Relationship "r" points to "dbb", which is not a component on this board. Did you mean "db"?',
        '3. The file is not valid JSON: Unexpected end of JSON input',
        '',
        'Fix them in the file, then open it again.',
      ].join('\n'),
    )
  })

  it('says problem, not problems, for one', () => {
    const text = problemsForAgent({ fileName: 'board.json', errors: [problems[1]!] })
    expect(text.split('\n')[0]).toBe('Anatomy did not open board.json. It has 1 problem:')
  })

  it('names the watched folder and says the board reopens on save, when the board is the folder board', () => {
    const text = problemsForAgent({ fileName: 'shop/.anatomy/board.json', errors: problems, folder: 'shop' })
    expect(text.split('\n')[0]).toBe('Anatomy did not open .anatomy/board.json in the watched folder "shop". It has 3 problems:')
    expect(text.split('\n').at(-1)).toBe('Fix them in that file and save it. Anatomy opens the board again by itself.')
  })

  it('does not name a folder for a file that is not the folder board', () => {
    const text = problemsForAgent({ fileName: 'other.json', errors: problems, folder: 'shop' })
    expect(text).not.toContain('shop')
    expect(text).toContain('then open it again')
  })

  it('keeps every path and long text whole, and a line that counts the problems left out', () => {
    const path = `scenarios[12].steps[40].highlight[29]`
    const long = 'x'.repeat(300)
    const text = problemsForAgent({
      fileName: 'board.json',
      errors: [
        { path, message: long },
        { path: 'goal', message: 'Missing.' },
        { path: '', code: 'more-problems', message: '16 more problems are not shown.' },
      ],
    })
    expect(text).toContain(`1. ${path}: ${long}`)
    expect(text).toContain('16 more problems are not shown.')
    expect(text).not.toMatch(/^\d+\. 16 more/m)
    expect(text.split('\n')[0]).toBe('Anatomy did not open board.json. Here are the first 2 problems:')
  })

  it('has no em dash and no trailing space', () => {
    const text = problemsForAgent({ fileName: 'a.json', errors: problems })
    expect(text).not.toContain('—')
    expect(text).not.toMatch(/ $/m)
  })
})
