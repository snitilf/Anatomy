import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'

/** A second board for the tests that open something else. */
export const otherBoard = JSON.stringify({ ...JSON.parse(refundRaw), id: 'other-board', title: 'Another board' })
