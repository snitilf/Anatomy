import { Suspense } from 'react'
import { ChunkBoundary } from './ChunkBoundary'
import { ExampleCards } from './ExampleCards'
import { lazyOrNothing } from './orNothing'
import { useWorkspace } from './workspaceContext'

const Steps = lazyOrNothing(() => import('./HowToDialog').then((m) => m.Steps))

/** The page with no map yet: an example to open at once, and how to map your own project. */
export function Welcome() {
  const { folder } = useWorkspace()
  return (
    <>
      <ExampleCards />
      {/* A folder open without a board has its own steps above: copy the prompt, and the map opens here. */}
      {folder?.state !== 'missing' && (
        <ChunkBoundary fallback={null}>
          <Suspense fallback={null}>
            <Steps />
          </Suspense>
        </ChunkBoundary>
      )}
    </>
  )
}
