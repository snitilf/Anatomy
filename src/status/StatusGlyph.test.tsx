import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StatusGlyph, StatusWord } from './StatusGlyph'
import { ITEM_STATES, STATE_TONE, STATE_WORD } from './state'

describe('StatusGlyph', () => {
  it.each(ITEM_STATES)('draws %s as an image named with its word', (state) => {
    render(<StatusGlyph state={state} />)
    const glyph = screen.getByRole('img', { name: STATE_WORD[state] })
    expect(glyph).toHaveAttribute('data-state', state)
    expect(glyph.querySelector('circle, path')).not.toBeNull()
  })

  it('hides the glyph from assistive technology when the word sits beside it', () => {
    render(<StatusWord state="sent" />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('Sent')).toBeInTheDocument()
  })

  it('draws every state differently', () => {
    const shapes = ITEM_STATES.map((state) => {
      const { container, unmount } = render(<StatusGlyph state={state} />)
      const html = container
        .querySelector('svg')!
        .innerHTML.replace(/id="[^"]*"/g, '')
        .replace(/url\(#[^)]*\)/g, '')
      unmount()
      return html
    })
    expect(new Set(shapes).size).toBe(ITEM_STATES.length)
  })

  it('scales to the size asked for', () => {
    render(<StatusGlyph state="unsent" size={28} />)
    expect(screen.getByRole('img')).toHaveAttribute('width', '28')
  })

  describe('one color per state (D186, D188, D190)', () => {
    const shapeOf = (state: (typeof ITEM_STATES)[number]) => {
      const { container, unmount } = render(<StatusGlyph state={state} />)
      const html = container
        .querySelector('svg')!
        .innerHTML.replace(/id="[^"]*"/g, '')
        .replace(/url\(#[^)]*\)/g, '')
      unmount()
      return html
    }

    it('maps every state to one glyph token and one word token, the word in the -text step when the hue has one', () => {
      for (const state of ITEM_STATES) {
        const { glyph, text } = STATE_TONE[state]
        expect(glyph, state).toMatch(/^--[a-z0-9-]+$/)
        expect(text === glyph || text === `${glyph}-text`, `${state}: the word is the glyph's token or its -text step`).toBe(true)
      }
    })

    it('follows the table of the plan', () => {
      expect(Object.fromEntries(ITEM_STATES.map((s) => [s, STATE_TONE[s].glyph]))).toEqual({
        unsent: '--yours',
        skipped: '--fg-3',
        sent: '--fg-3',
        answered: '--attention',
        kept: '--success',
        adopted: '--success',
        declined: '--fg-3',
        outdated: '--warning',
        relinking: '--warning',
      })
    })

    it('gives no two states both the same shape and the same token', () => {
      const seen = new Set<string>()
      for (const state of ITEM_STATES) {
        const key = `${STATE_TONE[state].glyph}|${shapeOf(state)}`
        expect(seen.has(key), `${state} repeats the shape and token of another state`).toBe(false)
        seen.add(key)
      }
    })

    it('paints the glyph and its word with the tokens of the state', () => {
      render(<StatusWord state="answered" />)
      expect(screen.getByText('Answered').getAttribute('style')).toContain('var(--attention-text)')
      const { container } = render(<StatusGlyph state="kept" />)
      expect(container.querySelector('svg')!.getAttribute('style')).toContain('var(--success)')
    })

    it('keeps Sent neutral: no --yours token, and --info is gone from the tokens', () => {
      expect(STATE_TONE.sent.glyph).not.toMatch(/--yours/)
      expect(STATE_TONE.sent.text).not.toMatch(/--yours/)
      const tokens = readFileSync('src/styles/tokens.css', 'utf8')
      expect(tokens).not.toContain('--info')
    })
  })
})
