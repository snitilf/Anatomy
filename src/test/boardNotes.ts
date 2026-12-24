/** The notes on the board are closed until the user opens them. This is a browser whose user did, so a test can read them. Call it before the app starts. */
export const openBoardNotes = () => localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, groups: { 'board-notes': true } }))
