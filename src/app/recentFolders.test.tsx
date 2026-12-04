import 'fake-indexeddb/auto'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import shopRaw from '../../e2e/fixtures/url-shortener.board.json?raw'
import type { Board } from '../board/schema'
import { withStore, FILES, type Folder, type FolderAccess, type RecentFolder } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess } from '../workspace/memoryFolder'
import { AppStoreProvider } from './AppStoreProvider'
import { press } from '../test/press'
import { Shell } from './Shell'
import { WorkspaceProvider } from './workspace'
import { boardMenu } from '../test/boardMenu'

const refund = JSON.parse(refundRaw) as Board
const shop = JSON.parse(shopRaw) as Board

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  })
})

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  sessionStorage.clear()
})

/** A folder with a board in it. */
const project = (name: string, raw = refundRaw) => createMemoryFolder(name, new Map([[FILES.board, { text: raw, lastModified: 1 }]]))
const gone = (folder: Folder): Folder => ({ ...folder, gone: async () => true })

interface RowOptions {
  path?: string
  /** When it was opened last, in milliseconds. */
  openedAt?: number
  /** Whether the folder is there but may not be read. */
  unreadable?: boolean
  /** What the folder says when asked whether it is gone. */
  gone?: boolean
  /** What opening it gives. */
  opens?: Awaited<ReturnType<RecentFolder['open']>>
}

/** The rows of a list that a test can read and change, as an access of a browser keeps them. */
function recents(...rows: [name: string, options?: RowOptions][]) {
  const list: RecentFolder[] = []
  const forgot: string[] = []
  const make = ([name, options = {}]: (typeof rows)[number], index: number): RecentFolder => ({
    key: `${index}:${name}`,
    name,
    ...(options.path === undefined ? {} : { path: options.path }),
    ...(options.openedAt === undefined ? {} : { openedAt: options.openedAt }),
    gone: vi.fn(async () => options.gone === true),
    unreadable: vi.fn(async () => options.unreadable === true),
    open: vi.fn(async () => options.opens ?? { folder: project(name) }),
    forget: vi.fn(async () => {
      forgot.push(name)
      list.splice(
        list.findIndex((row) => row.name === name),
        1,
      )
    }),
  })
  list.push(...rows.map(make))
  return { list, forgot }
}

function page(options: { access?: FolderAccess } & Partial<ReturnType<typeof recents>> & { picked?: Folder; remembered?: Folder } = {}) {
  const { list = [], picked, remembered } = options
  const access: FolderAccess = options.access ?? { ...memoryFolderAccess(picked, remembered), recent: async () => [...list] }
  return render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
}

const main = () => within(screen.getByRole('main'))
const list = () => main().findByRole('heading', { name: 'Recent folders' })

describe('the start screen without a recent folder', () => {
  it('shows no list and no heading for it', async () => {
    page()
    await main().findByRole('button', { name: 'Open folder' })
    expect(main().queryByRole('heading', { name: 'Recent folders' })).toBeNull()
  })

  it('shows none when the access cannot list folders', async () => {
    page({ access: memoryFolderAccess(undefined) })
    await main().findByRole('button', { name: 'Open folder' })
    expect(main().queryByRole('heading', { name: 'Recent folders' })).toBeNull()
  })
})

describe('the recent folders on the start screen', () => {
  it('are listed under the main action, each as a button named for its folder, with its path beside it', async () => {
    page(recents(['shop', { path: '/code/shop' }], ['blog']))
    await list()
    const rows = main()
      .getAllByRole('listitem')
      .filter((item) => item.closest('[aria-labelledby="recent-folders-title"]'))
    expect(rows).toHaveLength(2)
    expect(within(rows[0]!).getByRole('button', { name: 'Open shop' })).toBeInTheDocument()
    expect(rows[0]).toHaveTextContent('shop')
    expect(rows[0]).toHaveTextContent('/code/shop')
    expect(within(rows[1]!).getByRole('button', { name: 'Open blog' })).toBeInTheDocument()
    expect(rows[1]).not.toHaveTextContent('/')
  })

  it('open the folder with one click', async () => {
    const { list: rows } = recents(['shop', { path: '/code/shop', opens: { folder: project('shop', shopRaw) } }])
    page({ list: rows })
    fireEvent.click(await main().findByRole('button', { name: 'Open shop' }))
    expect(await screen.findAllByRole('heading', { name: shop.title })).not.toHaveLength(0)
  })

  it('ask for permission in the click itself, before anything else waits', async () => {
    const { list: rows } = recents(['shop'])
    page({ list: rows })
    fireEvent.click(await main().findByRole('button', { name: 'Open shop' }))
    expect(rows[0]!.open).toHaveBeenCalledOnce()
  })

  it('say nothing, and stay, when the user does not allow the folder', async () => {
    const { list: rows } = recents(['shop', { opens: 'denied' }])
    page({ list: rows })
    fireEvent.click(await main().findByRole('button', { name: 'Open shop' }))
    await waitFor(() => expect(rows[0]!.open).toHaveBeenCalled())
    expect(main().getByRole('button', { name: 'Open shop' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })

  it('say that a folder with a path is not there, in its row, and offer to remove it', async () => {
    page(recents(['shop', { path: '/code/shop', gone: true }], ['blog']))
    const row = (await main().findByText('Anatomy could not find the folder at /code/shop.')).closest('li')!
    expect(within(row).queryByRole('button', { name: 'Open shop' })).toBeNull()
    expect(within(row).getByRole('button', { name: 'Remove from the list' })).toBeInTheDocument()
    expect(main().getByRole('button', { name: 'Open blog' })).toBeInTheDocument()
  })

  it('say that a picked folder is not there, by its name', async () => {
    page(recents(['shop', { gone: true }]))
    expect(await main().findByText('Anatomy could not find the folder shop.')).toBeInTheDocument()
  })

  it('say it in the row when the folder is gone by the time of the click', async () => {
    const { list: rows } = recents(['shop', { path: '/code/shop', opens: 'gone' }])
    page({ list: rows })
    fireEvent.click(await main().findByRole('button', { name: 'Open shop' }))
    expect(await main().findByText('Anatomy could not find the folder at /code/shop.')).toBeInTheDocument()
    expect(main().queryByRole('heading', { name: /has no board yet/ })).toBeNull()
  })

  it('lose a row when it is removed, and forget the folder', async () => {
    const found = recents(['shop', { gone: true }], ['blog'])
    page(found)
    fireEvent.click(await main().findByRole('button', { name: 'Remove from the list' }))
    await waitFor(() => expect(main().queryByText('Anatomy could not find the folder shop.')).toBeNull())
    expect(found.forgot).toEqual(['shop'])
    expect(main().getByRole('button', { name: 'Open blog' })).toBeInTheDocument()
  })

  it('show five folders, one with a long name and a long path', async () => {
    const long = 'a-very-long-folder-name-that-goes-on-and-on-and-on-and-on-and-on-and-on-and-on'
    page(recents([long, { path: `/Users/someone/Documents/GitHub/${long}/${long}` }], ['two'], ['three'], ['four'], ['five']))
    await list()
    expect(main().getByRole('button', { name: `Open ${long}` })).toBeInTheDocument()
    expect(main().getAllByRole('button', { name: /^Open (?!folder$|file$)/ })).toHaveLength(5)
  })
})

describe('two recent folders with one name', () => {
  const HOUR = 3_600_000
  const rowOf = (name: string, index: number) => {
    const opens = main().getAllByRole('button', { name: `Open ${name}` })
    return opens[index]!.closest('li')!
  }

  it('say when each was opened last, so they read differently', async () => {
    const now = Date.now()
    page(recents(['shop', { openedAt: now - 2 * HOUR }], ['shop', { openedAt: now - 72 * HOUR }]))
    await list()
    expect(rowOf('shop', 0)).toHaveTextContent('Opened 2 hours ago')
    expect(rowOf('shop', 1)).toHaveTextContent('Opened 3 days ago')
  })

  it('show the path of a folder that has one, and the time beside it', async () => {
    page(recents(['shop', { path: '/code/shop', openedAt: Date.now() - 2 * HOUR }]))
    await list()
    expect(rowOf('shop', 0)).toHaveTextContent('/code/shop')
    expect(rowOf('shop', 0)).toHaveTextContent('Opened 2 hours ago')
  })

  it('say nothing of the time of a folder that an older page listed', async () => {
    page(recents(['shop']))
    await list()
    expect(rowOf('shop', 0)).not.toHaveTextContent(/Opened/)
  })
})

describe('a folder name with characters that change how text reads', () => {
  it('shows without them in the list, the name of the button and the message of a folder that is gone', async () => {
    page(recents(['sh\u202eop', { path: '/code/sh\u202eop', gone: true }], ['bl\u2066og']))
    const row = (await main().findByText('Anatomy could not find the folder at /code/shop.')).closest('li')!
    expect(row).toHaveTextContent('shop')
    expect(row.textContent).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/u)
    expect(main().getByRole('button', { name: 'Open blog' })).toBeInTheDocument()
  })
})

describe('a folder name with a control character, where the start screen names the folder', () => {
  it('says the folder has no board by the name without it', async () => {
    page({ picked: createMemoryFolder('sh\u202eop') })
    fireEvent.click(await main().findByRole('button', { name: 'Open folder' }))
    expect(await main().findByRole('heading', { level: 1, name: 'shop has no board yet.' })).toBeInTheDocument()
  })
})

describe('a folder that is there but may not be read', () => {
  it('says so in its row, and keeps Open to try again', async () => {
    page(recents(['shop', { path: '/code/shop', unreadable: true }]))
    const row = (await main().findByText('Anatomy has no permission to read the folder at /code/shop.')).closest('li')!
    expect(within(row).getByRole('button', { name: 'Open shop' })).toBeInTheDocument()
    expect(main().queryByText(/could not find/)).toBeNull()
  })

  it('says so in the row when the click finds it out', async () => {
    const { list: rows } = recents(['shop', { path: '/code/shop', opens: 'unreadable' }])
    page({ list: rows })
    fireEvent.click(await main().findByRole('button', { name: 'Open shop' }))
    expect(await main().findByText('Anatomy has no permission to read the folder at /code/shop.')).toBeInTheDocument()
    expect(main().queryByText(/could not find/)).toBeNull()
  })
})

describe('the remembered folder that is not there any more', () => {
  it('is said at the top of the start screen with its path, and what to do', async () => {
    const folder = { ...gone(project('shop')), path: '/code/shop' }
    page({ remembered: folder })
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    expect(await main().findByRole('heading', { level: 1, name: 'Anatomy could not find the folder at /code/shop.' })).toBeInTheDocument()
    expect(main().getByText('If you moved or renamed it, open it again.')).toBeInTheDocument()
    expect(main().queryByText(/has no board yet/)).toBeNull()
    expect(main().getByRole('button', { name: 'Open folder' })).toBeInTheDocument()
  })

  it('is said by its name when it was picked', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    page({ remembered: gone(project('shop')) })
    expect(await main().findByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })).toBeInTheDocument()
  })

  it('is also said when the user picks a folder that is gone, which has no board file to read', async () => {
    page({ picked: gone(createMemoryFolder('shop')) })
    fireEvent.click(await main().findByRole('button', { name: 'Open folder' }))
    expect(await main().findByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })).toBeInTheDocument()
    expect(main().queryByText(/has no board yet/)).toBeNull()
  })

  it('still says a folder with no board has none', async () => {
    page({ picked: { ...createMemoryFolder('shop'), gone: async () => false } })
    fireEvent.click(await main().findByRole('button', { name: 'Open folder' }))
    expect(await main().findByRole('heading', { level: 1, name: 'shop has no board yet.' })).toBeInTheDocument()
  })

  it('goes when the user opens another folder', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    const found = recents(['blog', { opens: { folder: project('blog', shopRaw) } }])
    page({ remembered: gone(project('shop')), list: found.list })
    await main().findByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })
    fireEvent.click(await main().findByRole('button', { name: 'Open blog' }))
    expect(await screen.findAllByRole('heading', { name: shop.title })).not.toHaveLength(0)
  })

  it('goes when its row is removed from the list', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    page({ remembered: gone(project('shop')), ...recents(['shop', { gone: true }]) })
    await main().findByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })
    fireEvent.click(await main().findByRole('button', { name: 'Remove from the list' }))
    await waitFor(() => expect(main().queryByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })).toBeNull())
  })
})

describe('a remembered folder with a hidden character in its name', () => {
  it('goes from the title when its row is removed from the list', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    page({ remembered: gone(project('sh\u202eop')), ...recents(['sh\u202eop', { gone: true }]) })
    await main().findByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })
    fireEvent.click(await main().findByRole('button', { name: 'Remove from the list' }))
    await waitFor(() => expect(main().queryByRole('heading', { level: 1, name: 'Anatomy could not find the folder shop.' })).toBeNull())
  })
})

describe('a recent folder opened while notes are not saved', () => {
  const asks = () => screen.queryByRole('dialog', { name: `Leave ${refund.title} without saving?` })

  it('asks first, and keeps the notes when the user stays', async () => {
    const open = project('shop')
    const write = open.write.bind(open)
    const found = recents(['blog', { opens: { folder: project('blog', shopRaw) } }])
    page({ picked: open, list: found.list })
    fireEvent.click(await main().findByRole('button', { name: 'Open folder' }))
    await screen.findAllByRole('heading', { name: refund.title })
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    open.write = async (name, text, options) => {
      if (name === FILES.layer) throw new Error('disk full')
      return write(name, text, options)
    }
    const notes = within(screen.getByRole('complementary'))
    fireEvent.change(notes.getByRole('textbox', { name: 'Add a note' }), { target: { value: 'Only on this page' } })
    fireEvent.click(notes.getByRole('button', { name: 'Add' }))
    await screen.findByRole('alert')
    // The menu of the open board lists the same folders.
    press(boardMenu())
    fireEvent.click(await screen.findByRole('button', { name: 'Open blog' }))
    await waitFor(() => expect(asks()).not.toBeNull(), { timeout: 4000 })
    fireEvent.click(within(asks()!).getByRole('button', { name: 'Stay' }))
    expect(screen.getAllByRole('heading', { name: refund.title })).not.toHaveLength(0)
    expect(screen.getAllByText('Only on this page')).not.toHaveLength(0)
  })
})

describe('a save into a folder that is gone', () => {
  it('says so, and keeps Try again and Download a copy', async () => {
    let missing = false
    const open = { ...project('shop'), gone: async () => missing }
    const write = open.write.bind(open)
    open.write = async (name, text, options) => {
      if (name === FILES.layer && missing) throw new Error('no such folder')
      return write(name, text, options)
    }
    page({ picked: open })
    fireEvent.click(await main().findByRole('button', { name: 'Open folder' }))
    await screen.findAllByRole('heading', { name: refund.title })
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    missing = true
    const notes = within(screen.getByRole('complementary'))
    fireEvent.change(notes.getByRole('textbox', { name: 'Add a note' }), { target: { value: 'Written into nothing' } })
    fireEvent.click(notes.getByRole('button', { name: 'Add' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The folder shop is gone')
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(within(alert).getByRole('button', { name: 'Download a copy' })).toBeInTheDocument()
  })
})

describe('a recent folder that is gone, chosen in the Open menu over a board', () => {
  it('says so in a notice, and leaves the board open', async () => {
    const open = project('shop')
    const found = recents(['blog', { opens: 'gone' }])
    page({ picked: open, list: found.list })
    fireEvent.click(await main().findByRole('button', { name: 'Open folder' }))
    await screen.findAllByRole('heading', { name: refund.title })
    press(boardMenu())
    fireEvent.click(await screen.findByRole('button', { name: 'Open blog' }))
    expect(await screen.findByText('Anatomy could not find the folder blog.')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { name: refund.title })).not.toHaveLength(0)
  })
})
