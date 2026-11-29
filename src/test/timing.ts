const SIDE = 700
const CELLS = SIDE * SIDE

// Built once and reused, so a call to `referenceWork` allocates nothing and cannot set off a garbage collection that
// lands inside a timed run.
const weight = new Float64Array(CELLS)
const best = new Float64Array(CELLS)
// Each cell is pushed at most once for each of its four neighbours, so this many slots always hold the heap.
const heapCost = new Float64Array(CELLS * 4)
const heapCell = new Int32Array(CELLS * 4)
let seed = 777
for (let i = 0; i < CELLS; i++) {
  seed = (Math.imul(seed, 1103515245) + 12345) | 0
  weight[i] = 1 + ((seed >>> 0) / 4294967296) * 9
}

/**
 * A fixed piece of work to time other work against: a shortest-path search over a seeded grid of weights, with a binary
 * heap of (cost, cell) pairs, the same kind of work as routing. It never changes, so its time only tells how fast the
 * machine is right now. It takes about as long as the work it is timed against, so a pause of the process for other
 * work on the machine lands on both alike.
 */
export function referenceWork(): number {
  best.fill(Infinity)
  best[0] = 0
  let size = 1
  heapCost[0] = 0
  heapCell[0] = 0

  const push = (cost: number, cell: number) => {
    let i = size++
    while (i > 0) {
      const parent = (i - 1) >> 1
      if ((heapCost[parent] as number) <= cost) break
      heapCost[i] = heapCost[parent] as number
      heapCell[i] = heapCell[parent] as number
      i = parent
    }
    heapCost[i] = cost
    heapCell[i] = cell
  }

  const relax = (cost: number, next: number) => {
    const reached = cost + (weight[next] as number)
    if (reached < (best[next] as number)) {
      best[next] = reached
      push(reached, next)
    }
  }

  while (size > 0) {
    const cost = heapCost[0] as number
    const cell = heapCell[0] as number
    size--
    const lastCost = heapCost[size] as number
    const lastCell = heapCell[size] as number
    let i = 0
    for (;;) {
      let child = i * 2 + 1
      if (child >= size) break
      if (child + 1 < size && (heapCost[child + 1] as number) < (heapCost[child] as number)) child++
      if ((heapCost[child] as number) >= lastCost) break
      heapCost[i] = heapCost[child] as number
      heapCell[i] = heapCell[child] as number
      i = child
    }
    heapCost[i] = lastCost
    heapCell[i] = lastCell

    if (cost > (best[cell] as number)) continue
    const x = cell % SIDE
    if (x > 0) relax(cost, cell - 1)
    if (x < SIDE - 1) relax(cost, cell + 1)
    if (cell >= SIDE) relax(cost, cell - SIDE)
    if (cell < CELLS - SIDE) relax(cost, cell + SIDE)
  }
  return best[CELLS - 1] as number
}

const timed = (run: () => unknown): number => {
  const start = performance.now()
  run()
  return performance.now() - start
}

/**
 * How many times longer `run` takes than `referenceWork`, timed side by side in the same process: the median of the
 * ratios of `pairs` pairs. The two take turns going first, so a pause for garbage collection that spills into the next
 * timing does not favour one side. Load on the machine slows both runs of a pair alike, so the ratio holds on a busy
 * machine, while a real slowdown of `run` moves it.
 *
 * A window of pairs over `limit` is measured again, up to `windows` times, and the lowest median is returned: a burst of
 * load passes a window by, and a real slowdown fails every one.
 */
export function relativeCost(run: () => unknown, limit: number, { pairs = 5, windows = 3 } = {}): number {
  for (let i = 0; i < 2; i++) {
    referenceWork()
    run()
  }
  let best = Infinity
  for (let w = 0; w < windows && best >= limit; w++) {
    const ratios: number[] = []
    for (let i = 0; i < pairs; i++) {
      let reference: number
      let cost: number
      if (i % 2 === 0) {
        reference = timed(referenceWork)
        cost = timed(run)
      } else {
        cost = timed(run)
        reference = timed(referenceWork)
      }
      ratios.push(cost / reference)
    }
    ratios.sort((a, b) => a - b)
    best = Math.min(best, ratios[Math.floor(ratios.length / 2)] as number)
  }
  return best
}
