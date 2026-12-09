// Thème avant le premier rendu (src/preferences.ts fait le reste) : fichier externe, compatible avec une CSP sans 'unsafe-inline'.
(function () {
  var value = 'system'
  try { value = localStorage.getItem('playground-theme') || 'system' } catch (error) {}
  var dark = value === 'dark' || (value !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.add(dark ? 'dark' : 'light')
})()
