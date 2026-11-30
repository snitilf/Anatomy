import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { BoardProblem } from '../board/validate'
import { Notices } from './Notices'
import { AppStoreContext, createAppStore } from './store'

function shown(errors: BoardProblem[], omitted?: number, fileName = 'shop/.anatomy/board.json') {
  const api = createAppStore()
  api.dispatch({ type: 'openFailed', fileName, errors, ...(omitted === undefined ? {} : { omitted }) })
  render(
    <AppStoreContext.Provider value={api}>
      <Notices />
    </AppStoreContext.Provider>,
  )
  return screen.getByRole('alert')
}

const problem = (i: number): BoardProblem => ({ path: `components[${i}].label`, code: 'empty', message: 'must not be empty' })

describe('the board error notice', () => {
  it('counts one problem and many', () => {
    expect(shown([problem(0)]).textContent).toContain('1 problem')
  })

  it('counts the real problems and leaves out the line that counts the rest', () => {
    const errors = [
      ...Array.from({ length: 25 }, (_, i) => problem(i)),
      { path: '', code: 'more-problems', message: '16 more problems are not shown.' } as const,
    ]
    const panel = shown(errors, 16)
    expect(screen.getByText('41 problems')).toBeTruthy()
    expect(panel.textContent).not.toContain('26 problems')
    expect(panel.textContent).toContain('16 more problems are not shown.')
  })

  it('counts only the ones it lists when the total is not known', () => {
    const errors = [
      ...Array.from({ length: 25 }, (_, i) => problem(i)),
      { path: '', code: 'more-problems', message: '3 more problems are not shown.' } as const,
    ]
    shown(errors)
    expect(screen.getByText('25 problems')).toBeTruthy()
  })

  it('lets the file name break after a slash', () => {
    const panel = shown([problem(0)])
    expect(panel.querySelectorAll('wbr').length).toBe(2)
    expect(panel.querySelector('h2')?.textContent).toBe('shop/.anatomy/board.json was not opened')
  })
})
