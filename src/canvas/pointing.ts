/**
 * What the pointer is on, and the only place that says it: a card, a line with its words, a group, a bundle or a drawing.
 *
 * The thing itself lights in the frame the pointer reaches it and goes dark in the frame it leaves: every element of it is
 * marked `data-pointed`, and `data-left` holds the fade of a click back from what was just left. All that follows from it waits
 * until the pointer has settled: the lines of a card, the words that a lit line shows, the cards at its ends and the block of a
 * group (`data-joined`), and the rest of the map that steps back. So a pointer that crosses twenty cards lights each of them
 * exactly, and the map around them stays calm. All that follows eases, in together and out together (`easeLight`).
 *
 * It changes only when the pointer moves. A map that zooms, glides or pans under a still pointer keeps its light where it was.
 */
import { easeLight, SETTLE, stepBackRules } from './emphasis'
import type { LitStore } from './litLabels'
import { clampTip } from './useTipClamp'

type MarkName = 'data-pointed' | 'data-joined' | 'data-left'

/** What an element of the map belongs to. */
interface Thing {
  key: string
  card?: string
  line?: string
  /** What lights at once, and what lights with it once the pointer has settled: the cards that a line joins, the block of a group. */
  same: string
  joined?: string
}

const attr = (name: string, id: string) => `[${name}="${CSS.escape(id)}"]`
const nodeOf = (id: string) => `.react-flow__node${attr('data-id', id)}`

function thingAt(target: Element): Thing | undefined {
  const at = (selector: string, name: string) => target.closest(selector)?.getAttribute(name) ?? undefined
  const mark = at('[data-mark]', 'data-mark')
  if (mark) return { key: `mark ${mark}`, same: attr('data-mark', mark) }
  const bundle = at('[data-unit]', 'data-unit')
  if (bundle) return { key: `bundle ${bundle}`, same: attr('data-unit', bundle) }
  const line = at('[data-edge]', 'data-edge')
  if (line) {
    const ends = target.closest('[data-edge]')?.getAttribute('data-ends')?.split(' ') ?? []
    return { key: `line ${line}`, line, same: attr('data-edge', line), joined: ends.map(nodeOf).join() }
  }
  const node = at('.react-flow__node[data-id]', 'data-id')
  const group =
    at('[data-group-name]', 'data-group-name') ?? at('[data-far-label]', 'data-far-label') ?? (node?.startsWith('group:') ? node.slice(6) : undefined)
  // The hand says at once that a name can be carried. The block is large, so it lights when the pointer has settled.
  if (group) return { key: `group ${group}`, same: `${attr('data-group-name', group)}, ${attr('data-far-label', group)}`, joined: nodeOf(`group:${group}`) }
  if (!node) return undefined
  // The grip is a part of the card with a use of its own, so it lights once more.
  const grip = target.closest('.react-flow__resize-control') ? `, ${nodeOf(node)} .react-flow__resize-control` : ''
  return { key: `card ${node}${grip && ' grip'}`, card: node, same: nodeOf(node) + grip }
}

/** What the pointer has settled on comes forward with its lines and its words, and the rest of the map steps back. */
function rulesFor({ card, line }: Thing, far: boolean): string {
  if (card === undefined && line === undefined) return ''
  const own = card === undefined ? attr('data-edge', line ?? '') : `[data-ends~="${CSS.escape(card)}"]`
  // The far view draws bundles in place of the lines between parts, so those of the part come in, solid, and the bundles step back.
  if (far)
    return card === undefined
      ? ''
      : `[data-hover-scope][data-far] g${own} { opacity: 1 !important; --line-ink: var(--fg-2); }
[data-hover-scope][data-far] g${own} .react-flow__edge-path { stroke-dasharray: none !important; stroke-width: calc(2px * var(--label-scale, 1)) !important; }
[data-hover-scope] [data-bundle] { opacity: var(--spot-line); }`
  return `${stepBackRules(own)}
[data-hover-scope] ${own} { opacity: 1; --line-ink: var(--fg-2); }
[data-hover-scope][data-labels="quiet"] [data-label]${own}:not([data-lit="none"]) { visibility: visible !important; filter: none !important; }`
}

export class Pointing {
  private key = ''
  private marked = new Map<Element, MarkName>()
  private timer = 0
  /** A press came after the last move: what it chooses changes at once, also when the light settles with it. */
  private pressed = false
  private style: HTMLStyleElement | null = null
  private readonly store: LitStore

  constructor(store: LitStore) {
    this.store = store
  }

  /** The style element of the map that takes the rules for lines and labels, so the map does not render again. */
  sheet = (el: HTMLStyleElement | null): void => {
    this.style = el
  }

  /** The pointer moved, to this element of the map, or off the map. */
  at(target: Element | undefined, map: Element | null, far: boolean): void {
    const thing = target && thingAt(target)
    if ((thing?.key ?? '') === this.key || !map) return
    this.key = thing?.key ?? ''
    this.pressed = false
    // The pointer leads now, so what follows it eases, also after a key.
    if (thing) delete document.documentElement.dataset['input']
    const next = new Map<Element, MarkName>()
    for (const [el, mark] of this.marked) if (mark !== 'data-left') next.set(el, mark === 'data-joined' ? mark : 'data-left')
    if (thing) for (const el of map.querySelectorAll(thing.same)) next.set(el, 'data-pointed')
    this.mark(next)
    if (far && thing?.card) this.keepNameInside(map, thing.card)
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      const settled = new Map([...this.marked].filter(([, mark]) => mark === 'data-pointed'))
      if (thing?.joined) for (const el of map.querySelectorAll(thing.joined)) settled.set(el, 'data-joined')
      this.mark(settled)
      this.store.point({ card: thing?.card, line: thing?.line })
      if (!this.pressed) easeLight(thing ? 'in' : 'out')
      this.write(thing ? rulesFor(thing, far) : '')
    }, SETTLE)
  }

  /** A press may choose something new, and then the card just left fades with all the others: it goes dark at once only for the pointer. */
  press(): void {
    this.pressed = true
    easeLight()
    this.mark(new Map([...this.marked].filter(([, mark]) => mark !== 'data-left')))
  }

  /** Nothing is pointed at, now. A card that was just picked up keeps its own light while its lines go. */
  clear(held = false): void {
    window.clearTimeout(this.timer)
    easeLight()
    this.key = ''
    if (!held) this.mark(new Map())
    this.store.point({ card: undefined, line: undefined })
    this.write('')
  }

  private mark(next: Map<Element, MarkName>): void {
    for (const [el, mark] of this.marked) if (next.get(el) !== mark) el.removeAttribute(mark)
    for (const [el, mark] of next) el.setAttribute(mark, '')
    this.marked = next
  }

  private write(rules: string): void {
    if (this.style && this.style.textContent !== rules) this.style.textContent = rules
  }

  /** The name of a tile near the edge of the map stands inside it. */
  private keepNameInside(map: Element, card: string): void {
    const node = map.querySelector<HTMLElement>(nodeOf(card))
    const tag = node?.querySelector<HTMLElement>('[data-name-tag]')
    if (node && tag) clampTip(tag, map.getBoundingClientRect(), node.offsetWidth > 0 ? node.getBoundingClientRect().width / node.offsetWidth : 1)
  }
}
