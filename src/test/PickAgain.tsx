import { useEffect } from 'react'
import { otherBoard } from './otherBoard'
import { opener } from './openText'
import { useAppDispatch } from '../app/store'
import { useWorkspace } from '../app/workspaceContext'

/** Buttons that open what the menus open while a board is open: the recent folder, a saved board, and an example. */
export function PickAgain() {
  const { openRecent, openSaved, openText, leave } = useWorkspace()
  const dispatch = useAppDispatch()
  useEffect(() => {
    opener.open = openText
  }, [openText])
  return (
    <>
      <button onClick={() => openRecent('next')}>Pick again</button>
      <button onClick={() => openSaved('other-board')}>Open saved</button>
      <button onClick={() => openText('example.json', otherBoard)}>Open example</button>
      <button onClick={() => leave(() => dispatch({ type: 'closed' }))}>Start screen</button>
    </>
  )
}
