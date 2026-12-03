import { describe, expect, it } from 'vitest'
import { copyFile, FILES, versionOfText } from '../workspace/folder'
import { desk, newNote, now, pass, SEEN, setUpWindows } from '../test/windows'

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
    await pass(60_000)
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
    const text = d.disk.files.get(FILES.layer)!.text
    const layer = JSON.parse(text) as { notes: { id: string }[] }
    await d.disk.write(FILES.layer, text.replace('"notes": [', `"notes": [\n${JSON.stringify({ ...layer.notes[0], id: 'note-added', text: 'by hand' })},`))
    await pass(SEEN)
    expect(a.notes().toSorted()).toEqual(['ONE', 'by hand'])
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
