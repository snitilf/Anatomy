import { describe, expect, it } from 'vitest'
import shortener from '../../e2e/fixtures/url-shortener.board.json?raw'
import type { Board } from '../board/schema'
import { placeName, type Place } from './trail'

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
