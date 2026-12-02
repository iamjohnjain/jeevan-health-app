/** If the stylesheet didn't apply (a stale or wrong cached copy right after
    a deploy), re-download it past the cache and reload once. */
export function installStyleGuard() {
  if (!import.meta.env.PROD) return
  const check = async () => {
    if (getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()) {
      sessionStorage.removeItem('style-guard')
      return
    }
    if (sessionStorage.getItem('style-guard')) return
    sessionStorage.setItem('style-guard', '1')
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    await Promise.all(links.map(l => fetch(l.href, { cache: 'reload' }).catch(() => null)))
    location.reload()
  }
  if (document.readyState === 'complete') void check()
  else window.addEventListener('load', () => void check(), { once: true })
}
