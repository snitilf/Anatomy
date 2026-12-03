import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { OpenFailure, OpenPath } from '../workspace/bridge'
import { createMemoryFolder } from '../workspace/memoryFolder'
import { FolderPathDialog } from './FolderPathDialog'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  })
})

const field = () => screen.getByRole('textbox', { name: 'Folder path' })
const openButton = () => screen.getByRole('button', { name: 'Open' })
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

function shown(open: OpenPath = async () => 'missing') {
  const done = vi.fn()
  render(<FolderPathDialog open={open} done={done} />)
  return done
}

describe('the folder path dialog', () => {
  it('gives focus back to the element that had it when it closes', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const { unmount } = render(<FolderPathDialog open={async () => 'missing'} done={vi.fn()} />)
    expect(field()).toHaveFocus()
    unmount()
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it('has a title, a labelled field with focus, a hint, and no spelling help', () => {
    shown()
    expect(screen.getByRole('heading', { name: 'Open folder' })).toBeInTheDocument()
    expect(field()).toHaveFocus()
    expect(field()).toHaveAttribute('autocomplete', 'off')
    expect(field()).toHaveAttribute('autocapitalize', 'off')
    expect(field()).toHaveAttribute('spellcheck', 'false')
    expect(screen.getByText('The full path of your project, for example ~/code/shop.')).toBeInTheDocument()
  })

  it('keeps Open off while the field is empty', () => {
    shown()
    expect(openButton()).toBeDisabled()
    type('   ')
    expect(openButton()).toBeDisabled()
    type('/home/me/shop')
    expect(openButton()).toBeEnabled()
  })

  it('opens on Enter and hands the folder on', async () => {
    const folder = createMemoryFolder('shop', new Map())
    const open = vi.fn<OpenPath>(async () => folder)
    const done = shown(open)
    type('/home/me/shop')
    fireEvent.submit(field().closest('form')!)
    await waitFor(() => expect(done).toHaveBeenCalledWith(folder))
    expect(open).toHaveBeenCalledWith('/home/me/shop')
  })

  it('opens with the button', async () => {
    const folder = createMemoryFolder('shop', new Map())
    const done = shown(async () => folder)
    type('/home/me/shop')
    fireEvent.click(openButton())
    await waitFor(() => expect(done).toHaveBeenCalledWith(folder))
  })

  it('cancels with the button and with Escape', () => {
    const done = shown()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(done).toHaveBeenLastCalledWith(undefined)
    fireEvent(screen.getByRole('dialog', { hidden: true }), new Event('cancel', { cancelable: true }))
    expect(done).toHaveBeenCalledTimes(2)
    expect(done).toHaveBeenLastCalledWith(undefined)
  })

  it.each<[OpenFailure, string]>([
    ['missing', 'No folder at that path.'],
    ['not-a-folder', 'That path is a file, not a folder.'],
    ['not-absolute', 'Type the full path.'],
    ['stopped', 'Anatomy stopped. Start it again.'],
  ])('shows %s under the field, keeps the text and the focus, and stays open', async (failure, message) => {
    const done = shown(async () => failure)
    type('somewhere')
    fireEvent.click(openButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(done).not.toHaveBeenCalled()
    expect(field()).toHaveValue('somewhere')
    await waitFor(() => expect(field()).toHaveFocus())
    expect(screen.queryByText(/The full path of your project/)).not.toBeInTheDocument()
    // Typing again clears the error.
    type('somewhere else')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('opens the path without the spaces around it, and keeps the ones inside', async () => {
    const open = vi.fn<OpenPath>(async () => 'missing')
    shown(open)
    type('  /home/me/my shop \t')
    fireEvent.click(openButton())
    await screen.findByRole('alert')
    expect(open).toHaveBeenCalledExactlyOnceWith('/home/me/my shop')
  })

  it('turns Open off while the bridge answers', async () => {
    let answer: (value: OpenFailure) => void = () => {}
    const open = vi.fn<OpenPath>(() => new Promise((resolve) => (answer = resolve)))
    shown(open)
    type('/home/me/shop')
    fireEvent.click(openButton())
    expect(openButton()).toBeDisabled()
    fireEvent.submit(field().closest('form')!)
    expect(open).toHaveBeenCalledTimes(1)
    answer('missing')
    await screen.findByRole('alert')
    expect(openButton()).toBeEnabled()
  })
})
