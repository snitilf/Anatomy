/**
 * The script of the website: Copy of the command, and the walkthrough, which plays on the picture of the map with a
 * picture of each step. The captions are those of the example board, and the pictures are of the app playing it.
 */
import { copyText } from '../src/app/clipboard'
import { scenarios } from '../src/examples/how-claude-code-works.board.json'
import { must } from '../src/util/must'
import frame from './pictures/frame.json'
import step1 from './pictures/step-1.webp'
import step2 from './pictures/step-2.webp'
import step3 from './pictures/step-3.webp'
import step4 from './pictures/step-4.webp'
import step5 from './pictures/step-5.webp'
import step6 from './pictures/step-6.webp'

/** A card in the pictures: left, top, width, height, in board units from the corner of the picture. */
type Box = [number, number, number, number]

const PICTURES = [step1, step2, step3, step4, step5, step6]
const PARTS = frame.parts as unknown as Record<string, Box>
const STEPS = must(scenarios.find((s) => s.id === 'fix-a-failing-test')).steps.map((step, i) => ({
  caption: step.caption,
  picture: must(PICTURES[i]),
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
  const ok = await copyText(must(find('#command').textContent))
  label.textContent = ok ? 'Copied' : 'Select it'
  said.textContent = ok ? 'Copied the command' : 'Could not copy. Select the command.'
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

/** Takes the picture back to its place on the page. */
function unframe() {
  document.body.classList.remove('framing')
  map.removeAttribute('style')
}

/**
 * Moves the picture only where a part of the walkthrough would be off the window or under its bar: then it goes to the
 * parts of the step, at no more than the size it has on the page.
 */
function frameStep() {
  unframe()
  const step = STEPS[at]
  if (!step) return
  const rest = map.getBoundingClientRect()
  const foot = innerHeight - player.offsetHeight - ROOM
  const zoom = rest.width / frame.width
  const inSight = ([x, y, w, h]: Box) =>
    rest.left + x * zoom >= 0 && rest.left + (x + w) * zoom <= innerWidth && rest.top + y * zoom >= 0 && rest.top + (y + h) * zoom <= foot
  if (Object.values(PARTS).every(inSight)) return
  const left = Math.min(...step.boxes.map(([x]) => x))
  const top = Math.min(...step.boxes.map(([, y]) => y))
  const width = Math.max(...step.boxes.map(([x, , w]) => x + w)) - left
  const height = Math.max(...step.boxes.map(([, y, , h]) => y + h)) - top
  const near = Math.min(zoom, (innerWidth - 2 * ROOM) / width, (foot - 2 * ROOM) / height)
  document.body.classList.add('framing')
  map.style.width = `${frame.width * near}px`
  map.style.left = `${placed(frame.width * near, innerWidth, innerWidth / 2 - (left + width / 2) * near)}px`
  map.style.top = `${placed(frame.height * near, foot, foot / 2 - (top + height / 2) * near)}px`
}

/**
 * Where the picture starts along one side: in the middle when all of it has room, and else as near to `wanted` as it goes
 * without leaving a gap at an edge.
 */
function placed(size: number, room: number, wanted: number): number {
  if (size <= room - 2 * ROOM) return (room - size) / 2
  return Math.min(ROOM, Math.max(room - size - ROOM, wanted))
}

/** Shows the step, or the map again. The picture before it stays until the next one has arrived. */
async function show(next: number) {
  at = next
  const step = STEPS[at]
  player.hidden = !step
  pill.hidden = step !== undefined
  if (!step) {
    picture.hidden = true
    map.removeAttribute('data-playing')
    unframe()
    return
  }
  find('.caption').textContent = step.caption
  find('.count').textContent = `${at + 1} / ${STEPS.length}`
  prev.disabled = at === 0
  main.textContent = at === STEPS.length - 1 ? 'Done' : 'Next'
  frameStep()
  const image = new Image()
  image.src = step.picture
  // A picture that does not come leaves the one before it.
  const arrived = await image.decode().then(
    () => true,
    () => false,
  )
  if (!arrived || at !== next) return
  picture.src = step.picture
  picture.hidden = false
  map.setAttribute('data-playing', '')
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
