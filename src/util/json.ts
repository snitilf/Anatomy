/**
 * A JSON value that a test or a fixture builder reads and changes by path, such as `board.components[0].label = 'x'`.
 * It is `any` on purpose: these values are test inputs, often broken on purpose, and a precise type would only get in the
 * way of writing the broken case. Do not use it for data that the app reads. That data goes through a Zod schema.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- the one place for loose test JSON, see the comment above
export type LooseJson = Record<string, any>
