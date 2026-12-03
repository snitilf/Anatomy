/**
 * The steps of the fold of the top bar, in the order it takes them as the room gets smaller:
 * the word Search goes, then its key cap, then where the selection sits, and last the labels of the places, all of them together,
 * so nothing shifts when the page lights another place.
 */
export const STAGES = ['word', 'keys', 'trail', 'labels'] as const
export type Stage = (typeof STAGES)[number]

/** What the bar says about itself at one step: a name is cut by the lack of room, or the row spills out of its own side. */
export interface Fit {
  cut: boolean
  spills: boolean
}

/**
 * Finds the least fold that fits. It always starts from the loose layout, so a step comes back as soon as there is room.
 * The first two steps answer a name that is cut, because a cut name is the first sign of too little room. The later ones answer
 * a row that does not fit even with its names at their least width.
 * `apply` puts a step on the bar, and `measure` reads the bar as it stands. The answer is the step that was last applied.
 */
export function foldStage(measure: () => Fit, apply: (stage: Stage | undefined) => void): Stage | undefined {
  apply(undefined)
  let now: Stage | undefined
  for (const stage of STAGES) {
    const fit = measure()
    const needed = stage === 'word' || stage === 'keys' ? fit.cut || fit.spills : fit.spills
    if (!needed) break
    apply(stage)
    now = stage
  }
  return now
}
