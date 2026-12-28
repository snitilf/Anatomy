import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { copyText } from './clipboard'
import { downloadText } from './download'
import { AppStoreContext, createAppStore } from './store'
import { useWorkspace, WorkspaceContext } from './workspaceContext'
import { refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { NotesPage } from '../inspector/NotesPage'
import { PanelContext } from '../inspector/panelContext'
import { draftScope, dropDrafts, writeDraft } from '../workspace/drafts'
import { SendFoot } from './SendFoot'

vi.mock('./clipboard', () => ({ copyText: vi.fn(() => Promise.resolve(true)) }))
vi.mock('./download', () => ({ downloadText: vi.fn() }))

const now = new Date('2026-11-28T10:00:00.000Z')
const write = vi.fn((_name: string, _text: string) => Promise.resolve(true))

function InFolder({ children }: { children: ReactNode }) {
  const workspace = useWorkspace()
  return (
    <WorkspaceContext.Provider value={{ ...workspace, origin: 'folder', folder: { state: 'open' } as never, writeFolderFile: write }}>
      {children}
    </WorkspaceContext.Provider>
  )
}

/** The foot of the notes of a board with one question, which is not sent. */
function open(folder: boolean, asked = true, page = false) {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
  if (asked) store.dispatch({ type: 'noteAdded', kind: 'question', text: 'Why?', target: { type: 'board' }, id: 'note-aaaaaa', now })
  const foot = (
    <PanelContext.Provider value={{ choose: () => {}, headingRef: { current: null } }}>
      {page && <NotesPage />}
      <SendFoot />
    </PanelContext.Provider>
  )
  const view = render(
    <AppStoreContext.Provider value={store}>
      <Shellless>{folder ? <InFolder>{foot}</InFolder> : foot}</Shellless>
    </AppStoreContext.Provider>,
  )
  return { ...store, ...view }
}

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const written = () => write.mock.calls.filter(([name]) => name === 'feedback.json').map(([, text]) => JSON.parse(text) as { items: { text: string }[] })

beforeEach(() => {
  dropDrafts(draftScope(undefined, refundBoard().id))
  window.localStorage.clear()
  vi.clearAllMocks()
  write.mockImplementation(() => Promise.resolve(true))
})

describe('after a send', () => {
  it('has the focus on what to do next, then what was sent, and shows no prompt that is in the clipboard', async () => {
    open(true)
    await press('Send 1 to agent')
    const status = await screen.findByRole('status')
    await waitFor(() => expect(status).toHaveFocus())
    expect(status.firstElementChild).toHaveTextContent('Prompt copied. Paste it to your agent.')
    expect(status).toHaveTextContent(/Sent 1 item$/)
    expect(screen.queryByLabelText('Prompt')).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy prompt' })).toBeInTheDocument()
  })

  it('asks for the prompt to be copied by hand when the copy failed, in a download too', async () => {
    vi.mocked(copyText).mockResolvedValueOnce(false)
    open(false)
    await press('Download 1 for agent')
    const status = await screen.findByRole('status')
    expect(status.firstElementChild).toHaveTextContent('Copy this prompt for your agent.')
    expect(status).toHaveTextContent('Sent 1 item. feedback.json is in your downloads.')
    expect(status.compareDocumentPosition(screen.getByLabelText('Prompt')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('a send that did not work', () => {
  it('says so, sends nothing, and tries again with the notes as they are by then', async () => {
    write.mockImplementation((name) => Promise.resolve(name !== 'feedback.json'))
    const { store, dispatch } = open(true)
    await press('Send 1 to agent')
    expect(screen.getByRole('alert')).toHaveTextContent('Could not write .anatomy/feedback.json.')
    expect(store.getState().layer!.sent).toBeUndefined()
    act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'One more.', target: { type: 'board' }, id: 'note-bbbbbb', now }))
    write.mockImplementation(() => Promise.resolve(true))
    await press('Try again')
    expect(
      written()
        .at(-1)!
        .items.map((i) => i.text),
    ).toEqual(['Why?', 'One more.'])
    expect(await screen.findByRole('status')).toHaveTextContent('Sent 2 items')
  })

  it('can be a download instead', async () => {
    write.mockImplementation((name) => Promise.resolve(name !== 'feedback.json'))
    open(true)
    await press('Send 1 to agent')
    await press('Download instead')
    expect(vi.mocked(downloadText)).toHaveBeenCalledWith('feedback.json', expect.stringContaining('Why?'))
    expect(await screen.findByRole('status')).toHaveTextContent('feedback.json is in your downloads.')
  })

  const copiedLast = () => vi.mocked(copyText).mock.calls.at(-1)![0]
  const downloads = 'It is in my Downloads folder'

  /** Leaves the page of the notes, and opens it again with the same layer. */
  const reopen = (before: ReturnType<typeof open>) => {
    const { layer } = before.store.getState()
    before.unmount()
    const again = open(true, false)
    act(() => again.dispatch({ type: 'boardOpened', board: refundBoard(), layer: layer!, warnings: [], now }))
    return again
  }

  const sendAsDownload = async () => {
    write.mockImplementation((name) => Promise.resolve(name !== 'feedback.json'))
    const page = open(true)
    await press('Send 1 to agent')
    await press('Download instead')
    return page
  }

  it('then copies a prompt that says where the file is, until a send reaches the folder again', async () => {
    write.mockImplementation((name) => Promise.resolve(name !== 'feedback.json'))
    const first = open(true)
    await press('Send 1 to agent')
    await press('Download instead')
    expect(copiedLast()).toContain(downloads)
    await press('Copy prompt')
    expect(copiedLast()).toContain(downloads)

    // The page of the notes was left and opened again.
    reopen(first)
    await press('Copy prompt')
    expect(copiedLast()).toContain(downloads)

    write.mockImplementation(() => Promise.resolve(true))
    await press('Send again')
    expect(copiedLast()).not.toContain(downloads)
    await press('Copy prompt')
    expect(copiedLast()).not.toContain(downloads)
  })

  it('copies that prompt again with browser storage switched off', async () => {
    const denied = () => {
      throw new Error('denied')
    }
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied)
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied)
    onTestFinished(() => {
      get.mockRestore()
      set.mockRestore()
    })
    reopen(await sendAsDownload())
    await press('Copy prompt')
    expect(copiedLast()).toContain(downloads)
  })

  it('copies that prompt in one checkout after a download in another checkout of the same board', async () => {
    const first = await sendAsDownload()
    const { layer } = first.store.getState()
    first.unmount()
    const second = await sendAsDownload()
    second.unmount()
    const again = open(true, false)
    act(() => again.dispatch({ type: 'boardOpened', board: refundBoard(), layer: layer!, warnings: [], now }))
    await press('Copy prompt')
    expect(copiedLast()).toContain(downloads)
  })
})

describe('opened again with no answer yet', () => {
  it('says it waits for the agent, not that there is nothing to send, and can send again', async () => {
    const first = open(true)
    await press('Send 1 to agent')
    const { layer } = first.store.getState()
    first.unmount()
    const again = open(true, false)
    act(() => again.dispatch({ type: 'boardOpened', board: refundBoard(), layer: layer!, warnings: [], now }))
    expect(screen.getByText('Waiting for 1 answer.')).toBeInTheDocument()
    expect(screen.queryByText('Nothing new to send.')).toBeNull()
    await press('Send again')
    expect(written()).toHaveLength(2)
    expect(written()[1]!.items.map((i) => i.text)).toEqual(['Why?'])
  })
})

describe('with every item answered', () => {
  it('says there is nothing new and when the last send was, and copies the prompt once more', async () => {
    const { dispatch, store } = open(true)
    await press('Send 1 to agent')
    const board = refundBoard()
    board.revision += 1
    board.responses = {
      respondsTo: store.getState().layer!.sent!.feedbackId,
      items: [{ feedbackId: 'note-aaaaaa', status: 'answered', text: 'Because.', changed: [] }],
    }
    act(() => dispatch({ type: 'boardOpened', board, warnings: [], previous: refundBoard(), now }))
    expect(screen.getByRole('status')).toHaveTextContent(/^Nothing new to send\.Last sent .+\.$/)
    expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull()
    vi.mocked(copyText).mockClear()
    await press('Copy prompt')
    expect(vi.mocked(copyText)).toHaveBeenCalledWith(expect.stringContaining('.anatomy/feedback.json'))
  })
})

it('is not there before there is something to send', () => {
  const { container } = open(true, false)
  expect(container).toBeEmptyDOMElement()
})

describe('a saved note whose field is open with words that are not saved', () => {
  const field = () => screen.getByRole('textbox', { name: 'Edit question' })
  const change = (text: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Edit question' }))
    fireEvent.change(field(), { target: { value: text } })
  }

  it('is left out, the foot says so, and a press on it leads to the field', async () => {
    const { store } = open(true, true, true)
    expect(screen.queryByRole('button', { name: /^Leaves out/ })).toBeNull()
    change('Why so late?')
    act(() => field().blur())
    await press('Leaves out 1 not finished')
    await waitFor(() => expect(field()).toHaveFocus())
    // The send is not held back, and hands over what is saved. The words stay in their field.
    await press('Send 1 to agent')
    expect(written()[0]!.items.map((i) => i.text)).toEqual(['Why?'])
    expect(field()).toHaveValue('Why so late?')
    expect(store.getState().layer!.notes.map((n) => n.text)).toEqual(['Why?'])
  })

  it('is said beside Send again too, in a section that was closed', async () => {
    const first = open(true, true, true)
    await press('Send 1 to agent')
    const { layer } = first.store.getState()
    first.unmount()
    const again = open(true, false, true)
    act(() => again.dispatch({ type: 'boardOpened', board: refundBoard(), layer: layer!, warnings: [], now }))
    change('Why so late?')
    fireEvent.click(screen.getByRole('button', { name: /^Waiting for agent/ }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit question' })).toBeNull())
    await press('Leaves out 1 not finished')
    await waitFor(() => expect(field()).toHaveFocus())
    expect(field()).toHaveValue('Why so late?')
  })

  it('is counted with the words that are on the page as not finished, and is gone from the count once it is saved', () => {
    const { store } = open(true, true, true)
    act(() => {
      writeDraft(draftScope(undefined, store.getState().board!.id), { key: 'note-draft01', at: 1, kind: 'note', target: { type: 'board' }, text: 'Half' })
    })
    change('Why so late?')
    expect(screen.getByRole('button', { name: /^Not finished/ })).toHaveTextContent('1')
    expect(screen.getByRole('button', { name: 'Leaves out 2 not finished' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('button', { name: 'Leaves out 1 not finished' })).toBeInTheDocument()
  })
})
