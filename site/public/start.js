// Runs before the page is drawn. The app was at this address once, and it now is in demo/.
// A link into the app, and the installed web app, which starts here, go on to it with all that the address holds.
;(() => {
  // What the app reads from its address: the Overview, and the ticket of a folder.
  const isForApp = () =>
    location.hash
      .slice(1)
      .split('&')
      .some((part) => part === 'overview' || part.startsWith('open='))
  const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
  const goOn = () => location.replace(`demo/${location.search}${location.hash}`)
  if (isForApp() || isInstalled) goOn()
  addEventListener('hashchange', () => isForApp() && goOn())
  // The buttons of the page need script, so they show only with it.
  document.documentElement.classList.add('js')
})()
