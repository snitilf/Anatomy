import { describe, expect, it } from 'vitest'
import shortener from '../../e2e/fixtures/url-shortener.board.json?raw'
import type { Board } from '../board/schema'
import { emptyLayer, type Mark } from '../layer/model'
import { backIndex, placeName, type Place } from './trail'

const board = JSON.parse(shortener) as Board

const onOverview = (overview: Place['overview']): Place => ({
  view: 'overview',
  overview,
  overviewScroll: 0,
  tab: 'details',
  selection: { type: 'board' },
  walkthrough: undefined,
  scroll: 0,
  open: [],
})

describe('placeName', () => {
  it('calls the first page of the Overview by the name of the Overview, and every other page by its own', () => {
    expect(placeName(onOverview('goal'), board, undefined, 'map')).toBe('Overview')
    expect(placeName(onOverview('open'), board, undefined, 'map')).toBe('Open items')
    expect(placeName(onOverview('refs'), board, undefined, 'map')).toBe('References')
  })
})

describe('the way back from a drawing', () => {
  const mark = (id: string, note?: string): Mark => ({
    id,
    kind: 'ellipse',
    x: 0,
    y: 0,
    width: 9,
    height: 9,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...(note ? { note } : {}),
  })
  const layer = { ...emptyLayer(board.id), marks: [mark('mark-a'), mark('mark-b'), mark('mark-c', 'Move this out')] }
  const on = (id: string): Place => ({ ...onOverview('goal'), view: 'map', selection: { type: 'mark', id } })
  const first: Place = { ...onOverview('goal'), view: 'map' }

  it('passes over another drawing with no words, whose name is that of the page in front', () => {
    expect(backIndex([first, on('mark-a')], on('mark-b'), board, layer)).toBe(0)
  })

  it('goes to a drawing with words, by those words, and from it to one with none', () => {
    expect(backIndex([first, on('mark-c')], on('mark-b'), board, layer)).toBe(1)
    expect(placeName(on('mark-c'), board, layer, 'map')).toBe('Move this out')
    expect(backIndex([first, on('mark-a')], on('mark-c'), board, layer)).toBe(1)
  })
})
