import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { createHash } from 'node:crypto'
import { expect, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { emptyLayer, serializeLayer, type Layer } from '../layer/model'
import { StorageError } from '../workspace/db'
import { copyFile, FILES, versionOfText, type FileName, type DirectoryHandle, type FileVersion, type Folder } from '../workspace/folder'
import { bridge } from './folderBridge'
import { openBoardFile } from './openFile'
import { otherBoard } from './otherBoard'
import { PickAgain } from './PickAgain'
import { createMemoryFolder, memoryFolderAccess, type MemoryFile } from '../workspace/memoryFolder'
import { folderKey, windowSaves } from '../workspace/saveLog'
import { AppStoreProvider } from '../app/AppStoreProvider'
import { Shell } from '../app/Shell'
import { AppStoreContext, createAppStore } from '../app/store'
import { WorkspaceProvider } from '../app/workspace'

/** What the tests of the workspace share: the memory folders, and the helpers that read the page. */
export const refund = JSON.parse(refundRaw) as { title: string; components: { id: string; label: string }[] }
export const panel = () => within(screen.getByTestId('inspector'))
export const opened = async () => within(await screen.findByTestId('inspector')).findByRole('heading', { name: refund.title })

export function installDialogStubs() {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  })
}

export function resetBrowserStorage() {
  bridge.access = undefined
  localStorage.clear()
  globalThis.indexedDB = new IDBFactory()
}

export function repo(files: Record<string, string> = { [FILES.board]: refundRaw }) {
  let time = 1000
  const map = new Map<string, MemoryFile>(Object.entries(files).map(([name, text]) => [name, { text, lastModified: time }]))
  return createMemoryFolder('shop', map, { clock: () => ++time })
}

export function app(access: ReturnType<typeof memoryFolderAccess>) {
  return render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
}

/** A folder in memory as the browser hands it over, with these files and folders in it. */
export function directory(name: string, files: Record<string, string> = {}, dirs: Record<string, DirectoryHandle> = {}): DirectoryHandle {
  const texts = new Map(Object.entries(files))
  const children = new Map(Object.entries(dirs))
  const missing = () => new DOMException('Missing', 'NotFoundError')
  return {
    kind: 'directory',
    name,
    async getDirectoryHandle(child, options) {
      let found = children.get(child)
      if (!found) {
        if (!options?.create) throw missing()
        found = directory(child)
        children.set(child, found)
      }
      return found
    },
    async getFileHandle(file, options) {
      if (!texts.has(file)) {
        if (!options?.create) throw missing()
        // As in the browser, opening a new file for a write creates it empty.
        texts.set(file, '')
      }
      return {
        getFile: async () => {
          const text = texts.get(file)
          if (text === undefined) throw missing()
          return new File([text], file, { lastModified: 1 })
        },
        createWritable: async () => {
          let text = ''
          return {
            write: async (data: string) => void (text += data),
            close: async () => void texts.set(file, text),
            abort: async () => undefined,
          }
        },
      }
    },
    async removeEntry(file) {
      if (!texts.delete(file)) throw missing()
    },
    async *keys() {
      yield* [...children.keys(), ...texts.keys()]
    },
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
  }
}

export const layerOf = (folder: ReturnType<typeof repo>) => JSON.parse(folder.files.get(FILES.layer)?.text ?? 'null') as { notes: { text: string }[] } | null

export async function addNote(text: string) {
  fireEvent.change(panel().getByRole('textbox', { name: 'Add a note' }), { target: { value: text } })
  fireEvent.click(panel().getByRole('button', { name: 'Add' }))
}

export const MARKED = '<!-- Written by Anatomy, which replaces this file when the format changes. Delete this line to keep your own version. -->\n\n'

/** A promise that a test ends. */
export function gated() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

export function appWithPicker(access: ReturnType<typeof memoryFolderAccess>) {
  return render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
        <PickAgain />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
}

/** The server of a folder stops when its layer is read. */
export function stopsAtLayer(folder: Folder) {
  const working = folder.read.bind(folder)
  vi.spyOn(folder, 'read').mockImplementation((name) => {
    if (name === FILES.layer) return Promise.reject(new StorageError('stopped', 'Anatomy stopped.'))
    return working(name)
  })
}

/** What a close or a reload asks the page. True when the page asks the browser to show its leave prompt. */
export function asksToStay() {
  const event = new Event('beforeunload', { cancelable: true })
  act(() => void window.dispatchEvent(event))
  return event.defaultPrevented
}

export const NOTHING = { ...emptyLayer((JSON.parse(refundRaw) as { id: string }).id) }
export const at = '2026-01-01T00:00:00.000Z'
export const noteOf = (text: string, id: string) =>
  ({ id, kind: 'note', text, target: { type: 'board' }, targetFingerprint: 'x', createdAt: at, updatedAt: at }) as const
export const mine = (folder: ReturnType<typeof repo>) => layerOf(folder)?.notes.map((n) => n.text)
export const onPage = (text: string) => within(panel().getByRole('region', { name: 'Notes' })).queryByText(text)
export const saved = () => waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
export const put = (folder: ReturnType<typeof repo>, name: FileName, text: string) => folder.files.set(name, { text, lastModified: 5 })
export const sha = (text: string) => createHash('sha256').update(text).digest('hex') as FileVersion
/** Another window of this browser saves the layer in the folder. Like every save, it tells the windows of the folder. */
export const addThere = (folder: ReturnType<typeof repo>, change: (layer: Layer) => Layer) => {
  const before = folder.files.get(FILES.layer)!.text
  const text = serializeLayer(change(JSON.parse(before) as Layer))
  put(folder, FILES.layer, text)
  windowSaves.announce(folderKey(folder), sha(before), sha(text))
}
export const plus = (text: string, id: string) => (layer: Layer) => ({ ...layer, notes: [...layer.notes, noteOf(text, id)] })
export const bad = '{ not json'
export const copyOf = async (text: string) => copyFile(await versionOfText(text))
export const notice = async () => screen.queryByText(`layer.json could not be read, so it was kept as ${await copyOf(bad)} and a new one starts.`)

export async function page(folder = repo()) {
  const store = createAppStore()
  const access = memoryFolderAccess(folder)
  render(
    <AppStoreContext.Provider value={store}>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
        <PickAgain />
      </WorkspaceProvider>
    </AppStoreContext.Provider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
  await opened()
  await saved()
  return { folder, access, ...store }
}

export const question = () => screen.queryByRole('dialog', { name: /without saving\?$/ })
export const answer = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }))
/** Answers the question that comes up while the work cannot be saved. */
export const leaveAnyway = async () => {
  await waitFor(() => expect(question()).not.toBeNull(), { timeout: 3000 })
  answer('Leave without saving')
}

/** A folder with a saved layer, and a page whose next save of it fails until `heal`. */
export async function failing(on?: ReturnType<typeof repo>) {
  const opened = await page(on)
  const { folder } = opened
  const working = folder.write.bind(folder)
  const broken = new Set<string>([FILES.layer])
  folder.write = async (name, text, options) => {
    if (broken.has(name)) throw new Error('disk full')
    return working(name, text, options)
  }
  await addNote('Kept in the page')
  await screen.findByRole('alert')
  // The button is waited for. While a save runs in the background, such as the retry that an open makes before it asks, the notice
  // gives way to the state of the save and comes back with the answer of the disk.
  const tryAgain = async () => fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  const heal = async () => {
    const button = await screen.findByRole('button', { name: 'Try again' })
    broken.clear()
    fireEvent.click(button)
  }
  return { ...opened, working, broken, heal, tryAgain }
}

/** The page gets no answer when it looks whether the layer file changed, so only a save can read the file. */
export const stopLooking = (folder: ReturnType<typeof repo>) => {
  const stat = folder.stat.bind(folder)
  vi.spyOn(folder, 'stat').mockImplementation((name) => (name === FILES.layer ? new Promise(() => {}) : stat(name)))
}

/** The window gains focus, so the page looks at the folder now, on timers that the test moves. */
export const looked = async (ms: number) => {
  fireEvent.focus(window)
  await act(() => vi.advanceTimersByTimeAsync(ms))
}

/** A page that cannot save, and a board in this browser to open. */
export async function unsaved() {
  const { openStore } = await import('../workspace/db')
  const store = await openStore()
  await store.saveBoard(JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0])
  store.close()
  const failed = await failing()
  const second = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
  return { ...failed, second }
}
export const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
// The inspector is not there for a moment while a board opens.
export const other = async () => within(await screen.findByTestId('inspector')).findByRole('heading', { name: 'Another board' })
/** Whether the page says that the work is not saved from now on, even for a moment. */
export const notSaved = () => {
  let said = false
  const look = () => (said ||= screen.queryByRole('alert')?.textContent?.includes('Not saved') ?? false)
  const watch = new MutationObserver(look)
  watch.observe(document.body, { childList: true, subtree: true, characterData: true })
  return () => {
    look()
    watch.disconnect()
    return said
  }
}
export const ways: [string, (o: Awaited<ReturnType<typeof unsaved>>) => void, () => Promise<unknown>][] = [
  ['a board file', () => act(() => openBoardFile(otherBoard, 'other.board.json')), other],
  [
    'another folder',
    ({ access, second }) => {
      access.pick = async () => second
      click('Pick again')
    },
    other,
  ],
  ['the same folder', () => click('Pick again'), opened],
  ['a board saved in this browser', () => click('Open saved'), other],
  ['an example', () => click('Open example'), other],
  ['the start screen', () => click('Start screen'), () => screen.findByRole('button', { name: 'Open folder' })],
]
