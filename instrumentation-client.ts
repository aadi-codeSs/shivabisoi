if (process.env.NODE_ENV === 'development') {
  // A wallet can try to inject a second, non-configurable provider. Keep this
  // extension error in Chrome's console, not in the Next.js app error overlay.
  const walletScript = /chrome-extension:\/\/[a-p]{32}\/evmAsk\.js(?=[:?#)\s]|$)/

  window.addEventListener('error', (event) => {
    const error = event.error
    if (error?.name !== 'TypeError' || error.message !== 'Cannot redefine property: ethereum') return
    if (walletScript.test(event.filename) || walletScript.test(error.stack ?? '')) {
      event.stopImmediatePropagation()
    }
  }, {capture: true})
}
