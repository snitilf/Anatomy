import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { FAMILY, charWidth, labelSize, measuringForLayout, textWidth } from './textMeasure'

// What the layout measured before Paper Mono, taken from the code of that time: the label at 11px, then the group name at 12px, for
// each printable ASCII character from space to tilde. The cards of saved boards depend on these numbers, so they never change.
const ROOM_LABEL = [
  3.09, 3.16, 5.12, 6.97, 7.06, 10.8, 7.08, 3.3, 4.01, 4.01, 5.51, 7.28, 3.17, 5.06, 3.17, 3.96, 6.94, 4.47, 6.71, 6.79, 7.11, 6.53, 6.82, 6.23, 6.81, 6.82,
  3.17, 3.32, 7.28, 7.28, 7.28, 5.62, 10.62, 7.59, 7.2, 8.04, 7.94, 6.61, 6.49, 8.21, 8.17, 2.95, 6.28, 7.39, 6.22, 9.94, 8.29, 8.41, 7.03, 8.41, 7.08, 7.06,
  7.1, 8.19, 7.59, 10.84, 7.5, 7.47, 6.92, 4.01, 3.96, 4.01, 5.18, 5.02, 3.55, 6.18, 6.74, 6.28, 6.74, 6.41, 4.07, 6.75, 6.5, 2.66, 2.66, 6.04, 2.66, 9.64, 6.5,
  6.6, 6.74, 6.74, 4.14, 5.81, 3.6, 6.5, 6.18, 9, 6, 6.18, 6.07, 4.69, 3.66, 4.69, 7.28,
]
const ROOM_TITLE = [
  3.2, 3.65, 5.93, 7.66, 7.75, 11.92, 7.84, 3.75, 4.43, 4.43, 6.24, 8.01, 3.64, 5.55, 3.64, 4.44, 7.74, 4.98, 7.4, 7.52, 7.87, 7.23, 7.56, 6.85, 7.55, 7.56,
  3.64, 3.79, 8.01, 8.01, 8.01, 6.33, 11.79, 8.51, 7.88, 8.8, 8.66, 7.24, 7.07, 8.97, 8.93, 3.27, 6.9, 8.25, 6.79, 10.95, 9.08, 9.2, 7.7, 9.22, 7.78, 7.75,
  7.83, 8.88, 8.51, 12.03, 8.41, 8.35, 7.69, 4.43, 4.44, 4.43, 5.72, 5.55, 4.04, 6.81, 7.42, 6.92, 7.42, 7.05, 4.55, 7.43, 7.22, 3.02, 3.02, 6.71, 3.02, 10.66,
  7.22, 7.25, 7.42, 7.42, 4.64, 6.46, 4.08, 7.22, 6.89, 9.95, 6.69, 6.9, 6.71, 5.29, 4.15, 5.29, 8.01,
]

const DRAWN = 0.606 * 12 - 0.13

describe('textWidth', () => {
  it('draws every printable ASCII character with the one width of Paper Mono, plus the tracking of the body at 13px', () => {
    for (let code = 32; code < 127; code++) {
      expect(charWidth(String.fromCharCode(code), 'label')).toBeCloseTo(DRAWN, 10)
      expect(charWidth(String.fromCharCode(code), 'title')).toBeCloseTo(DRAWN, 10)
    }
    expect(DRAWN).toBeCloseTo(7.142, 10)
  })

  it('gives the letters that the font has outside ASCII the same width, and a script that it lacks an average one', () => {
    for (const char of ['é', 'Ñ', 'ž', 'ǿ', 'ẹ', '→', '↩', '⌘', '⌥', '⇧', '⌃', '⌫']) expect(charWidth(char, 'label'), char).toBeCloseTo(DRAWN, 10)
    for (const char of ['λ', 'д', 'ש']) expect(charWidth(char, 'label'), char).toBeCloseTo(12 * 0.6, 10)
  })

  it('measures a phrase of 21 letters as 21 times the width of one, with the allowance for the browser', () => {
    expect(textWidth('Hello world and stuff', 'label')).toBeCloseTo(21 * DRAWN * 1.03, 8)
    expect(textWidth('Hello world and stuff', 'title')).toBeCloseTo(21 * DRAWN * 1.03, 8)
    expect(textWidth('Données', 'label')).toBeCloseTo(7 * DRAWN * 1.03, 8)
  })

  it('keeps the rulers of the layout exactly as they were, for both styles and every ASCII character', () => {
    measuringForLayout(() => {
      for (let i = 0; i < 95; i++) {
        expect(charWidth(String.fromCharCode(32 + i), 'label'), `label ${i + 32}`).toBe(ROOM_LABEL[i])
        expect(charWidth(String.fromCharCode(32 + i), 'title'), `title ${i + 32}`).toBe(ROOM_TITLE[i])
      }
    })
  })

  it('keeps the rulers of the layout for a character outside ASCII too, accents and arrows included', () => {
    measuringForLayout(() => {
      expect(['é', 'λ', 'д', '日', '😀', '→'].map((c) => charWidth(c, 'label'))).toEqual([6.6, 6.6, 6.6, 11, 11, 6.6])
      expect(['é', 'λ', 'д', '日', '😀', '→'].map((c) => charWidth(c, 'title'))).toEqual([
        7.199999999999999, 7.199999999999999, 7.199999999999999, 12, 12, 7.199999999999999,
      ])
      expect(['Hello world and stuff', 'Données λ日本', ''].map((t) => textWidth(t, 'label'))).toEqual([111.6314, 80.39150000000001, 0])
      expect(['Hello world and stuff', 'Données λ日本', ''].map((t) => textWidth(t, 'title'))).toEqual([123.04379999999999, 88.0238, 0])
    })
  })

  it('keeps the room of a label in the layout apart from its size on the map, so a new size never moves a card', () => {
    expect(measuringForLayout(labelSize)).toBe(11)
    expect(labelSize()).toBe(12)
    expect(measuringForLayout(() => charWidth('日', 'label'))).toBe(11)
    expect(textWidth('Hello world and stuff', 'label')).toBeGreaterThan(measuringForLayout(() => textWidth('Hello world and stuff', 'label')))
  })

  it('measures with the whole font stack of the page, so a script that the font lacks is measured in the system font', () => {
    const tokens = readFileSync('src/styles/tokens.css', 'utf8')
    expect(tokens.match(/--font:\s*([^;]+);/)?.[1]).toBe(FAMILY)
  })

  it('counts wide scripts and emoji as a full em', () => {
    expect(charWidth('日', 'label')).toBe(12)
    expect(charWidth('😀', 'title')).toBe(12)
  })

  it('measures the whole string with the canvas when the browser has one and the font is loaded', () => {
    const calls: string[] = []
    const ctx = { font: '', letterSpacing: '', measureText: (t: string) => (calls.push(t), { width: t.length * 10 }) }
    class Fake {
      getContext() {
        return ctx
      }
    }
    vi.stubGlobal('OffscreenCanvas', Fake)
    Object.defineProperty(document, 'fonts', { value: { check: () => true }, configurable: true })
    vi.resetModules()
    return import('./textMeasure').then((m) => {
      expect(m.textWidth('WWéé', 'label')).toBeCloseTo(40 * 1.03)
      expect(m.textWidth('WWéé', 'label')).toBeCloseTo(40 * 1.03)
      expect(calls).toEqual(['WWéé'])
      expect(ctx.font).toBe("400 12px 'Paper Mono', system-ui, sans-serif")
      expect(ctx.letterSpacing).toBe('-0.13px')
      m.textWidth('WWéé', 'title')
      expect(ctx.font).toBe("600 12px 'Paper Mono', system-ui, sans-serif")
      vi.unstubAllGlobals()
    })
  })

  it('does not keep a width taken before the font faces for the text are loaded, and tells listeners once they are', async () => {
    let ready = false
    let resolve = () => {}
    const load = vi.fn(() => new Promise<void>((r) => (resolve = () => ((ready = true), r()))))
    class Fake {
      getContext() {
        return { font: '', measureText: (t: string) => ({ width: t.length * 10 }) }
      }
    }
    vi.stubGlobal('OffscreenCanvas', Fake)
    Object.defineProperty(document, 'fonts', { value: { check: () => ready, load }, configurable: true })
    vi.resetModules()
    const m = await import('./textMeasure')
    const told = vi.fn()
    m.onTextMeasured(told)
    const text = '\u03bb'.repeat(20)
    const fallback = m.textWidth(text, 'label')
    m.textWidth(text, 'label')
    m.textWidth('\u03bb'.repeat(21), 'label')
    expect(load).toHaveBeenCalledTimes(2)
    expect(fallback).toBeCloseTo(20 * 12 * 0.6 * 1.03)
    resolve()
    await new Promise((r) => setTimeout(r, 0))
    expect(told).toHaveBeenCalledTimes(1)
    expect(m.textWidth(text, 'label')).toBeCloseTo(200 * 1.03)
    vi.unstubAllGlobals()
  })
})
