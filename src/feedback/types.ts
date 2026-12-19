/**
 * The feedback file, version 1 (`anatomy-feedback`). The app writes it when the user sends their marks to the agent.
 * Each item says what the user meant in terms of the board, never in pixels: a circle becomes the parts it encloses.
 * The agent answers each item by its `id` in the `responses` of the next revision.
 */

/** A part on the map, which is one of the board's components. */
export type PartRef = { type: 'component'; id: string; label: string }

/** One of the board's connections, with the components at its ends. */
export interface ConnectionRef {
  type: 'relationship'
  id: string
  label: string
  from: string
  to: string
}

/** Something the board no longer has. Only its ID is known. */
export interface MissingRef {
  type: 'missing'
  id: string
}

export type Ref = PartRef | ConnectionRef

/** One step of a walkthrough, with the parts it lights. */
export interface StepRef {
  type: 'step'
  /** The walkthrough's ID. */
  id: string
  walkthrough: string
  /** Counted from 1. */
  step: number
  caption: string
  parts: (PartRef | MissingRef)[]
}

/** What the target of a note said in the revision the user marked, so the agent can tell what the note was about. */
export type Snapshot =
  | { type: 'board'; title: string; goal: string }
  | { type: 'component'; label: string; summary: string }
  | { type: 'relationship'; label: string; kind: string; from: string; to: string }
  /** The caption the step had when the note was written. */
  | { type: 'step'; caption: string }

export type FeedbackItem =
  | {
      id: string
      type: 'note' | 'question'
      text: string
      about: { type: 'board' } | Ref | MissingRef | StepRef
      /** The target as the user saw it. Missing when the target left the board. */
      snapshot?: Snapshot
      /** Set when the board changed under the note since it was written. */
      status?: 'possibly-outdated' | 'needs-relinking'
    }
  | { id: string; type: 'drawing'; note?: string; encloses: Ref[]; touches: Ref[] }
  | { id: string; type: 'shape'; shape: 'ellipse'; note?: string; encloses: Ref[]; touches: Ref[] }

export interface Feedback {
  format: 'anatomy-feedback'
  schemaVersion: 1
  id: string
  boardId: string
  /** The board revision the user marked. */
  baseRevision: number
  createdAt: string
  /** What is new or changed since the last send, and every item sent before that has no answer yet. */
  items: FeedbackItem[]
  /** Items sent before that the user has since deleted. */
  withdrawn: string[]
}

/** Why an item stayed out of the feedback. `touches-nothing` is a drawing or a circle with no note that goes around and touches nothing. */
export type SkipReason = 'touches-nothing'
