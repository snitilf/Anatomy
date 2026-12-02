/** Resolves once `ready` answers true. It asks again after `pause` milliseconds, also when `ready` rejects. */
export async function untilReady(ready: () => Promise<boolean>, pause = 1000): Promise<void> {
  while (!(await ready().catch(() => false))) {
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
}
