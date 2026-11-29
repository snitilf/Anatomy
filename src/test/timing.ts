/**
 * A fixed piece of work to time other work against: a shortest-path search over a seeded grid of weights, with a binary
 * heap of [cost, cell] pairs, the same kind of work as routing. It never changes, so its time only tells how fast the
 * machine is right now.
 */
export function referenceWork(): number {
  const n = 260
  let seed = 777
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 0) / 4294967296
  const weight = new Float64Array(n * n).map(() => 1 + random() * 9)
  const best = new Float64Array(n * n).fill(Infinity)
  best[0] = 0
  const heap: [number, number][] = [[0, 0]]
  const push = (item: [number, number]) => {
    heap.push(item)
    let i = heap.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if ((heap[parent] as [number, number])[0] <= (heap[i] as [number, number])[0]) break
      ;[heap[parent], heap[i]] = [heap[i] as [number, number], heap[parent] as [number, number]]
      i = parent
    }
  }
  const pop = (): [number, number] | undefined => {
    const top = heap[0]
    const last = heap.pop()
    if (top === undefined || last === undefined) return undefined
    if (heap.length > 0) {
      heap[0] = last
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        const r = l + 1
        let m = i
        if (l < heap.length && (heap[l] as [number, number])[0] < (heap[m] as [number, number])[0]) m = l
        if (r < heap.length && (heap[r] as [number, number])[0] < (heap[m] as [number, number])[0]) m = r
        if (m === i) break
        ;[heap[m], heap[i]] = [heap[i] as [number, number], heap[m] as [number, number]]
        i = m
      }
    }
    return top
  }
  for (let item = pop(); item; item = pop()) {
    const [cost, cell] = item
    if (cost > (best[cell] as number)) continue
    const x = cell % n
    const y = (cell - x) / n
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue
      const next = ny * n + nx
      const reached = cost + (weight[next] as number)
      if (reached < (best[next] as number)) {
        best[next] = reached
        push([reached, next])
      }
    }
  }
  return best[n * n - 1] as number
}

const timed = (run: () => unknown): number => {
  const start = performance.now()
  run()
  return performance.now() - start
}

/**
 * How many times longer `run` takes than `referenceWork`, timed side by side in the same process: the median of the
 * ratios of `pairs` pairs, each the reference and then the run. Load on the machine slows both runs of a pair alike, so
 * the ratio holds on a busy machine, while a real slowdown of `run` moves it.
 *
 * A window of pairs over `limit` is measured again, up to `windows` times, and the lowest median is returned: a burst of
 * load passes a window by, and a real slowdown fails every one.
 */
export function relativeCost(run: () => unknown, limit: number, { pairs = 15, windows = 3 } = {}): number {
  referenceWork()
  run()
  let best = Infinity
  for (let w = 0; w < windows && best >= limit; w++) {
    const ratios: number[] = []
    for (let i = 0; i < pairs; i++) {
      const reference = timed(referenceWork)
      ratios.push(timed(run) / reference)
    }
    ratios.sort((a, b) => a - b)
    best = Math.min(best, ratios[Math.floor(ratios.length / 2)] as number)
  }
  return best
}
