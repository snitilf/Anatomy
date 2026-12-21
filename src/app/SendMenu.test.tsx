import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { copyText } from './clipboard'
import { SendMenu } from './SendMenu'
import { AppStoreContext, createAppStore } from './store'
import { useWorkspace, WorkspaceContext } from './workspaceContext'

vi.mock('./clipboard', () => ({ copyText: vi.fn(() => Promise.resolve(true)) }))
vi.mock('./download', () => ({ downloadText: vi.fn() }))

const now = new Date('2026-11-28T10:00:00.000Z')

function InFolder({ children }: { children: ReactNode }) {
  const workspace = useWorkspace()
  return (
    <WorkspaceContext.Provider value={{ ...workspace, origin: 'folder', folder: { state: 'open' } as never, writeFolderFile: () => Promise.resolve(true) }}>
      {children}
    </WorkspaceContext.Provider>
  )
}

async function open(folder: boolean) {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
  store.dispatch({ type: 'noteAdded', kind: 'question', text: 'Why?', target: { type: 'board' }, id: 'note-aaaaaa', now })
  const menu = <SendMenu />
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>{folder ? <InFolder>{menu}</InFolder> : menu}</Shellless>
    </AppStoreContext.Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /^Send to agent/ }))
  await screen.findByRole('dialog')
}

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

beforeEach(() => window.localStorage.clear())

describe('after a send', () => {
  it('says to paste the prompt first, then what was sent, then the prompt with nothing under it', async () => {
    await open(true)
    await press('Send')
    const status = await screen.findByRole('status')
    expect(status).toHaveFocus()
    expect(status.firstElementChild).toHaveTextContent('Prompt copied. Paste it to your agent.')
    expect(status).toHaveTextContent('Sent 1 item.anatomy/feedback.json')
    const prompt = screen.getByLabelText('Prompt')
    expect(follows(status, prompt)).toBe(true)
    expect(screen.getByRole('dialog').lastElementChild).toContainElement(prompt)
  })

  it('asks for the prompt to be copied by hand when the copy failed, in a download too', async () => {
    vi.mocked(copyText).mockResolvedValueOnce(false)
    await open(false)
    await press('Download and copy')
    const status = await screen.findByRole('status')
    expect(status.firstElementChild).toHaveTextContent('Copy this prompt and give it to your agent.')
    expect(status).toHaveTextContent('Sent 1 itemDownloaded feedback.json.')
    expect(screen.getByRole('dialog').lastElementChild).toContainElement(screen.getByLabelText('Prompt'))
  })
})

describe('opened again with no answer yet', () => {
  it('says it waits for the agent, and not that there is nothing to send', async () => {
    await open(true)
    await press('Send')
    await screen.findByRole('status')
    await press('Send to agent, waiting for the agent')
    await press('Send to agent, waiting for the agent')
    const head = screen.getByText('Waiting for the agent.', { selector: 'p' })
    expect(follows(head, screen.getByText('Give it this prompt if you have not yet.'))).toBe(true)
    expect(follows(screen.getByLabelText('Prompt'), screen.getByText('1 item has no answer yet.'))).toBe(true)
    expect(screen.getByRole('button', { name: 'Send again' })).toBeInTheDocument()
    expect(screen.queryByText('Nothing new to send.')).toBeNull()
  })
})
