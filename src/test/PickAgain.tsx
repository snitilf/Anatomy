import { otherBoard } from './otherBoard'
import { useAppDispatch } from '../app/store'
import { useWorkspace } from '../app/workspaceContext'

/** Buttons that open what the menus open while a board is open: the folder the access picks next, and a saved board. */
export function PickAgain() {
  const { openFolder, openSaved, openText, leave } = useWorkspace()
  const dispatch = useAppDispatch()
  return (
    <>
      <button onClick={openFolder}>Pick again</button>
      <button onClick={() => openSaved('other-board')}>Open saved</button>
      <button onClick={() => openText('example.json', otherBoard, 'example')}>Open example</button>
      <button onClick={() => leave(() => dispatch({ type: 'closed' }))}>Start screen</button>
    </>
  )
}
