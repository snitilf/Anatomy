import { clsx } from 'clsx'
import { Copy } from '../icons/icons'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import { toast } from './toast'
import { useWorkspace } from './workspaceContext'

/** The one button of every notice about a board file that did not open: it copies what the agent needs to put the file right. */
export function CopyForAgent({ text }: { text: (folder: string | undefined) => string }) {
  const { folder } = useWorkspace()
  const copy = () => {
    // The copy runs first, inside the click, where the browser still allows it.
    void copyText(text(folder?.state === 'open' ? folder.name : undefined)).then((ok) => (ok ? toast('Copied') : toast.error('Could not copy')))
  }
  return (
    <button type="button" className={clsx(buttons.button, buttons.small)} onClick={copy}>
      <Copy size={14} />
      Copy for your agent
    </button>
  )
}
