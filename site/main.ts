/**
 * The script of the website: Copy of the command, and the walkthrough, which plays on the picture of the map with a
 * picture of each step. The captions are those of the example board, and the pictures are of the app playing it.
 */
import { copyText } from '../src/app/clipboard'
import { scenarios } from '../src/examples/how-claude-code-works.board.json'
import { must } from '../src/util/must'
import frame from './pictures/frame.json'
import narrow1 from './pictures/step-1-narrow.webp'
import wide1 from './pictures/step-1.webp'
import narrow2 from './pictures/step-2-narrow.webp'
import wide2 from './pictures/step-2.webp'
import narrow3 from './pictures/step-3-narrow.webp'
import wide3 from './pictures/step-3.webp'
import narrow4 from './pictures/step-4-narrow.webp'
import wide4 from './pictures/step-4.webp'
import narrow5 from './pictures/step-5-narrow.webp'
import wide5 from './pictures/step-5.webp'
import narrow6 from './pictures/step-6-narrow.webp'
import wide6 from './pictures/step-6.webp'

/** A card in the pictures: left, top, width, height, in board units from the corner of the picture. */
type Box = [number, number, number, number]

/** The steps at the two zooms of the map: the app draws its labels by the zoom, so a step matches the map under it. */
const WIDE = [wide1, wide2, wide3, wide4, wide5, wide6]
const NARROW = [narrow1, narrow2, narrow3, narrow4, narrow5, narrow6]
/** The same query as the one that chooses the map's picture in `index.html`. */
const wide = matchMedia('(min-width: 1360px) and (min-height: 740px)')
const pictureOf = (step: number) => must((wide.matches ? WIDE : NARROW)[step])
const PARTS = frame.parts as unknown as Record<string, Box>
const STEPS = must(scenarios.find((s) => s.id === 'fix-a-failing-test')).steps.map((step) => ({
  caption: step.caption,
  // A step also lights connections, which have no box here.
  boxes: step.highlight.flatMap((id) => (PARTS[id] ? [PARTS[id]] : [])),
}))

/** The room that the pictures keep from the edges of the window when the walkthrough takes it. */
const ROOM = 16

const find = (selector: string) => must(document.querySelector<HTMLElement>(selector))

// Copy the command.
const copy = find('.copy')
const label = find('.copy span')
const said = find('.said')
let back: ReturnType<typeof setTimeout> | undefined
async function copyCommand() {
  const command = find('#command')
  const ok = await copyText(must(command.textContent))
  // A browser that refuses the clipboard leaves the command selected, so the keys copy it.
  if (!ok) getSelection()?.selectAllChildren(command)
  label.textContent = ok ? 'Copied' : 'Selected'
  said.textContent = ok ? 'Copied the command' : 'Could not copy. The command is selected.'
  clearTimeout(back)
  back = setTimeout(() => {
    label.textContent = 'Copy'
    said.textContent = ''
  }, 2000)
}
copy.addEventListener('click', () => void copyCommand())

// The walkthrough.
const map = find('.map')
const picture = find('.step') as HTMLImageElement
const pill = find('.pill')
const play = find('.play')
const player = find('.player')
const main = find('.main')
const prev = find('.prev') as HTMLButtonElement
let at = -1

const root = document.documentElement
/** Where the page was scrolled to when the walkthrough started. */
let startedAt = 0

/** Takes the picture back to its place on the page, and lets the page scroll. */
function unframe() {
  document.body.classList.remove('framing')
  root.classList.remove('locked')
  map.removeAttribute('style')
}

/**
 * Moves the picture only where the page's layout has a part of the walkthrough off the window or under its bar, however far
 * the page is scrolled. Then the walkthrough takes the window, the page does not scroll, and the picture goes to the parts
 * of the step, at no more than the size it has on the page.
 */
function frameStep() {
  unframe()
  const step = STEPS[at]
  if (!step) return
  const rest = map.getBoundingClientRect()
  const [mapTop, windowWidth] = [rest.top + scrollY, root.clientWidth]
  const foot = innerHeight - player.offsetHeight - ROOM
  const zoom = rest.width / frame.width
  const inSight = ([x, y, w, h]: Box) =>
    rest.left + x * zoom >= 0 && rest.left + (x + w) * zoom <= windowWidth && mapTop + y * zoom >= 0 && mapTop + (y + h) * zoom <= foot
  if (Object.values(PARTS).every(inSight)) return
  const top = Math.min(...step.boxes.map(([, y]) => y))
  const height = Math.max(...step.boxes.map(([, y, , h]) => y + h)) - top
  const from = Math.min(...step.boxes.map(([x]) => x))
  const to = Math.max(...step.boxes.map(([x, , w]) => x + w))
  const near = Math.min(zoom, (windowWidth - 2 * ROOM) / (to - from), (foot - 2 * ROOM) / height)
  document.body.classList.add('framing')
  root.classList.add('locked')
  map.style.width = `${frame.width * near}px`
  map.style.left = `${across(from, to, near, windowWidth)}px`
  map.style.top = `${placed(frame.height * near, foot, foot / 2 - (top + height / 2) * near)}px`
}

/**
 * Where the picture starts from the left, for a step whose cards go from `from` to `to`. It is near the middle of the step,
 * and moves from there only so far that no card is cut at an edge of the window: each card is all in or all out.
 */
function across(from: number, to: number, near: number, room: number): number {
  const cards = Object.values(PARTS).map(([x, , w]) => [x * near, (x + w) * near] as const)
  const wanted = placed(frame.width * near, room, room / 2 - ((from + to) / 2) * near)
  // A place is good when the step is in the window, and no card is cut at a side. Half a pixel is no cut.
  const inside = (left: number, a: number, b: number) => left + a >= ROOM - 0.5 && left + b <= room - ROOM + 0.5
  const shows = (left: number) =>
    inside(left, from * near, to * near) && cards.every(([a, b]) => left + b <= 0.5 || left + a >= room - 0.5 || inside(left, a, b))
  // The places where a card is just in or just out.
  const places = [wanted, ...cards.flatMap(([a, b]) => [ROOM - a, room - ROOM - b, -b, room - a])]
  return places.filter(shows).sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0] ?? wanted
}

/**
 * Where the picture starts from the top: in the middle when all of it has room, and else as near to `wanted` as it goes
 * without leaving a gap at an edge.
 */
function placed(size: number, room: number, wanted: number): number {
  if (size <= room - 2 * ROOM) return (room - size) / 2
  return Math.min(ROOM, Math.max(room - size - ROOM, wanted))
}

/** Shows the step, or the map again. The picture before it stays until the next one has arrived. */
async function show(next: number) {
  if (at < 0) startedAt = scrollY
  at = next
  const step = STEPS[at]
  player.hidden = !step
  pill.hidden = step !== undefined
  if (!step) {
    picture.hidden = true
    map.removeAttribute('data-playing')
    unframe()
    scrollTo({ top: startedAt, behavior: 'instant' })
    return
  }
  find('.caption').textContent = step.caption
  find('.count').textContent = `${at + 1} / ${STEPS.length}`
  prev.disabled = at === 0
  main.textContent = at === STEPS.length - 1 ? 'Done' : 'Next'
  frameStep()
  const source = pictureOf(at)
  const image = new Image()
  image.src = source
  // A picture that does not come leaves the one before it.
  const arrived = await image.decode().then(
    () => true,
    () => false,
  )
  if (!arrived || at !== next) return
  picture.src = source
  picture.hidden = false
  map.setAttribute('data-playing', '')
  // The one after it is fetched now, so Next shows it at once.
  if (next + 1 < STEPS.length) new Image().src = pictureOf(next + 1)
}

// Focus never scrolls the page: the bar is in view already, and so was Play.
const focus = (el: HTMLElement) => el.focus({ preventScroll: true })
const close = () => {
  void show(-1)
  focus(play)
}

play.addEventListener('click', () => {
  void show(0)
  focus(main)
})
main.addEventListener('click', () => (at === STEPS.length - 1 ? close() : void show(at + 1)))
prev.addEventListener('click', () => {
  void show(at - 1)
  if (prev.disabled) focus(main)
})
find('.close').addEventListener('click', close)
document.addEventListener('keydown', (event) => {
  if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'Escape') close()
  else if (event.key === 'ArrowRight' && at < STEPS.length - 1) void show(at + 1)
  else if (event.key === 'ArrowLeft' && at > 0) void show(at - 1)
  else return
  event.preventDefault()
})
addEventListener('resize', () => {
  if (at >= 0) frameStep()
})
// The window crossed into the other layout: the step on the screen takes its picture.
wide.addEventListener('change', () => {
  if (at >= 0) void show(at)
})
