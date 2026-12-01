/**
 * "Up next" workout suggestion — rule-based, no network.
 *
 * Templates can share a `group` (a split/rotation like "Push Pull Legs")
 * with a `groupOrder`. The last logged session is matched to a template by
 * title; if that template is in a group, the next one in order is suggested
 * (wrapping around). Otherwise the template the user has gone longest
 * without doing is suggested.
 */
export interface TemplateLite { id: string; name: string; group?: string; groupOrder?: number }
export interface SessionLite { date: string; title?: string; type?: string }

export interface NextSuggestion<T extends TemplateLite> {
  template: T
  reason: string
  /** Template matched to the most recent session, if any. */
  last?: T
  lastDate?: string
}

const norm = (s?: string) => (s ?? '').trim().toLowerCase()

export function groupMembers<T extends TemplateLite>(templates: T[], group: string): T[] {
  return templates
    .filter(t => norm(t.group) === norm(group))
    .sort((a, b) => (a.groupOrder ?? 999) - (b.groupOrder ?? 999) || a.name.localeCompare(b.name))
}

/** sessions: newest first. */
export function suggestNextWorkout<T extends TemplateLite>(templates: T[], sessions: SessionLite[]): NextSuggestion<T> | null {
  if (templates.length === 0) return null
  const byName = new Map(templates.map(t => [norm(t.name), t]))
  const lastSession = sessions.find(s => s.type !== 'cardio' && byName.has(norm(s.title)))
  const last = lastSession ? byName.get(norm(lastSession.title)) : undefined

  if (last?.group) {
    const members = groupMembers(templates, last.group)
    if (members.length > 1) {
      const i = members.findIndex(m => m.id === last.id)
      const next = members[(i + 1) % members.length]
      return { template: next, last, lastDate: lastSession!.date,
        reason: `Next in ${last.group} — you did ${last.name} last` }
    }
  }

  // No rotation: the template gone longest without (never-done counts as oldest).
  const lastDone = new Map<string, string>()
  for (const s of sessions) {
    const t = byName.get(norm(s.title))
    if (t && !lastDone.has(t.id)) lastDone.set(t.id, s.date)
  }
  const pool = templates.filter(t => t.id !== last?.id)
  const candidates = pool.length ? pool : templates
  const pick = [...candidates].sort((a, b) => (lastDone.get(a.id) ?? '').localeCompare(lastDone.get(b.id) ?? ''))[0]
  const when = lastDone.get(pick.id)
  return { template: pick, last, lastDate: lastSession?.date,
    reason: when ? `Longest since you did it` : last ? `You did ${last.name} last` : 'From your templates' }
}
