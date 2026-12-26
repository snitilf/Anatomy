import { describe, expect, it } from 'vitest'
import { parseBoard } from '../board/validate'
import { placeCards } from '../layout/cards'
import { boardSources, fileName } from '../test/boards'
import { textWidth } from './textMeasure'
import {
  detailFor,
  detailOnTheWay,
  FAR_ENTER,
  FAR_EXIT,
  farLabelScale,
  farNaming,
  hiddenDetailText,
  labelScale,
  nextDetail,
  nextFar,
  TITLE_ENTER,
  TITLE_EXIT,
  type DetailLevel,
} from './far'

describe('the three detail levels and their thresholds', () => {
  it('orders the thresholds with a hysteresis band at each boundary', () => {
    expect(FAR_ENTER).toBeLessThan(FAR_EXIT)
    expect(FAR_EXIT).toBeLessThan(TITLE_ENTER)
    expect(TITLE_ENTER).toBeLessThan(TITLE_EXIT)
    expect(FAR_ENTER).toBeCloseTo(0.45, 2)
    expect(TITLE_ENTER).toBeCloseTo(0.75, 2)
  })

  it('picks the opening level from the fit zoom alone', () => {
    expect(detailFor(0.2)).toBe('far')
    expect(detailFor(FAR_ENTER - 0.01)).toBe('far')
    expect(detailFor(FAR_ENTER)).toBe('title')
    expect(detailFor(0.5)).toBe('title')
    expect(detailFor(TITLE_ENTER - 0.01)).toBe('title')
    expect(detailFor(TITLE_ENTER)).toBe('full')
    expect(detailFor(1)).toBe('full')
  })

  it('keeps the level at a threshold when a glide lands a rounding error below it', () => {
    // A pan beside the panel leaves the zoom a few units of the last place off what it was.
    const under = (zoom: number) => zoom - 1e-12
    expect(detailFor(under(FAR_ENTER))).toBe('title')
    expect(nextDetail('title', under(FAR_ENTER))).toBe('title')
    expect(nextFar(false, under(FAR_ENTER))).toBe(false)
    expect(nextDetail('far', under(FAR_EXIT))).toBe('title')
    expect(detailFor(under(TITLE_ENTER))).toBe('full')
    expect(nextDetail('full', under(TITLE_ENTER))).toBe('full')
    expect(nextDetail('title', under(TITLE_EXIT))).toBe('full')
  })

  it('transitions cleanly across both boundaries in either direction', () => {
    expect(nextDetail('full', TITLE_ENTER - 0.01)).toBe('title')
    expect(nextDetail('title', TITLE_EXIT)).toBe('full')
    expect(nextDetail('title', FAR_ENTER - 0.01)).toBe('far')
    expect(nextDetail('far', FAR_EXIT)).toBe('title')
    expect(nextDetail('far', 1)).toBe('full')
    expect(nextDetail('full', 0.2)).toBe('far')
  })

  it('does not flip back and forth when a resize moves the zoom a few pixels at either threshold', () => {
    // Wobbling inside the title/full band stays at whichever level it entered from.
    let fromFull: DetailLevel = 'full'
    for (const zoom of [0.8, 0.76, 0.75, 0.77, 0.755, 0.765]) {
      fromFull = nextDetail(fromFull, zoom)
      expect(fromFull).toBe('full')
    }
    let fromTitle: DetailLevel = 'title'
    for (const zoom of [0.74, 0.76, 0.78, 0.75, 0.77, 0.74]) {
      fromTitle = nextDetail(fromTitle, zoom)
      expect(fromTitle).toBe('title')
    }
    // Wobbling inside the far/title band stays at whichever level it entered from.
    let stayTitle: DetailLevel = 'title'
    for (const zoom of [0.5, 0.46, 0.45, 0.48, 0.455, 0.47]) {
      stayTitle = nextDetail(stayTitle, zoom)
      expect(stayTitle).toBe('title')
    }
    let stayFar: DetailLevel = 'far'
    for (const zoom of [0.44, 0.46, 0.48, 0.45, 0.47, 0.44]) {
      stayFar = nextDetail(stayFar, zoom)
      expect(stayFar).toBe('far')
    }
  })

  it('keeps nextFar consistent with the far boundary', () => {
    expect(nextFar(false, FAR_ENTER)).toBe(false)
    expect(nextFar(false, FAR_ENTER - 0.01)).toBe(true)
    expect(nextFar(true, (FAR_ENTER + FAR_EXIT) / 2)).toBe(true)
    expect(nextFar(true, FAR_EXIT)).toBe(false)
  })
})

describe('readable text at every level', () => {
  it('keeps line labels at least 12 px on screen at every zoom', () => {
    for (const zoom of [0.45, 0.5, 0.55, 0.65, 0.75, 0.85, 1, 1.5]) {
      const onScreen = 12 * labelScale(zoom, false) * zoom
      expect(onScreen).toBeGreaterThanOrEqual(12)
      if (zoom >= 1) expect(labelScale(zoom, false)).toBe(1)
    }
  })

  it('grows far-view labels in quarter steps so they hold their size on screen', () => {
    for (const zoom of [0.1, 0.18, 0.33, 0.44]) {
      const onScreen = farLabelScale(zoom) * zoom
      expect(onScreen).toBeGreaterThanOrEqual(1)
      expect(onScreen).toBeLessThan(1.3)
    }
  })
})

describe('saying what a view hides', () => {
  it('reports hidden lines and labels in the far view, and that zooming in shows them', () => {
    expect(hiddenDetailText('far', false, 0)).toBe('Details hidden. Zoom in to see them.')
  })

  it('reports hidden labels when a crowded map hides them or placement holds some back, and how to read them', () => {
    expect(hiddenDetailText('title', true, 0)).toBe('Labels hidden. Point at a line to read one.')
    expect(hiddenDetailText('full', true, 3)).toBe('Labels hidden. Point at a line to read one.')
    expect(hiddenDetailText('full', false, 2)).toBe('2 labels hidden. Point at a line to read one.')
    expect(hiddenDetailText('title', false, 1)).toBe('1 label hidden. Point at its line to read it.')
  })

  it('says nothing when all lines and labels are shown', () => {
    expect(hiddenDetailText('full', false, 0)).toBeUndefined()
    expect(hiddenDetailText('title', false, 0)).toBeUndefined()
  })
})

describe('one rule per zoom for the names in the far view', () => {
  const sources = Object.entries(boardSources).flatMap(([path, text]) => {
    const parsed = parseBoard(text)
    return parsed.ok ? [[fileName(path), parsed.board] as const] : []
  })
  it('finds the boards', () => expect(sources.length).toBeGreaterThanOrEqual(15))

  for (const [name, board] of sources) {
    it(`lists every whole name or none, from the fit down to the lowest zoom: ${name}`, () => {
      const rects = placeCards(board, { positions: {}, sizes: {} })
      const tiles = board.components.flatMap((c) => {
        const rect = rects[c.id]
        return rect ? [{ width: rect.width, label: c.label }] : []
      })
      for (let zoom = FAR_ENTER - 0.01; zoom >= 0.05; zoom -= 0.01) {
        const scale = farLabelScale(zoom)
        const fit = tiles.every((t) => (textWidth(t.label, 'label') + 12) * scale <= t.width)
        expect(farNaming(zoom, tiles), `${name} at ${zoom.toFixed(2)}`).toBe(fit ? 'list' : 'count')
      }
    })
  }

  it('lists when every tile is wide enough, counts when one is not, and keeps its answer within a step', () => {
    const short = [{ width: 240, label: 'Router' }]
    const mixed = [...short, { width: 240, label: 'A name that is much too long to fit a small tile at all' }]
    expect(farNaming(0.45, short)).toBe('list')
    expect(farNaming(0.1, short)).toBe('count')
    expect(farNaming(0.45, mixed)).toBe('count')
    expect(farNaming(0.45, mixed)).toBe(farNaming(0.4499, mixed))
  })
})

it('keeps the level while a glide that ends at it zooms out on its way', () => {
  expect(detailOnTheWay('title', 0.44, FAR_ENTER)).toBe('title')
  expect(detailOnTheWay('title', 0.44, 0.3)).toBe('far')
  expect(detailOnTheWay('title', 0.44)).toBe('far')
})
