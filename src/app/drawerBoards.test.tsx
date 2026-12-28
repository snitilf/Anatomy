import 'fake-indexeddb/auto'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { stubMatchMedia } from '../test/matchMedia'
import { memoryFolderAccess } from '../test/memoryFolder'
import { openBoardText } from '../test/openText'
import { otherBoard } from '../test/otherBoard'
import { appWithPicker, installDialogStubs, opened, panel, resetBrowserStorage } from '../test/workspaceKit'
import { MID } from './useMid'

const real = window.matchMedia
beforeAll(installDialogStubs)
beforeEach(resetBrowserStorage)
afterEach(() => {
  window.matchMedia = real
})

it('starts every board with the drawer closed below the wide layout', async () => {
  window.matchMedia = stubMatchMedia((query) => query === MID).matchMedia
  appWithPicker(memoryFolderAccess(undefined))
  act(() => openBoardText(refundRaw, 'refund.board.json'))
  await opened()
  const drawer = () => document.querySelector('aside[data-drawer]')
  fireEvent.click(screen.getByRole('button', { name: 'Show sidebar' }))
  expect(drawer()).toHaveAttribute('data-open')
  act(() => openBoardText(otherBoard, 'other.board.json'))
  await panel().findByRole('heading', { name: 'Another board', hidden: true })
  expect(drawer()).not.toHaveAttribute('data-open')
})
