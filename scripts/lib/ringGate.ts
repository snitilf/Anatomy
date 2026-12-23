/**
 * The one gate of the focus ring, a PostCSS plugin that every style sheet of the app passes through: a rule on
 * `:focus-visible` holds only while the root has `data-rings`. `src/app/inputMode.ts` sets it when the user moves the focus
 * with Tab or an arrow key, and takes it off at a press of the pointer. The browser alone also calls a focus visible after
 * a click and then any key, so the pseudo-class is never left to decide by itself.
 */
export const ringGate = {
  postcssPlugin: 'anatomy-ring-gate',
  Once(root: { walkRules(each: (rule: { selector: string }) => void): void }) {
    root.walkRules((rule) => {
      if (rule.selector.includes(':focus-visible')) rule.selector = rule.selector.replaceAll(':focus-visible', ':focus-visible:where([data-rings] *)')
    })
  },
}
