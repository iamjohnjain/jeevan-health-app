/** Logging-streak milestones, celebrated once each. */
export const MILESTONES = [3, 7, 14, 30, 60, 100, 180, 365]

export function milestoneToCelebrate(streak: number, lastCelebrated: number): number | null {
  const hit = [...MILESTONES].reverse().find(m => streak >= m)
  return hit != null && hit > lastCelebrated ? hit : null
}

export function milestoneMessage(m: number): string {
  if (m === 3) return 'Three days in a row — the habit is forming.'
  if (m === 7) return 'A full week logged. That\'s enough data for an accurate metabolism check.'
  if (m === 14) return 'Two weeks straight. Your targets are now built on real numbers.'
  if (m === 30) return 'A month of logging — most people never get here.'
  return `${m} days straight. Logging is just part of your day now.`
}
