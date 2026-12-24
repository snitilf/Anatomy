/** What every press is written as in a style sheet of the app; `src/styles/controls.test.ts` holds the wording. */
const PRESS = ":active:is(:hover, :where([data-input='key']) :focus-visible)"

/**
 * The one gate of hover and press, a PostCSS plugin that every style sheet of the app passes through, before `ringGate`.
 *
 * A rule on `:hover` holds only while the root has no `data-still`. `src/app/inputMode.ts` sets it while things move under a
 * pointer that stands still, and at a touch, so what scrolls by lights nothing and a tap leaves nothing lit.
 *
 * A press shows for a key too: for Space, which the browser holds down itself, and for Enter, which it does not
 * (`data-entered`). It is no ring, so it asks for the focus alone, also after a click.
 */
export const hoverGate = {
  postcssPlugin: 'anatomy-hover-gate',
  Once(root: { walkRules(each: (rule: { selector: string }) => void): void }) {
    root.walkRules((rule) => {
      if (!rule.selector.includes(':hover')) return
      rule.selector = rule.selector
        .split(PRESS)
        // The thumb of a scrollbar is no element, and takes nothing after its own states.
        .map((part) => part.replaceAll(/(?<!scrollbar-thumb):hover/g, ':hover:where(:root:not([data-still]) *)'))
        .join(":is(:active:is(:hover, :where([data-input='key']) :focus), [data-entered])")
    })
  },
}
