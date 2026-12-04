import { describe, expect, it } from 'vitest'
import { serializeLayer, type Layer } from '../layer/model'
import { copyFile, FILES, versionOfText } from '../workspace/folder'
import { bus, card, card2, desk, newNote, now, pass, refundRaw, SEEN, setUpWindows, type Window } from '../test/windows'

// A program outside Anatomy puts an older `layer.json` of the same board under open pages: a checkout of a tracked file, a copy by hand,
// a sync service. No window saved that version, so the notes that it lacks are not deleted by anybody.
setUpWindows()

const outside = (copy: string) => `Another program changed layer.json. Your notes from before are kept as ${copy}.`
const copyOf = async (text: string) => copyFile(await versionOfText(text))

describe('an older layer.json that a program outside Anatomy puts back', () => {
  it('is taken in after the page keeps its own notes as a copy, and a notice says so', async () => {
    const d = desk()
    const a = await d.open()
    a.do(newNote('ONE'))
    await pass(SEEN)
    const older = d.disk.files.get(FILES.layer)!.text
    a.do(newNote('PRECIOUS'))
    await pass(SEEN)
    const before = d.disk.files.get(FILES.layer)!.text
    await d.disk.write(FILES.layer, older)
    await pass(SEEN)
    const copy = await copyOf(before)
    expect(d.disk.files.get(copy)?.text).toBe(before)
    expect(d.copies()).toEqual([copy])
    expect(a.said()).toContain(outside(copy))
    expect(a.notes()).toEqual(['ONE'])
    expect(d.notes()).toEqual(['ONE'])
    expect(a.save()).toEqual({ kind: 'saved', where: 'folder' })
  })

  it('keeps the new words of a note that the older file words differently', async () => {
    const d = desk()
    const a = await d.open()
    a.do(newNote('old words', 'note-x00001'))
    await pass(SEEN)
    const older = d.disk.files.get(FILES.layer)!.text
    a.do({ type: 'noteEdited', id: 'note-x00001', text: 'new words that took an hour', now })
    await pass(SEEN)
    const before = d.disk.files.get(FILES.layer)!.text
    await d.disk.write(FILES.layer, older)
    await pass(SEEN)
    expect(d.disk.files.get(await copyOf(before))?.text).toBe(before)
    expect(a.notes()).toEqual(['old words'])
  })

  it('keeps the notes of every window that holds some the older file lacks', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('ONE'))
    await pass(SEEN)
    const older = d.disk.files.get(FILES.layer)!.text
    a.do(newNote('from a'))
    b.do(newNote('from b'))
    await pass(SEEN)
    await d.disk.write(FILES.layer, older)
    await pass(SEEN)
    const kept = d.copies().map((name) => d.disk.files.get(name)!.text)
    for (const note of ['ONE', 'from a', 'from b'])
      expect(
        kept.some((text) => text.includes(`"${note}"`)),
        note,
      ).toBe(true)
    expect(a.notes()).toEqual(b.notes())
  })

  it('leaves the notes on the page and says Not saved while the copy cannot be written', async () => {
    const d = desk()
    const a = await d.open()
    a.do(newNote('ONE'))
    await pass(SEEN)
    const older = d.disk.files.get(FILES.layer)!.text
    a.do(newNote('PRECIOUS'))
    await pass(SEEN)
    a.line.failKept = true
    await d.disk.write(FILES.layer, older)
    await pass(SEEN)
    expect(a.notes()).toEqual(['ONE', 'PRECIOUS'])
    expect(a.save().kind).toBe('error')
    expect(d.copies()).toEqual([])
    a.line.failKept = false
    await a.retry()
    await pass(SEEN)
    expect(d.copies()).toHaveLength(1)
    expect(a.save()).toEqual({ kind: 'saved', where: 'folder' })
    expect(a.notes()).toEqual(['ONE'])
  })

  it('is still older after the window wrote that very text before (add, undo, redo)', async () => {
    const d = desk()
    const a = await d.open()
    a.do(newNote('ONE'))
    await pass(SEEN)
    const first = d.disk.files.get(FILES.layer)!.text
    a.do(newNote('PRECIOUS'))
    await pass(SEEN)
    a.do({ type: 'undo' })
    await pass(SEEN)
    a.do({ type: 'redo' })
    await pass(SEEN)
    expect(a.notes()).toEqual(['ONE', 'PRECIOUS'])
    await d.disk.write(FILES.layer, first)
    await pass(SEEN)
    expect(d.copies()).toHaveLength(1)
    expect(a.notes()).toEqual(['ONE'])
  })

  it('makes no copy when a note is only added', async () => {
    const d = desk()
    const a = await d.open()
    a.do(newNote('ONE'))
    await pass(SEEN)
    const layer = d.file()!
    await d.disk.write(FILES.layer, serializeLayer({ ...layer, notes: [...layer.notes, { ...layer.notes[0]!, id: 'note-byhand', text: 'by hand' }] }))
    await pass(SEEN)
    expect(a.notes().toSorted()).toEqual(['ONE', 'by hand'])
    expect(d.copies()).toEqual([])
  })
})

describe('an older layer.json that undoes other work of the user (D314)', () => {
  const NOTE = 'note-answer01'
  /** The page holds `change`, then a program puts back the file from before it. */
  async function rollBack(change: (a: Window, d: ReturnType<typeof desk>) => Promise<void>) {
    const d = desk()
    const a = await d.open()
    a.do(newNote('ONE', NOTE))
    await pass(SEEN)
    const older = d.disk.files.get(FILES.layer)!.text
    await change(a, d)
    await pass(SEEN)
    const before = d.disk.files.get(FILES.layer)!.text
    expect(before).not.toBe(older)
    await d.disk.write(FILES.layer, older)
    await pass(SEEN)
    return { d, a, before, copy: await copyOf(before) }
  }

  it.each<[string, (a: Window, d: ReturnType<typeof desk>) => Promise<void>, (layer: Layer) => unknown]>([
    ['a moved card', async (a) => a.do({ type: 'cardsMoved', positions: { [card!.id]: { x: 640, y: 480 } } }), (l) => l.positions[card!.id]],
    ['a resized card', async (a) => a.do({ type: 'cardResized', id: card!.id, size: { width: 333, height: 222 } }), (l) => l.sizes[card!.id]],
    [
      'a kept answer',
      async (a, d) => {
        // The answer comes in a file that only adds to the layer, so it is taken in with no copy.
        const response = { respondsTo: 'fb-000001', status: 'answered' as const, text: 'Yes.', changed: [] }
        await d.disk.write(FILES.layer, serializeLayer({ ...d.file()!, answers: [{ id: NOTE, response }] }))
        await pass(SEEN)
        expect(d.copies()).toEqual([])
        a.do({ type: 'answerKept', id: NOTE })
      },
      (l) => l.kept,
    ],
    [
      'the reviewed state',
      async (a, d) => {
        await d.disk.write(FILES.board, JSON.stringify({ ...(JSON.parse(refundRaw) as object), revision: 2, title: 'Revision 2' }))
        await pass(SEEN)
        a.do({ type: 'changesDismissed' })
      },
      (l) => l.reviewed?.revision,
    ],
  ])('makes a copy of %s first, and a notice says so', async (_, change, part) => {
    const { d, a, before, copy } = await rollBack(change)
    expect(d.disk.files.get(copy)?.text).toBe(before)
    expect(d.copies()).toEqual([copy])
    expect(a.said()).toContain(outside(copy))
    const kept = JSON.parse(before) as Layer
    expect(part(kept)).toBeTruthy()
    expect(part(JSON.parse(d.disk.files.get(copy)!.text) as Layer)).toEqual(part(kept))
    expect(a.notes()).toEqual(['ONE'])
    expect(a.save()).toEqual({ kind: 'saved', where: 'folder' })
  })

  it('makes no copy when another window moves or resizes a card', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do({ type: 'cardsMoved', positions: { [card!.id]: { x: 640, y: 480 } } })
    await pass(SEEN)
    b.do({ type: 'cardsMoved', positions: { [card!.id]: { x: 10, y: 20 } } }, { type: 'cardResized', id: card2!.id, size: { width: 333, height: 222 } })
    await pass(SEEN)
    expect(a.layer().positions[card!.id]).toEqual({ x: 10, y: 20 })
    expect(a.layer().sizes[card2!.id]).toEqual({ width: 333, height: 222 })
    expect(d.copies()).toEqual([])
  })
})

describe('a note that another window deletes', () => {
  it('goes from every window with no copy and no notice', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('ONE', 'note-keep01'), newNote('TWO', 'note-gone01'))
    await pass(SEEN)
    expect(b.notes()).toEqual(['ONE', 'TWO'])
    b.do({ type: 'noteDeleted', id: 'note-gone01' })
    await pass(SEEN)
    expect(a.notes()).toEqual(['ONE'])
    expect(d.notes()).toEqual(['ONE'])
    expect(d.copies()).toEqual([])
    expect(a.said().filter((message) => message.includes('layer.json'))).toEqual([])
  })

  it('goes with no copy in the window that holds a change to it that the other one has not seen', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('ONE', 'note-keep01'), newNote('TWO', 'note-gone01'))
    await pass(SEEN)
    b.do({ type: 'noteDeleted', id: 'note-gone01' })
    await pass(SEEN)
    a.do(newNote('THREE'))
    await pass(SEEN)
    expect(d.notes().toSorted()).toEqual(['ONE', 'THREE'])
    expect(d.copies()).toEqual([])
  })
})

describe('a page whose save could not be written', () => {
  it('saves its note with the note of another window when the folder can be written again', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.line.fail = 'before'
    a.do(newNote('from a'))
    await pass(SEEN)
    expect(a.save().kind).toBe('error')
    expect(d.file()?.notes ?? []).toEqual([])
    b.do(newNote('from b'))
    await pass(SEEN)
    expect(d.notes()).toEqual(['from b'])
    a.line.fail = undefined
    await a.retry()
    await pass(SEEN)
    expect(d.notes().toSorted()).toEqual(['from a', 'from b'])
    expect(a.notes().toSorted()).toEqual(['from a', 'from b'])
    expect(b.notes().toSorted()).toEqual(['from a', 'from b'])
    expect(a.save()).toEqual({ kind: 'saved', where: 'folder' })
    expect(d.copies()).toEqual([])
  })
  it('does not bring back a note that its user deleted after a write that got no answer', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    // The write is done, and the page does not hear that it worked.
    a.line.fail = 'after'
    a.do(newNote('X', 'note-xxxxxx'))
    await pass(500)
    expect(a.save().kind).toBe('error')
    expect(d.notes()).toEqual(['X'])
    // The folder cannot be written, and the user takes the note away again.
    a.line.fail = 'before'
    a.do({ type: 'noteDeleted', id: 'note-xxxxxx' })
    await pass(500)
    expect(a.save().kind).toBe('error')
    // The page looks at the folder, and the note that it wrote is there. That is its own note, which it took away.
    await pass(SEEN)
    expect(a.notes()).toEqual([])
    a.line.fail = undefined
    await a.retry()
    await pass(SEEN)
    expect(a.notes()).toEqual([])
    expect(b.notes()).toEqual([])
    expect(d.notes()).toEqual([])
  })
})

describe('windows in other browsers, which tell each other nothing', () => {
  // The server names a line of versions that it wrote in a row. Nothing else reaches a page of another browser.
  const apart = () =>
    desk(
      undefined,
      bus(() => undefined),
      { server: true },
    )

  it('lose no note to a deletion of another window, and make no copy of it', async () => {
    const d = apart()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('ONE', 'note-keep01'), newNote('TWO', 'note-gone01'))
    await pass(SEEN)
    expect(b.notes()).toEqual(['ONE', 'TWO'])
    b.do({ type: 'noteDeleted', id: 'note-gone01' })
    await pass(SEEN)
    expect(a.notes()).toEqual(['ONE'])
    expect(d.copies()).toEqual([])
    expect(a.said().filter((message) => message.includes('layer.json'))).toEqual([])
  })

  it('lose no note to a deletion of another window that a save of the page finds first, and make no copy of it', async () => {
    const d = apart()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('ONE', 'note-keep01'), newNote('TWO', 'note-gone01'))
    await pass(SEEN)
    expect(b.notes()).toEqual(['ONE', 'TWO'])
    b.do({ type: 'noteDeleted', id: 'note-gone01' })
    await pass(450)
    expect(d.notes()).toEqual(['ONE'])
    a.do(newNote('THREE'))
    await pass(SEEN)
    expect(d.notes().toSorted()).toEqual(['ONE', 'THREE'])
    expect(a.notes().toSorted()).toEqual(['ONE', 'THREE'])
    expect(d.copies()).toEqual([])
  })

  it('keep a copy of the notes of the page when a program puts an older file back', async () => {
    const d = apart()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('ONE'))
    await pass(SEEN)
    const older = d.disk.files.get(FILES.layer)!.text
    b.do(newNote('PRECIOUS'))
    await pass(SEEN)
    const before = d.disk.files.get(FILES.layer)!.text
    await d.disk.write(FILES.layer, older)
    await pass(SEEN)
    expect(d.disk.files.get(await copyOf(before))?.text).toBe(before)
    expect(d.copies()).toEqual([await copyOf(before)])
    expect(a.notes()).toEqual(['ONE'])
    expect(b.notes()).toEqual(['ONE'])
  })
})

describe('a version that is read before another window saves over it', () => {
  it('is explained by the saves that the windows announced before the file was read', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    b.do(newNote('ONE', 'note-keep01'), newNote('TWO', 'note-gone01'))
    await pass(SEEN)
    expect(a.notes()).toEqual(['ONE', 'TWO'])
    // The file is read, and the answer is on its way when the other window saves again.
    let answer = () => {}
    a.line.readAnswer = new Promise((resolve) => (answer = resolve))
    b.do(newNote('THREE'))
    await pass(SEEN)
    b.do({ type: 'noteDeleted', id: 'note-gone01' })
    await pass(SEEN)
    a.line.readAnswer = undefined
    answer()
    await pass(SEEN)
    expect(a.notes().toSorted()).toEqual(['ONE', 'THREE'])
    expect(d.copies()).toEqual([])
  })
  it('is explained by the saves that the windows announced before a save read the file, which is the version that it learns', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    b.do(newNote('ONE', 'note-keep01'), newNote('TWO', 'note-gone01'))
    await pass(SEEN)
    expect(a.notes()).toEqual(['ONE', 'TWO'])
    b.do(newNote('FOUR'))
    await pass(450)
    // The save of this page finds the file changed, and reads it. The answer is on its way when the other window saves again.
    let answer = () => {}
    a.line.readAnswer = new Promise((resolve) => (answer = resolve))
    a.do(newNote('THREE'))
    await pass(450)
    b.do({ type: 'noteDeleted', id: 'note-gone01' })
    await pass(450)
    a.line.readAnswer = undefined
    answer()
    await pass(SEEN)
    expect(a.notes().toSorted()).toEqual(['FOUR', 'ONE', 'THREE'])
    expect(d.notes().toSorted()).toEqual(['FOUR', 'ONE', 'THREE'])
    expect(d.copies()).toEqual([])
  })
})
