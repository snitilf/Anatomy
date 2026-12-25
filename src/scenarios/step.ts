import { focusParts } from '../board/focusParts'
import type { Board, BoardWalkthrough } from '../board/schema'
import { isThing, type AppState } from '../app/state'

export interface PlayingStep {
  scenario: BoardWalkthrough
  index: number
  caption: string
  /** Parts and connections the step is about. Empty means the whole board. */
  highlight: ReadonlySet<string>
  /** Parts the camera frames: the highlighted parts and the ends of highlighted connections. */
  focusParts: string[]
  /**
   * Everything the step lights on the map: the parts it names, the connections it follows, and both ends of each, so
   * the caption never talks about a card that stays dimmed. The camera frames the same parts.
   */
  lit: ReadonlySet<string>
}

/** The step that is playing now, or undefined when no walkthrough plays. */
export function currentStep(state: { board: Board | undefined; walkthrough: AppState['walkthrough'] | undefined }): PlayingStep | undefined {
  const { board, walkthrough: playing } = state
  if (!board || !playing) return undefined
  const scenario = board.scenarios.find((s) => s.id === playing.id)
  const step = scenario?.steps[playing.step]
  if (!scenario || !step) return undefined
  const highlight = new Set(step.highlight)
  const framed = focusParts(board, step.highlight)
  return {
    scenario,
    index: playing.step,
    caption: step.caption,
    highlight,
    focusParts: framed,
    lit: new Set([...highlight, ...framed]),
  }
}

/** The command of the one main thing to do now: the main button of the walkthrough box, or to put everything away. */
export function mainCommand(state: AppState): string {
  const { board, walkthrough, selection } = state
  const step = currentStep({ board, walkthrough })
  if (!step) return 'zoom.fit'
  if (isThing(selection)) return 'goto.board'
  return step.index === step.scenario.steps.length - 1 ? 'walkthrough.close' : 'walkthrough.next'
}
