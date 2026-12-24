import { describe, expect, it } from 'vitest'
import { ariaShortcut, capsOf, editsText, formatKeys, isSingleKey, matches, sequenceOf, stepSequence, typedKey } from './keys'
import { COMMANDS } from './list'

const press = (key: string, mods: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {}, code = '') => ({
  key,
  code,
  metaKey: mods.meta ?? false,
  ctrlKey: mods.ctrl ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
})

/** Single keys the whiteboard tools take: Select, Hand, Pen, and Circle. No other command may use them. */
const TOOL_KEYS = ['V', 'H', 'P', 'O']

describe('shortcuts', () => {
  it('maps Cmd or Ctrl with Z to undo, with Shift to redo, and Ctrl+Y to redo', () => {
    expect(matches('Mod+Z', press('z', { meta: true }))).toBe(true)
    expect(matches('Mod+Z', press('z', { ctrl: true }))).toBe(true)
    expect(matches('Mod+Shift+Z', press('Z', { meta: true, shift: true }))).toBe(true)
    expect(matches('Mod+Z', press('Z', { meta: true, shift: true }))).toBe(false)
    expect(matches('Ctrl+Y', press('y', { ctrl: true }))).toBe(true)
    expect(matches('Ctrl+Y', press('y', { meta: true }))).toBe(false)
  })

  it('needs Alt only for the shortcuts that name it, and a plain letter never matches a Cmd shortcut', () => {
    expect(matches('Mod+Z', press('z'))).toBe(false)
    expect(matches('Mod+Z', press('z', { meta: true, alt: true }))).toBe(false)
    expect(matches('C', press('c', { meta: true }))).toBe(false)
    expect(matches('C', press('c'))).toBe(true)
    expect(matches('Alt+ArrowRight', press('ArrowRight', { alt: true }))).toBe(true)
    expect(matches('Alt+ArrowRight', press('ArrowRight'))).toBe(false)
    expect(matches('Alt+ArrowRight', press('ArrowRight', { alt: true, shift: true }))).toBe(false)
    expect(matches('Alt+ArrowRight', press('ArrowRight', { alt: true, meta: true }))).toBe(false)
    expect(matches('ArrowRight', press('ArrowRight', { alt: true }))).toBe(false)
  })

  it('reads Shift with a digit from the key code, and punctuation whatever Shift does', () => {
    expect(matches('Shift+Digit1', press('!', { shift: true }, 'Digit1'))).toBe(true)
    expect(matches('Shift+Digit1', press('1', {}, 'Digit1'))).toBe(false)
    expect(matches('+', press('+', { shift: true }))).toBe(true)
    expect(matches('+', press('='))).toBe(true)
    expect(matches('Mod+=', press('+', { meta: true, shift: true }))).toBe(true)
    expect(matches(']', press(']'))).toBe(true)
  })

  it('prints keys for the platform', () => {
    expect(formatKeys('Mod+Shift+Z', true)).toBe('⌘⇧Z')
    expect(formatKeys('Mod+Shift+Z', false)).toBe('Ctrl Shift Z')
    expect(formatKeys('Shift+Digit1', true)).toBe('⇧1')
    expect(formatKeys('Escape', false)).toBe('Esc')
    expect(formatKeys('ArrowRight', true)).toBe('→')
    expect(formatKeys('Alt+ArrowRight', true)).toBe('⌥→')
    expect(formatKeys('Alt+ArrowRight', false)).toBe('Alt →')
  })

  it('leaves keys to a text field, but not to a button or a checkbox', () => {
    expect(editsText(document.createElement('input'))).toBe(true)
    expect(editsText(document.createElement('textarea'))).toBe(true)
    expect(editsText(Object.assign(document.createElement('input'), { type: 'checkbox' }))).toBe(false)
    expect(editsText(document.createElement('button'))).toBe(false)
  })
})

describe('keyboard layouts', () => {
  const none = {}
  const shift = { shift: true }
  const altGr = { ctrl: true, alt: true }

  // Layout, the key press, and the one shortcut of the list below that it is.
  it.each([
    ['US C', press('c', none, 'KeyC'), 'C'],
    ['US ]', press(']', none, 'BracketRight'), ']'],
    ['US ?', press('?', shift, 'Slash'), '?'],
    ['US 1', press('1', none, 'Digit1'), '1'],
    ['US Shift 1', press('!', shift, 'Digit1'), 'Shift+Digit1'],
    ['US keypad 1', press('1', none, 'Numpad1'), '1'],
    ['German ] with AltGr', press(']', altGr, 'Digit9'), ']'],
    ['German / with Shift', press('/', shift, 'Digit7'), '/'],
    ['German Z, where US has Y', press('z', { ctrl: true }, 'KeyY'), 'Mod+Z'],
    ['French A, where US has Q', press('a', none, 'KeyQ'), 'A'],
    ['French unshifted 1', press('&', none, 'Digit1'), '1'],
    ['French unshifted 0 with Ctrl', press('à', { ctrl: true }, 'Digit0'), 'Mod+0'],
    ['French Shift 1', press('1', shift, 'Digit1'), 'Shift+Digit1'],
    ['French ] with AltGr', press(']', altGr, 'Minus'), ']'],
    ['Russian C', press('с', none, 'KeyC'), 'C'],
    ['Russian Shift C', press('С', shift, 'KeyC'), 'Shift+C'],
    ['Russian Ctrl Z', press('я', { ctrl: true }, 'KeyZ'), 'Mod+Z'],
    ['Mac Option ]', press(']', { alt: true }, 'Digit6'), ']'],
    ['Mac Option Cmd Z', press('Ω', { alt: true, meta: true }, 'KeyZ'), undefined],
    ['Windows AltGr letter', press('c', altGr, 'KeyC'), undefined],
    ['Alt with a letter', press('c', { alt: true }, 'KeyC'), undefined],
    ['a dead key', press('Dead', none, 'Digit1'), undefined],
    ['an input method key', press('Process', none, 'KeyC'), undefined],
    ['a key with no name', press('Unidentified', none, 'Digit0'), undefined],
  ])('%s', (_name, event, expected) => {
    const list = ['A', 'C', 'Shift+C', ']', '/', '?', '1', 'Shift+Digit1', 'Mod+0', 'Mod+Z', 'Mod+/']
    expect(list.filter((k) => matches(k, event))).toEqual(expected === undefined ? [] : [expected])
  })

  it('still needs Mod where a punctuation shortcut names it, which AltGr does not give', () => {
    expect(matches('Mod+/', press('/', { ctrl: true, shift: true }))).toBe(true)
    expect(matches('Mod+/', press('/', altGr))).toBe(false)
  })

  it('reads the key typed, and takes the place of a letter only from another script', () => {
    expect(typedKey({ key: 'п', code: 'KeyG' })).toBe('g')
    expect(typedKey({ key: 'ψ', code: 'KeyC' })).toBe('c')
    expect(typedKey({ key: 'Ö', code: 'Semicolon' })).toBe('ö')
    expect(typedKey({ key: 'ъ', code: 'BracketRight' })).toBe('ъ')
  })

  it('writes aria-keyshortcuts as key names, and none for a sequence', () => {
    expect(ariaShortcut('Shift+Digit1', false)).toBe('Shift+1')
    expect(ariaShortcut('+', false)).toBe('Plus')
    expect(ariaShortcut('Mod+K', true)).toBe('Meta+K')
    expect(ariaShortcut('G O', false)).toBeUndefined()
  })
})

describe('the command list', () => {
  it('has one entry per ID', () => {
    const ids = COMMANDS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives no key to two commands that can be on at once', () => {
    const seen = new Map<string, string>()
    for (const c of COMMANDS) {
      for (const k of c.keys ?? []) {
        const other = seen.get(k)
        // Escape and the arrows are shared by commands that are never on together: a tool, the selection, a walkthrough.
        // Delete and its explanation split the selection between them: the user's things and the agent's.
        const deletePair = other === 'selection.delete' && c.id === 'selection.cannotDelete'
        if (other !== undefined && !deletePair && !['Escape', 'ArrowRight', 'ArrowLeft'].includes(k)) throw new Error(`${k} is used by ${other} and ${c.id}`)
        seen.set(k, c.id)
      }
    }
  })

  it('leaves the whiteboard tool keys to the tools', () => {
    const used = COMMANDS.filter((c) => !c.id.startsWith('tool.')).flatMap((c) => c.keys ?? [])
    for (const key of TOOL_KEYS) {
      expect(used.filter((k) => isSingleKey(k) && matches(k, press(key.toLowerCase())))).toEqual([])
      expect(COMMANDS.filter((c) => c.id.startsWith('tool.') && c.keys?.includes(key))).toHaveLength(1)
    }
  })
})

describe('sequences', () => {
  it('reads two keys typed one after the other', () => {
    expect(sequenceOf('G O')).toEqual(['G', 'O'])
    expect(sequenceOf('Mod+K')).toBeUndefined()
    expect(sequenceOf(']')).toBeUndefined()
  })

  it('never matches a single key event, so the second key stays free for tools', () => {
    expect(matches('G O', { key: 'o', code: 'KeyO', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false)
  })
})

describe('stepSequence', () => {
  const sequences = [
    ['G', 'O'],
    ['G', 'M'],
  ] as const
  it('arms on G and passes every other key by itself', () => {
    expect(stepSequence(undefined, 'g', sequences)).toEqual({ action: 'arm', key: 'g' })
    expect(stepSequence(undefined, 'r', sequences)).toEqual({ action: 'pass' })
  })

  it('runs the sequence that G then O or G then M completes', () => {
    expect(stepSequence('g', 'o', sequences)).toEqual({ action: 'run', sequence: ['G', 'O'] })
    expect(stepSequence('g', 'm', sequences)).toEqual({ action: 'run', sequence: ['G', 'M'] })
  })

  it('takes any other second key, so G then R never arms Rectangle and G then A never arms Arrow', () => {
    expect(stepSequence('g', 'r', sequences)).toEqual({ action: 'swallow' })
    expect(stepSequence('g', 'a', sequences)).toEqual({ action: 'swallow' })
  })

  it('lets a second G start the sequence again, so G G O works', () => {
    expect(stepSequence('g', 'g', sequences)).toEqual({ action: 'arm', key: 'g' })
    expect(stepSequence('g', 'o', sequences).action).toBe('run')
  })
})

describe('capsOf', () => {
  it('splits a printed Mac chord into one cap per key', () => {
    expect(capsOf('⌘⇧Z')).toEqual(['⌘', '⇧', 'Z'])
  })

  it('splits a printed chord of words into one cap per word', () => {
    expect(capsOf('Ctrl Shift Z')).toEqual(['Ctrl', 'Shift', 'Z'])
  })

  it('puts "then" between the steps of a sequence', () => {
    expect(capsOf('G O')).toEqual(['G', 'then', 'O'])
  })

  it('keeps a single key as one cap', () => {
    expect(capsOf(']')).toEqual([']'])
    expect(capsOf('Esc')).toEqual(['Esc'])
  })
})
