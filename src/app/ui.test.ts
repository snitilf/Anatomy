import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createUi, sidebarShown } from './ui'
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

  it('ignores a stored value that is not a choice', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 360, groups: { parts: 'no', notes: false } }))
    expect(createUi().store.getState().groups).toEqual({ notes: false })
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

describe('the open lesson', () => {
  it('starts closed, and holds the lesson and the part whose row opened it', () => {
    const ui = createUi()
    expect(ui.store.getState().lesson).toBeUndefined()
    ui.openLesson('approval-gate', 'permission-check')
    expect(ui.store.getState().lesson).toEqual({ id: 'approval-gate', opener: 'permission-check' })
    ui.closeLesson()
    expect(ui.store.getState().lesson).toBeUndefined()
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

  it('opens without motion after a key, and with motion after a pointer', () => {
    mid(true)
    const ui = createUi()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }))
    ui.toggleSidebar()
    expect(ui.store.getState().drawerInstant).toBe(true)
    window.dispatchEvent(new Event('pointerdown'))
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

  it('opens for a selection and goes with it, unless the toggle opened it', () => {
    const ui = toOverview()
    ui.setSidebarOpen(true)
    expect(ui.store.getState().overviewSidebar).toBe(true)
    expect(ui.store.getState().overviewPinned).toBe(false)
    ui.setSidebarOpen(false)
    expect(ui.store.getState().overviewSidebar).toBe(false)
    ui.toggleSidebar()
    expect(ui.store.getState().overviewPinned).toBe(true)
  })
})
