import { describe, expect, it } from 'vitest'
import type { Rect } from '../layout/geometry'
import { frameConnection } from './bundleFrame'
import type { Frame, Limits } from './framing'
import type { Camera } from './cameraContext'
import { FAR_EXIT, GROUP_FRAME_ZOOM } from './far'

const card = (x: number): Rect => ({ x, y: 0, width: 200, height: 100 })

/** A camera over a wide 1200x800 map that records what it is asked to frame. */
function recorder() {
  const framed: Frame[] = []
  const still = { x: 0, y: 0, zoom: 1 }
  const limits: Limits = {
    minZoom: 0.05,
    maxZoom: 2,
    fitZoom: 0.1,
    extent: [
      [-10000, -10000],
      [10000, 10000],
    ],
    bounds: { x: 0, y: 0, width: 9000, height: 3000 },
  }
  const camera: Pick<Camera, 'limits' | 'size' | 'frame'> = {
    limits: () => limits,
    size: () => ({ width: 1200, height: 800, top: 0 }),
    frame: (options = {}) => {
      framed.push(options)
      return still
    },
  }
  return { camera, framed }
}

describe('framing one connection', () => {
  it('frames both ends when they fit at a zoom that leaves the far view', () => {
    const { camera, framed } = recorder()
    frameConnection(camera, card(0), card(800))
    expect(framed).toEqual([{ padding: 0.25, maxZoom: 1, box: { x: 0, y: 0, width: 1000, height: 100 } }])
  })

  it('frames the part it leaves from, at a readable zoom, when both ends fit only in the far view', () => {
    const { camera, framed } = recorder()
    frameConnection(camera, card(0), card(5000))
    expect(framed).toEqual([{ padding: 0.5, maxZoom: 1, floorZoom: GROUP_FRAME_ZOOM, box: card(0) }])
    expect(GROUP_FRAME_ZOOM).toBeGreaterThan(FAR_EXIT)
  })

  it('frames the other end when the part it leaves from is not on the map', () => {
    const { camera, framed } = recorder()
    frameConnection(camera, undefined, card(300))
    expect(framed).toEqual([{ padding: 0.25, maxZoom: 1, box: card(300) }])
  })

  it('leaves the camera alone when neither end is on the map', () => {
    const { camera, framed } = recorder()
    frameConnection(camera, undefined, undefined)
    expect(framed).toEqual([])
  })
})
