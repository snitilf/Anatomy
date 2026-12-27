import { describe, expect, it } from 'vitest'
import { EDGE_SPEED, EDGE_ZONE, edgeSteps } from './edgePan'

const BOX = { left: 0, right: 1000, top: 60, bottom: 800 }
const MIDDLE = { x: 500, y: 400 }

/** How far the view goes in `seconds` at this many frames a second, with the pointer held in one place. */
function travel(pointer: { x: number; y: number }, fps: number, { press = MIDDLE, seconds = 1 } = {}) {
  const step = edgeSteps(press, BOX)
  const gone = { x: 0, y: 0 }
  for (let frame = 0; frame <= fps * seconds; frame++) {
    const by = step(pointer, BOX, (frame * 1000) / fps)
    gone.x += by?.x ?? 0
    gone.y += by?.y ?? 0
  }
  return gone
}

describe('the map at its edges', () => {
  it('goes as far in a second at 30, 60, 120 and 144 frames', () => {
    for (const fps of [30, 60, 120, 144]) expect(travel({ x: 990, y: 400 }, fps).x, `${fps} frames`).toBeCloseTo(-EDGE_SPEED * 0.75, 6)
  })

  it('goes faster nearer to an edge, and no faster past it', () => {
    const at = (inside: number) => -travel({ x: BOX.right - inside, y: 400 }, 60).x
    expect(at(EDGE_ZONE)).toBeCloseTo(0)
    expect(at(30)).toBeCloseTo(EDGE_SPEED / 4)
    expect(at(10)).toBeCloseTo((EDGE_SPEED * 3) / 4)
    expect(at(0)).toBeCloseTo(EDGE_SPEED)
    expect(at(-200)).toBeCloseTo(EDGE_SPEED)
  })

  it('brings into view what lies past each edge, and both ways in a corner', () => {
    expect(travel({ x: 0, y: 400 }, 60).x).toBeCloseTo(EDGE_SPEED)
    expect(travel({ x: 500, y: BOX.top }, 60).y).toBeCloseTo(EDGE_SPEED)
    expect(travel({ x: 500, y: BOX.bottom }, 60).y).toBeCloseTo(-EDGE_SPEED)
    const corner = travel({ x: BOX.right, y: BOX.bottom }, 60)
    expect(corner.x).toBeCloseTo(-EDGE_SPEED)
    expect(corner.y).toBeCloseTo(-EDGE_SPEED)
  })

  it('counts a long pause as a tenth of a second at most', () => {
    const step = edgeSteps(MIDDLE, BOX)
    step({ x: 1000, y: 400 }, BOX, 0)
    expect(step({ x: 1000, y: 400 }, BOX, 5000)?.x).toBeCloseTo(-EDGE_SPEED / 10)
  })

  it('starts from no speed when the pointer comes to an edge again', () => {
    const step = edgeSteps(MIDDLE, BOX)
    step({ x: 1000, y: 400 }, BOX, 0)
    expect(step(MIDDLE, BOX, 16)).toBeUndefined()
    expect(step({ x: 1000, y: 400 }, BOX, 900)?.x).toBeCloseTo(0)
  })
})

describe('a drag that was pressed near an edge', () => {
  const press = { x: 980, y: 400 }

  it('leaves the map where it is while the pointer is there, goes along the edge, or goes away', () => {
    for (const pointer of [press, { x: 980, y: 500 }, { x: 975, y: 400 }, { x: 965, y: 400 }])
      expect(travel(pointer, 60, { press, seconds: 2 }).x, JSON.stringify(pointer)).toBeCloseTo(0)
  })

  it('moves it once the pointer has stayed pushed towards the edge', () => {
    const pointer = { x: 990, y: 400 }
    expect(travel(pointer, 60, { press, seconds: 0.35 }).x).toBeCloseTo(0)
    expect(travel(pointer, 60, { press, seconds: 1.4 }).x).toBeLessThan(-EDGE_SPEED / 2)
  })

  it('moves it at once after the pointer has gone inwards', () => {
    const step = edgeSteps(press, BOX)
    step(MIDDLE, BOX, 0)
    step(press, BOX, 16)
    expect(step(press, BOX, 32)?.x).toBeLessThan(0)
  })

  it('waits for that edge only', () => {
    expect(travel({ x: 500, y: BOX.bottom }, 60, { press }).y).toBeCloseTo(-EDGE_SPEED)
  })

  it('takes a press at the edge of the screen, with no further to go', () => {
    expect(travel({ x: 999, y: 400 }, 60, { press: { x: 999, y: 400 } }).x).toBeLessThan(0)
  })
})
