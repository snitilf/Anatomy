import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createUi, defaultSidebarWidth, followedSidebarWidth, sidebarShown, widestSidebar } from './ui'
import { MID } from './useMid'
import { stubMatchMedia } from '../test/matchMedia'

describe('sidebar groups', () => {
  beforeEach(() => window.localStorage.clear())

  it('starts with no choices, so every group follows its default', () => {
    expect(createUi().store.getState().groups).toEqual({})
  })

  it('remembers which groups were opened or closed in this browser', () => {
    const first = createUi()
    first.setGroup('parts', false)
    first.setGroup('connections', true)
    expect(createUi().store.getState().groups).toEqual({ parts: false, connections: true })
  })

  it('keeps the groups when the width changes', () => {
    const ui = createUi()
    ui.setGroup('notes', false)
    ui.setSidebarWidth(420)
    const again = createUi().store.getState()
    expect(again.groups).toEqual({ notes: false })
    expect(again.sidebar.width).toBe(420)
  })

  it('opens a group for something in it without a change to what the user chose, until the user chooses again', () => {
    const ui = createUi()
    ui.setGroup('notes', false)
    ui.showGroup('notes')
    ui.setSidebarWidth(420)
    expect(ui.store.getState().shown).toEqual({ notes: true })
    expect(createUi().store.getState()).toMatchObject({ groups: { notes: false }, shown: {} })
    ui.setGroup('notes', false)
    expect(ui.store.getState().shown).toEqual({})
  })

  it('ignores a stored value that is not a choice', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 360, groups: { parts: 'no', notes: false } }))
    expect(createUi().store.getState().groups).toEqual({ notes: false })
  })
})

describe('the width of the sidebar', () => {
  beforeEach(() => window.localStorage.clear())

  it('follows the window until the user sets one', () => {
    expect(defaultSidebarWidth(1440)).toBe(439)
    expect(defaultSidebarWidth(1211)).toBe(384)
    expect(defaultSidebarWidth(1920)).toBe(586)
    expect(defaultSidebarWidth(2560)).toBe(640)
    const ui = createUi()
    expect(ui.store.getState().sidebar.width).toBeUndefined()
    ui.setSidebarOpen(false)
    expect(window.localStorage.getItem('anatomy:sidebar')).not.toContain('width')
  })

  it('keeps the old 320 for the drawer below 1100, and follows the window from there', () => {
    expect(followedSidebarWidth(1099)).toBe(320)
    expect(followedSidebarWidth(640)).toBe(320)
    expect(followedSidebarWidth(1100)).toBe(384)
    expect(followedSidebarWidth(1440)).toBe(439)
  })

  it('keeps the width the user set across a reload', () => {
    createUi().setSidebarWidth(420)
    expect(createUi().store.getState().sidebar.width).toBe(420)
    createUi().setSidebarWidth(9000)
    expect(createUi().store.getState().sidebar.width).toBe(720)
  })

  it('leaves the map 440px in a window with no room for the widest sidebar', () => {
    expect(widestSidebar(1440)).toBe(720)
    expect(widestSidebar(1100)).toBe(660)
    expect(widestSidebar(640)).toBe(280)
  })

  it('reads the old default of 320 as not set, and keeps any other stored width', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 320, groups: {} }))
    expect(createUi().store.getState().sidebar).toEqual({ open: true })
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 321, groups: {} }))
    expect(createUi().store.getState().sidebar.width).toBe(321)
  })

  it('forgets the width on reset, in the store and in storage', () => {
    const ui = createUi()
    ui.setGroup('notes', false)
    ui.setSidebarWidth(450)
    ui.resetSidebarWidth()
    expect(ui.store.getState().sidebar.width).toBeUndefined()
    const again = createUi().store.getState()
    expect(again.sidebar.width).toBeUndefined()
    expect(again.groups).toEqual({ notes: false })
  })
})

describe('a saved state from before the phone sheet went away', () => {
  beforeEach(() => window.localStorage.clear())

  it('still loads, with the fields it no longer reads left alone', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, width: 400, sheet: 2, groups: { notes: false } }))
    const state = createUi().store.getState()
    expect(state.sidebar).toEqual({ open: false, width: 400 })
    expect(state.groups).toEqual({ notes: false })
    expect('sheet' in state).toBe(false)
  })
})

describe('the sidebar drawer at mid width', () => {
  const real = window.matchMedia
  const mid = (on: boolean) => {
    window.matchMedia = stubMatchMedia((query) => on && query === MID).matchMedia
  }
  beforeEach(() => window.localStorage.clear())
  afterEach(() => {
    window.matchMedia = real
  })

  it('opens and closes the drawer, and leaves the docked choice and storage alone', () => {
    mid(true)
    const ui = createUi()
    expect(ui.store.getState().drawer).toBe(false)
    ui.setSidebarOpen(true)
    expect(ui.store.getState().drawer).toBe(true)
    expect(ui.store.getState().sidebar.open).toBe(true)
    ui.setSidebarOpen(false)
    expect(ui.store.getState().drawer).toBe(false)
    expect(ui.store.getState().sidebar.open).toBe(true)
    expect(window.localStorage.getItem('anatomy:sidebar')).toBeNull()
  })

  it('toggles the drawer', () => {
    mid(true)
    const ui = createUi()
    ui.toggleSidebar()
    expect(ui.store.getState().drawer).toBe(true)
    ui.toggleSidebar()
    expect(ui.store.getState().drawer).toBe(false)
  })

  it('docks and remembers the choice when the width is not mid', () => {
    mid(false)
    const ui = createUi()
    ui.setSidebarOpen(false)
    expect(ui.store.getState().drawer).toBe(false)
    expect(ui.store.getState().sidebar.open).toBe(false)
    expect(JSON.parse(window.localStorage.getItem('anatomy:sidebar') ?? '{}')).toMatchObject({ open: false })
  })

  it('says whether the sidebar shows, by layout', () => {
    const state = (drawer: boolean, open: boolean) => ({ ...createUi().store.getState(), drawer, sidebar: { open, width: 360 } })
    expect(sidebarShown(state(true, false), true)).toBe(true)
    expect(sidebarShown(state(false, true), true)).toBe(false)
    expect(sidebarShown(state(false, true), false)).toBe(true)
    expect(sidebarShown(state(true, false), false)).toBe(false)
  })

  it('is gone without motion when the view takes it away, and moves again at the next toggle', () => {
    mid(true)
    const ui = createUi()
    ui.toggleSidebar()
    ui.setViewState('overview')
    expect(ui.store.getState().drawerInstant).toBe(true)
    ui.setViewState('map')
    ui.toggleSidebar()
    expect(ui.store.getState().drawerInstant).toBe(false)
  })
})

describe('the sidebar on the Overview', () => {
  const toOverview = () => {
    const ui = createUi()
    ui.setViewState('map')
    ui.setSidebarOpen(true)
    ui.setViewState('overview')
    return ui
  }

  it('is closed each time the Overview comes to the front, and the Map keeps its stored choice', () => {
    const ui = toOverview()
    expect(sidebarShown(ui.store.getState(), false)).toBe(false)
    ui.toggleSidebar()
    expect(sidebarShown(ui.store.getState(), false)).toBe(true)
    ui.setViewState('map')
    expect(sidebarShown(ui.store.getState(), false)).toBe(true)
    ui.setViewState('overview')
    expect(sidebarShown(ui.store.getState(), false)).toBe(false)
  })

  it('does not change the Map choice that is stored on disk', () => {
    const ui = toOverview()
    ui.toggleSidebar()
    ui.toggleSidebar()
    expect(ui.store.getState().sidebar.open).toBe(true)
  })

  it('opens and closes on its own state, and leaves the Map choice alone', () => {
    const ui = toOverview()
    ui.setSidebarOpen(true)
    expect(ui.store.getState().overviewSidebar).toBe(true)
    ui.setSidebarOpen(false)
    expect(ui.store.getState().overviewSidebar).toBe(false)
  })
})

describe('a panel that opens by itself', () => {
  const real = window.matchMedia
  const layout = (mid: boolean) => {
    window.matchMedia = stubMatchMedia((query) => mid && query === MID).matchMedia
  }
  const stored = () => window.localStorage.getItem('anatomy:sidebar')
  /** A browser where the user has closed the panel. */
  const closed = (mid: boolean) => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
    layout(mid)
    const ui = createUi()
    ui.setViewState('map')
    return ui
  }
  beforeEach(() => window.localStorage.clear())
  afterEach(() => {
    window.matchMedia = real
    document.body.innerHTML = ''
  })

  for (const mid of [false, true]) {
    const at = mid ? 'at mid width' : 'when wide'

    it(`shows on the details and saves nothing, ${at}`, () => {
      const ui = closed(mid)
      ui.setTab('notes')
      const saved = stored()
      ui.openByItself()
      expect(sidebarShown(ui.store.getState(), mid)).toBe(true)
      expect(ui.store.getState()).toMatchObject({ byItself: true, tab: 'details' })
      expect(stored()).toBe(saved)
      expect(createUi().store.getState().sidebar.open).toBe(false)
    })

    it(`closes by itself, ${at}`, () => {
      const ui = closed(mid)
      ui.openByItself()
      ui.closeByItself()
      expect(sidebarShown(ui.store.getState(), mid)).toBe(false)
      expect(ui.store.getState().byItself).toBe(false)
    })

    it(`is the user's once the user opens it, and then does not close by itself, ${at}`, () => {
      const ui = closed(mid)
      ui.openByItself()
      ui.setSidebarOpen(true)
      expect(ui.store.getState().byItself).toBe(false)
      ui.closeByItself()
      expect(sidebarShown(ui.store.getState(), mid)).toBe(true)
    })

    it(`is hidden by the toggle, ${at}`, () => {
      const ui = closed(mid)
      ui.openByItself()
      ui.toggleSidebar()
      expect(sidebarShown(ui.store.getState(), mid)).toBe(false)
      expect(ui.store.getState()).toMatchObject({ byItself: false, sidebar: { open: false } })
    })

    it(`is the user's once its edge is moved, ${at}`, () => {
      for (const move of [(ui: ReturnType<typeof createUi>) => ui.setSidebarWidth(400), (ui: ReturnType<typeof createUi>) => ui.resetSidebarWidth()]) {
        window.localStorage.clear()
        const ui = closed(mid)
        ui.openByItself()
        move(ui)
        ui.closeByItself()
        expect(ui.store.getState().byItself).toBe(false)
        expect(sidebarShown(ui.store.getState(), mid)).toBe(true)
        if (mid) expect(ui.store.getState().drawerByUser).toBe(true)
        else expect(ui.store.getState().sidebar.open).toBe(true)
      }
    })

    it(`counts each time it is asked for, and leaves a panel of the user as it is, ${at}`, () => {
      const ui = closed(mid)
      ui.setSidebarOpen(true)
      ui.setTab('notes')
      ui.openByItself()
      ui.openByItself()
      expect(ui.store.getState()).toMatchObject({ byItself: false, asked: 2, tab: 'notes' })
    })

    it(`stays for words that are not saved, ${at}`, () => {
      const ui = closed(mid)
      ui.openByItself()
      document.body.innerHTML = '<aside id="sidebar"><form data-draft-field="words"></form></aside>'
      ui.closeByItself()
      expect(sidebarShown(ui.store.getState(), mid)).toBe(true)
      document.body.innerHTML = '<aside id="sidebar"><form data-draft-field=""></form></aside>'
      ui.closeByItself()
      expect(sidebarShown(ui.store.getState(), mid)).toBe(false)
    })
  }

  it('stays for Space once the user takes a drawer that opened by itself', () => {
    const ui = closed(true)
    ui.openByItself()
    ui.setSidebarOpen(true)
    expect(ui.store.getState()).toMatchObject({ byItself: false, drawer: true, drawerByUser: true })
  })

  it('opens over the map only', () => {
    const ui = closed(false)
    ui.setViewState('overview')
    ui.openByItself()
    expect(ui.store.getState()).toMatchObject({ byItself: false, asked: 0, overviewSidebar: false })
  })

  it('stays with the map behind the Overview when wide, and not at mid width', () => {
    for (const mid of [false, true]) {
      const ui = closed(mid)
      ui.openByItself()
      ui.setViewState('overview')
      expect(sidebarShown(ui.store.getState(), mid)).toBe(false)
      ui.setViewState('map')
      expect(sidebarShown(ui.store.getState(), mid)).toBe(!mid)
    }
  })

  it('does not come along to another board', () => {
    const ui = closed(false)
    ui.openByItself()
    ui.resetOverview()
    expect(sidebarShown(ui.store.getState(), false)).toBe(false)
  })
})
