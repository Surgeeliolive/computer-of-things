// Which majors go into a build. Read by vite.config.ts, so keep this file free of other imports.

export const ALL_MAJORS = ['cce', 'cs', 'it'] as const

/**
 * Reads VITE_MAJORS, such as "CCE", "cs, it" or "CCE,CS,IT". Without a value, every major is included.
 * A name that isn't a major stops the build: a typo should never quietly ship an app without a major.
 */
export function parseMajors(flag: string | undefined): (typeof ALL_MAJORS)[number][] {
  if (!flag?.trim()) return [...ALL_MAJORS]
  const names = flag
    .split(/[\s,;+]+/)
    .filter(Boolean)
    .map((name) => name.toLowerCase())
  const unknown = names.filter((name) => !ALL_MAJORS.some((id) => id === name))
  if (unknown.length || !names.length) {
    throw new Error(`VITE_MAJORS="${flag}" is not valid${unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''}. Use one or more of CCE, CS and IT, for example VITE_MAJORS=CCE,IT.`)
  }
  return ALL_MAJORS.filter((id) => names.includes(id))
}
