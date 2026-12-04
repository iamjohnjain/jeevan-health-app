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

import { haptic } from './haptics'

export function installPressRing(): void {
  // One light tap for every button press in the native app — consistent
  // feedback everywhere instead of a few hand-picked buttons.
  document.addEventListener('click', e => {
    const el = (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null
    if (el && !el.hasAttribute('disabled') && !el.hasAttribute('data-no-haptic')) haptic('light')
  }, { capture: true, passive: true })

  document.addEventListener('pointerdown', e => {
    const el = (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null
    if (!el || el.dataset.pressR) return
    const cs = getComputedStyle(el)
    // Text-only controls (no fill, no border — "← All workouts", inline
    // links) get a soft dim instead of a hard ring boxed around the text.
    const bare = (cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent')
      && cs.backgroundImage === 'none' && parseFloat(cs.borderTopWidth) === 0
    if (bare && !el.hasAttribute('data-press-ring')) el.setAttribute('data-press-bare', '')
    const r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(grow)
    el.style.setProperty('--press-r', r.join(' '))
    el.dataset.pressR = '1'
  }, { capture: true, passive: true })
}
