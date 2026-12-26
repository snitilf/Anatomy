import { beforeAll, describe, expect, it, vi } from 'vitest'
import { listenForOnePress } from './onePress'

beforeAll(() => listenForOnePress())

/** A click of a mouse, the `detail`th of its run, and whether it reached the element. */
function click(target: Element, detail: number) {
  const reached = vi.fn()
  target.addEventListener('click', reached, { once: true })
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
  target.removeEventListener('click', reached)
  return reached.mock.calls.length === 1
}

describe('the second press of a double click', () => {
  const page = () => {
    document.body.innerHTML = `
      <div class="react-flow__node" id="card"><span id="name">A</span><span id="sum">B</span></div>
      <div class="react-flow__node" id="next"></div>
      <div id="pane"></div>
      <aside id="sidebar"><p id="words">words</p></aside>`
    return (id: string) => document.getElementById(id)!
  }

  it('does nothing when the panel or the empty map has come under the pointer in place of the thing', () => {
    const $ = page()
    for (const under of ['words', 'pane', 'next']) {
      expect(click($('name'), 1)).toBe(true)
      expect(click($(under), 2), under).toBe(false)
    }
  })

  it('counts on the same thing, on the empty map, and in the panel', () => {
    const $ = page()
    for (const [first, second] of [
      ['name', 'sum'],
      ['pane', 'pane'],
      ['words', 'words'],
    ] as const) {
      expect(click($(first), 1)).toBe(true)
      expect(click($(second), 2), second).toBe(true)
    }
  })
})
