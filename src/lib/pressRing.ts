/**
 * The press ring is drawn 2px OUTSIDE a button, so to stay concentric its
 * corners need the button's radius + 2px — `border-radius: inherit` alone
 * leaves visible gaps at rounded corners. CSS can't add to an inherited
 * radius, so on press we write the enlarged radii to --press-r.
 */
const SEL = 'button, [role="button"]'

function grow(v: string): string {
  // "12px" or "12px 8px" (elliptical) → +2px each; % stays proportional.
  return v.split(' ').map(p => p.endsWith('px') ? `${parseFloat(p) + 2}px` : p).join(' ')
}

export function installPressRing(): void {
  document.addEventListener('pointerdown', e => {
    const el = (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null
    if (!el || el.dataset.pressR) return
    const cs = getComputedStyle(el)
    const r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(grow)
    el.style.setProperty('--press-r', r.join(' '))
    el.dataset.pressR = '1'
  }, { capture: true, passive: true })
}
