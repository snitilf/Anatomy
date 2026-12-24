import { readFile } from 'node:fs/promises'
import { openBoardNotes } from '../src/test/boardNotes.ts'
import { expect, test } from './test.ts'
import { cardTransform, drag, grabbable, openKept, settleMap, standInFolder, storedLayer } from './helpers.ts'
import type { Page } from '@playwright/test'

// The key src/workspace/testFolder.ts reads. The e2e build stands in a folder kept in localStorage for a project folder.
const KEY = 'anatomy:test-folder'

test('folder mode: open the repository, move a card, reload, the place is kept, and undo works', async ({ page }) => {
  const board = await readFile('e2e/fixtures/url-shortener.board.json', 'utf8')
  await standInFolder(page, board, 'shortener')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await page.waitForTimeout(400)
  expect(Object.keys((await storedLayer(page))?.positions ?? {})).toEqual([])

  const spot = await grabbable(page)
  const start = await cardTransform(page, spot.id)
  await drag(page, spot, 120, 60)
  const moved = await cardTransform(page, spot.id)
  expect(moved).not.toBe(start)
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  // The name of the board says which folder it came from.
  await expect(page.locator('[data-board-menu]')).toHaveAttribute('aria-description', 'From shortener')
  // The dropped card is saved at its place.
  await expect.poll(async () => Object.keys((await storedLayer(page))?.positions ?? {})).toContain(spot.id)

  await page.reload()
  await expect(page.locator(`.react-flow__node-card[data-id="${spot.id}"]`)).toBeVisible()
  expect(await cardTransform(page, spot.id)).toBe(moved)

  // Undo after the reload starts with the next change.
  await settleMap(page)
  const next = await grabbable(page)
  const before = await cardTransform(page, next.id)
  await drag(page, next, -80, 40)
  const after = await cardTransform(page, next.id)
  expect(after).not.toBe(before)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => cardTransform(page, next.id)).toBe(before)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(() => cardTransform(page, next.id)).toBe(after)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => cardTransform(page, next.id)).toBe(before)
  await expect.poll(async () => (await storedLayer(page))?.positions[spot.id]).toBeDefined()
})

test('Copy prompt says that it also added the agent files to .anatomy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ name: 'shop', files: {}, remembered: false }))
  }, KEY)
  await page.goto('/')
  await page.getByRole('main').getByRole('button', { name: 'Copy prompt' }).click()
  await expect(page.locator('[data-sonner-toast]')).toContainText('Prompt copied. Agent files added to .anatomy/.')
  const files = await page.evaluate((key) => Object.keys((JSON.parse(localStorage.getItem(key) ?? '{}') as { files: object }).files), KEY)
  expect(files).toEqual(expect.arrayContaining(['README.md', 'board.schema.json', 'anatomy.mjs']))
})

test('Copy prompt says so when the agent files could not be written', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ name: 'shop', files: {}, remembered: false }))
  }, KEY)
  await page.goto('/')
  const button = page.getByRole('main').getByRole('button', { name: 'Copy prompt' })
  await expect(button).toBeVisible()
  // The folder refuses every write from here on.
  await page.evaluate((key) => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === key) throw new Error('The folder is read only.')
      return set.call(this, name, value)
    }
  }, KEY)
  await button.click()
  const toast = page.locator('[data-sonner-toast]')
  await expect(toast).toContainText('Prompt copied. Could not add the agent files to .anatomy/.')
  await expect(toast).not.toContainText('added to')
})

test.describe('notes are never replaced unseen', () => {
  test.beforeEach(({ context }) => context.addInitScript(openBoardNotes))

  type Files = Record<string, { text: string; lastModified: number }>
  const filesOf = (page: Page) => page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { files: Files }).files, KEY)
  const notesIn = async (page: Page, file: string) => {
    const text = (await filesOf(page))[file]?.text ?? ''
    try {
      return (JSON.parse(text) as { notes: { text: string }[] }).notes.map((n) => n.text).sort()
    } catch {
      return text
    }
  }
  /** Writes a file as a program outside Anatomy would. */
  const put = (page: Page, file: string, text: string) =>
    page.evaluate(
      ([key, name, content]) => {
        const stored = JSON.parse(localStorage.getItem(key)!) as { files: Files }
        stored.files[name] = { text: content, lastModified: Date.now() }
        localStorage.setItem(key, JSON.stringify(stored))
      },
      [KEY, file, text] as const,
    )
  const start = async (page: Page, files: Record<string, string>) => {
    const stored = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { text, lastModified: 1 }]))
    await page.addInitScript(
      ([key, value]) => {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
      },
      [KEY, JSON.stringify({ name: 'shop', files: stored, remembered: false })] as const,
    )
    await open(page)
  }
  const open = async (page: Page) => {
    await page.goto('/')
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  }
  const inspector = (page: Page) => page.getByTestId('inspector')
  const addNote = async (page: Page, text: string) => {
    await inspector(page).getByRole('textbox', { name: 'Add a note' }).fill(text)
    await inspector(page).getByRole('button', { name: 'Add', exact: true }).click()
    await expect(inspector(page).getByRole('region', { name: 'Notes' }).getByText(text)).toBeVisible()
  }
  const boardText = async (id: string, title: string, revision: number) => {
    const board = JSON.parse(await readFile('e2e/fixtures/url-shortener.board.json', 'utf8')) as object
    return JSON.stringify({ ...board, id, title, revision })
  }

  test('the board changes twice, and the note of the first board comes back', async ({ page }) => {
    await start(page, { 'board.json': await boardText('first-board', 'First board', 1) })
    await addNote(page, 'On the first board')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['On the first board'])

    await put(page, 'board.json', await boardText('second-board', 'Second board', 2))
    await expect(inspector(page).getByRole('heading', { name: 'Second board' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Your notes on the earlier board are kept, and return with it.')).toBeVisible()
    await addNote(page, 'On the second board')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['On the second board'])
    expect(await notesIn(page, 'kept/parked.first-board.json')).toEqual(['On the first board'])

    await put(page, 'board.json', await boardText('first-board', 'First board', 3))
    await expect(inspector(page).getByRole('heading', { name: 'First board' })).toBeVisible({ timeout: 15_000 })
    await expect(inspector(page).getByRole('region', { name: 'Notes' }).getByText('On the first board')).toBeVisible()
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['On the first board'])
    expect(await notesIn(page, 'kept/parked.second-board.json')).toEqual(['On the second board'])
  })

  test('two windows on one folder keep the notes of both', async ({ page, context }) => {
    await start(page, { 'board.json': await boardText('first-board', 'First board', 1) })
    const other = await context.newPage()
    // The folder is remembered, so the second window opens it by itself.
    await other.goto('/')
    await expect(other.locator('.react-flow__node-card').first()).toBeVisible()
    await addNote(page, 'From window one')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['From window one'])
    await addNote(other, 'From window two')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['From window one', 'From window two'])
    // The window that met the other one shows its note too, and the next save of the first window has all of them.
    await expect(inspector(other).getByRole('region', { name: 'Notes' }).getByText('From window one')).toBeVisible()
    await addNote(page, 'And one more')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['And one more', 'From window one', 'From window two'])
    await expect(inspector(page).getByRole('region', { name: 'Notes' }).getByText('From window two')).toBeVisible()
  })

  test('two problems in a row leave both texts on disk', async ({ page }) => {
    await start(page, { 'board.json': await boardText('first-board', 'First board', 1), 'layer.json': '{ first problem' })
    await addNote(page, 'Mine')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['Mine'])
    await put(page, 'layer.json', '{ second problem')
    await addNote(page, 'Mine too')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['Mine', 'Mine too'])
    const copies = Object.entries(await filesOf(page)).filter(([name]) => name.startsWith('kept/copy.'))
    expect(copies.map(([, file]) => file.text).sort()).toEqual(['{ first problem', '{ second problem'])
    for (const [name] of copies) await expect(page.getByText(`It is kept as ${name}.`)).toBeVisible()
  })

  test('an open editor does not write over the words of another window', async ({ page, context }) => {
    await start(page, { 'board.json': await boardText('first-board', 'First board', 1) })
    await addNote(page, 'First words')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['First words'])
    const other = await context.newPage()
    await other.goto('/')
    const edit = async (on: Page, name: string | RegExp) => {
      const notes = inspector(on).getByRole('region', { name: 'Notes' })
      await notes.getByText(name).hover()
      await notes.getByRole('button', { name: /^Edit/ }).click()
      return inspector(on).getByRole('textbox', { name: 'Edit note' })
    }
    await edit(page, 'First words')
    await (await edit(other, 'First words')).fill('Words of window two')
    await other.keyboard.press('ControlOrMeta+Enter')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['Words of window two'])
    // A save of the first window brings the new words in, under its open editor.
    await inspector(page).getByRole('textbox', { name: 'Add a note' }).fill('Another note')
    await inspector(page).getByRole('button', { name: 'Add', exact: true }).click()
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['Another note', 'Words of window two'])
    await inspector(page).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(inspector(page).getByRole('region', { name: 'Notes' }).getByText('Words of window two')).toBeVisible()
    await addNote(page, 'And one more')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['And one more', 'Another note', 'Words of window two'])
  })

  test('notes this browser holds for the folder board stay apart from the notes of the folder', async ({ page }) => {
    const board = await boardText('first-board', 'First board', 1)
    const notes = () => inspector(page).getByRole('region', { name: 'Notes' })
    await openKept(page, board)
    await addNote(page, 'In this browser')
    await expect(page.locator('[data-save-state="saved"]')).toBeAttached()

    // The same project is opened as the command opens it.
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
      KEY,
      JSON.stringify({ name: 'shop', files: { 'board.json': { text: board, lastModified: 1 } }, remembered: false }),
    ] as const)
    await open(page)
    await expect(page.locator('[data-board-menu]')).toHaveAttribute('aria-description', 'From shop')
    await expect(notes().getByText('In this browser')).toHaveCount(0)
    await addNote(page, 'In the folder')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['In the folder'])

    await page.locator('[data-board-menu]').click()
    await page.getByRole('dialog', { name: 'Open' }).getByRole('button', { name: 'Home' }).click()
    await page.getByRole('button', { name: 'Open First board' }).click()
    await expect(notes().getByText('In this browser')).toBeVisible()
    await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
    await page.reload()
    await expect(notes().getByText('In this browser')).toBeVisible()
    await expect(notes().getByText('In the folder')).toHaveCount(0)
    expect(await notesIn(page, 'layer.json')).toEqual(['In the folder'])
  })

  /** From now on every write to the folder fails. */
  const refuseWrites = (page: Page) =>
    page.evaluate((key) => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (name: string, value: string) {
        if (name === key) throw new Error('The folder is read only.')
        return set.call(this, name, value)
      }
    }, KEY)

  test('work that is not saved is left only when the user says so', async ({ page }) => {
    await start(page, { 'board.json': await boardText('first-board', 'First board', 1) })
    await addNote(page, 'Saved')
    await expect.poll(() => notesIn(page, 'layer.json')).toEqual(['Saved'])
    await refuseWrites(page)
    await addNote(page, 'Not saved')
    await expect(page.getByRole('alert')).toContainText('Not saved')
    const openOther = async () => {
      await page.locator('[data-board-menu]').click()
      await page.getByRole('dialog', { name: 'Open' }).getByRole('button', { name: 'Anatomy itself' }).click()
    }
    await openOther()
    const dialog = page.getByRole('dialog', { name: 'Leave First board without saving?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Stay' }).click()
    await expect(inspector(page).getByRole('heading', { name: 'First board' })).toBeVisible()
    await expect(inspector(page).getByRole('region', { name: 'Notes' }).getByText('Not saved')).toBeVisible()
    await openOther()
    await expect(dialog).toBeVisible()
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download' }).click()
    expect((await download).suggestedFilename()).toMatch(/^anatomy-first-board-/)
    await dialog.getByRole('button', { name: 'Leave' }).click()
    await expect(inspector(page).getByRole('heading', { name: /How a board becomes a map/ })).toBeVisible()
    expect(await notesIn(page, 'layer.json')).toEqual(['Saved'])
  })

  test('why the work is not saved can be read with the pointer and with the keyboard', async ({ page }) => {
    await start(page, { 'board.json': await boardText('first-board', 'First board', 1) })
    await refuseWrites(page)
    await addNote(page, 'Mine')
    const alert = page.getByRole('alert')
    const words = alert.locator('[data-term]')
    const reason = page.getByRole('tooltip')
    // A screen reader hears the same reason, once.
    await expect(words).toHaveText('Not saved. The browser could not save.')
    await expect(reason).toHaveCount(0)

    await words.hover()
    await expect(reason).toHaveText('The browser could not save.')
    await page.mouse.move(700, 500)
    await expect(reason).toHaveCount(0)

    await alert.getByRole('button').first().focus()
    await page.keyboard.press('Shift+Tab')
    await expect(words).toBeFocused()
    await expect(reason).toHaveText('The browser could not save.')
  })
})
