/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test'

/*
 * The measuring kit for layout checks. Geometry is asserted in numbers, never in screenshots.
 * A box edge comes from `getBoundingClientRect`; a text edge comes from the advance box of the element's own text (the text range, not the glyph ink),
 * so a link's padding or border never counts as its edge. Measure only after the bundled fonts load (`fontsReady`).
 *
 * The tolerance is 0.5 px: the defects this pass closes sit 1 px out, so a looser tolerance would not see them.
 */

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface TextRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** The border box of the element. */
export async function box(locator: Locator): Promise<Box> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
  })
}

/** The advance box of the element's own text: the union of its direct text nodes, so a label split across nodes
 * (as React renders `on {name}`) still measures as the words the reader sees. Nested elements are not included. */
export async function textBox(locator: Locator): Promise<TextRect> {
  return locator.evaluate((el) => {
    const rects: DOMRect[] = []
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? '').trim().length === 0) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      rects.push(...Array.from(range.getClientRects()).filter((r) => r.width > 0))
    }
    if (rects.length === 0) throw new Error(`no text to measure in ${el.tagName}`)
    return {
      left: Math.min(...rects.map((r) => r.left)),
      top: Math.min(...rects.map((r) => r.top)),
      right: Math.max(...rects.map((r) => r.right)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
    }
  })
}

/** Where the element's own text begins. */
export async function textLeft(locator: Locator): Promise<number> {
  return (await textBox(locator)).left
}

/** Where the element's own text ends. */
export async function textRight(locator: Locator): Promise<number> {
  return (await textBox(locator)).right
}

/** Asserts that a measured edge sits at `expected`, within the 0.5 px tolerance. */
export function expectEdge(actual: number, expected: number, what: string): void {
  expect(actual, `${what}: expected ${expected} within 0.5, measured ${actual}`).toBeCloseTo(expected, 0)
}

/** Asserts a measured value within 1 px: for gaps and box sizes, where a sub-pixel font metric may shift a box. */
export function expectNear(actual: number, expected: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}: expected ${expected} within 1, measured ${actual}`).toBeLessThanOrEqual(1)
}

/** Asserts the distance between two measured edges. */
export function expectGap(after: number, before: number, expected: number, what: string): void {
  expectEdge(after - before, expected, what)
}

/**
 * Resolves once the element's border box has stayed the same for `frames` frames in a row, which it does not while a
 * floating surface follows an anchor that is still moving. A state, not a delay: it ends on the frame that rests.
 */
export async function rested(locator: Locator, frames = 6): Promise<void> {
  await locator.evaluate(
    (el, count) =>
      new Promise<void>((resolve) => {
        const look = () => {
          const r = el.getBoundingClientRect()
          return `${r.left}|${r.top}|${r.width}|${r.height}`
        }
        let last = look()
        let still = 0
        const tick = () => {
          const seen = look()
          still = seen === last ? still + 1 : 0
          last = seen
          if (still >= count) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    frames,
  )
}

/** Waits for the bundled fonts, so text is measured in the face the reader sees. */
export async function fontsReady(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

/** The color of one pixel of the page, read from a screenshot: for what paints over what, which no box can tell. */
export async function pixel(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } })
  return page.evaluate(async (data) => {
    const img = new Image()
    img.src = `data:image/png;base64,${data}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, 1, 1).data
    return [d[0]!, d[1]!, d[2]!] as [number, number, number]
  }, png.toString('base64'))
}
