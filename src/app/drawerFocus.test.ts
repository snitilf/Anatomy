import { afterEach, describe, expect, it } from 'vitest'
import { enterDrawer, forgetOpener, leaveDrawer } from './drawerFocus'

const page = (card: boolean) => {
  document.body.innerHTML = `
    <button id="toggle" aria-controls="sidebar">Show sidebar</button>
    <button id="other">Other</button>
    ${card ? '<div id="card" class="react-flow__node selected" tabindex="0"></div>' : ''}
    <aside data-drawer><h2 tabindex="-1">Title</h2><button id="inside">Inside</button></aside>`
  return (id: string) => document.getElementById(id)!
}

describe('where focus goes when the drawer closes', () => {
  afterEach(() => {
    forgetOpener()
    document.body.innerHTML = ''
  })

  it('back to the control that opened it', () => {
    const el = page(true)
    el('other').focus()
    enterDrawer()
    el('inside').focus()
    leaveDrawer()
    expect(el('other')).toHaveFocus()
  })

  it('to the selected card once the opener is forgotten, as after a part was picked', () => {
    const el = page(true)
    el('other').focus()
    enterDrawer()
    forgetOpener()
    el('inside').focus()
    leaveDrawer()
    expect(el('card')).toHaveFocus()
  })

  it('to the toggle when there is no opener and no selected card', () => {
    const el = page(false)
    el('inside').focus()
    leaveDrawer()
    expect(el('toggle')).toHaveFocus()
  })

  it('leaves focus alone when it is not inside the drawer', () => {
    const el = page(true)
    el('other').focus()
    leaveDrawer()
    expect(el('other')).toHaveFocus()
  })
})
