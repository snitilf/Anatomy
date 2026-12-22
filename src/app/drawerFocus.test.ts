import { afterEach, describe, expect, it } from 'vitest'
import { enterDrawer, focusInstead, forgetOpener, leaveDrawer, selectQuietly, takeQuiet } from './drawerFocus'
import { leaveNotice } from './noticeFocus'
import { stubMatchMedia } from '../test/matchMedia'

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

  it('to the map once the opener is forgotten, as after a part was picked, and never to a card', () => {
    const el = page(true)
    document.body.insertAdjacentHTML('beforeend', '<div id="map" data-map-focus tabindex="-1"></div>')
    el('other').focus()
    enterDrawer()
    forgetOpener()
    el('inside').focus()
    leaveDrawer()
    expect(el('map')).toHaveFocus()
  })

  it('to the toggle when there is no opener and no map', () => {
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

  describe('a quiet selection', () => {
    const real = window.matchMedia
    afterEach(() => {
      window.matchMedia = real
    })
    const layout = (mid: boolean) => {
      window.matchMedia = stubMatchMedia((query) => mid && query === '(width < 1100px)').matchMedia
    }

    it('is kept at mid width until the next selection reads it', () => {
      layout(true)
      selectQuietly('component', 'a')
      expect(takeQuiet('component:a')).toBe(true)
      expect(takeQuiet('component:a')).toBe(false)
    })

    it('is not kept at another width, so a later window size never finds it', () => {
      layout(false)
      selectQuietly('component', 'a')
      layout(true)
      expect(takeQuiet('component:a')).toBe(false)
    })
  })
})

describe('where focus goes when the control that had it is gone', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })
  const page = (parts: { card?: boolean; map?: boolean; overview?: boolean; notices?: number }) => {
    document.body.innerHTML = `
      ${parts.map ? '<div id="map" data-map-focus tabindex="-1"><div id="card" class="react-flow__node selected" tabindex="0"></div></div>' : ''}
      <div id="inert-map" inert>${parts.card ? '<div id="stale" class="react-flow__node selected" tabindex="0"></div>' : ''}</div>
      ${parts.overview ? '<div id="overview" data-testid="overview" tabindex="-1"></div>' : ''}
      <aside aria-label="Sidebar"><h2 id="heading" tabindex="-1">Title</h2></aside>
      ${Array.from({ length: parts.notices ?? 0 }, (_, i) => `<section data-notice id="n${i}"><button id="b${i}">Dismiss ${i}</button></section>`).join('')}`
    return (id: string) => document.getElementById(id)!
  }

  it('to the selected card first', () => {
    const el = page({ map: true })
    focusInstead()
    expect(el('card')).toHaveFocus()
  })

  it('to the map when no card is selected', () => {
    const el = page({ map: true })
    el('card').classList.remove('selected')
    focusInstead()
    expect(el('map')).toHaveFocus()
  })

  it('never to a card or map that is inert, as under the Overview', () => {
    const el = page({ card: true, overview: true })
    focusInstead()
    expect(el('overview')).toHaveFocus()
  })

  it('to the heading of the drawer beside the Overview, when the focus was in it', () => {
    const el = page({ card: true, overview: true })
    focusInstead({ fromDrawer: true })
    expect(el('heading')).toHaveFocus()
  })

  it('to the first button of another notice, but never the one being dismissed', () => {
    const el = page({ map: true, notices: 2 })
    leaveNotice(el('b0'))
    expect(el('b1')).toHaveFocus()
    leaveNotice(el('b1'))
    expect(el('b0')).toHaveFocus()
  })

  it('to the card when the dismissed notice is the only one', () => {
    const el = page({ map: true, notices: 1 })
    leaveNotice(el('b0'))
    expect(el('card')).toHaveFocus()
  })
})
