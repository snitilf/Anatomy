import { onDemand } from '../app/onDemand'

/**
 * Review is its own script. The bar loads it as soon as its Review button shows, so the first open has it ready. It is not a
 * `lazy` component, which stays empty for a third of a second also when its script is there.
 */
export const reviewScript = onDemand<object>(() => import('./Review').then((m) => m.Review))
export const reviewFooterScript = onDemand<object>(() => import('./Review').then((m) => m.ReviewFooter))
