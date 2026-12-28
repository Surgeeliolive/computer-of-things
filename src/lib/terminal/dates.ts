// Dates the way `date` and awk's strftime write and read them. Lab machines run in UTC.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DAY = 86_400_000
const UNIT: Record<string, number> = { sec: 1000, second: 1000, min: 60_000, minute: 60_000, hour: 3_600_000, day: DAY, week: 7 * DAY, fortnight: 14 * DAY }

export function formatDate(d: Date, format: string): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  const year = d.getUTCFullYear()
  const day = d.getUTCDay()
  const hour12 = d.getUTCHours() % 12 || 12
  const dayOfYear = Math.floor((d.getTime() - Date.UTC(year, 0, 1)) / DAY) + 1
  const isoWeek = () => {
    const thursday = new Date(d.getTime() + (4 - (day || 7)) * DAY)
    return Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / (7 * DAY)) + 1
  }
  const part = (c: string): string => {
    switch (c) {
      case 'Y': return String(year)
      case 'y': return pad(year % 100)
      case 'C': return pad(Math.floor(year / 100))
      case 'm': return pad(d.getUTCMonth() + 1)
      case 'd': return pad(d.getUTCDate())
      case 'e': return String(d.getUTCDate()).padStart(2)
      case 'H': return pad(d.getUTCHours())
      case 'k': return String(d.getUTCHours()).padStart(2)
      case 'I': return pad(hour12)
      case 'l': return String(hour12).padStart(2)
      case 'M': return pad(d.getUTCMinutes())
      case 'S': return pad(d.getUTCSeconds())
      case 'N': return pad(d.getUTCMilliseconds(), 3) + '000000'
      case 'p': return d.getUTCHours() < 12 ? 'AM' : 'PM'
      case 'P': return d.getUTCHours() < 12 ? 'am' : 'pm'
      case 'j': return pad(dayOfYear, 3)
      case 'V': return pad(isoWeek())
      case 'u': return String(day || 7)
      case 'w': return String(day)
      case 'a': return DAYS[day].slice(0, 3)
      case 'A': return DAYS[day]
      case 'b':
      case 'h': return MONTHS[d.getUTCMonth()].slice(0, 3)
      case 'B': return MONTHS[d.getUTCMonth()]
      case 's': return String(Math.floor(d.getTime() / 1000))
      case 'Z': return 'UTC'
      case 'z': return '+0000'
      case 'F': return formatDate(d, '%Y-%m-%d')
      case 'T':
      case 'X': return formatDate(d, '%H:%M:%S')
      case 'R': return formatDate(d, '%H:%M')
      case 'D':
      case 'x': return formatDate(d, '%m/%d/%y')
      case 'c': return formatDate(d, '%a %b %e %H:%M:%S %Y')
      case 'r': return formatDate(d, '%I:%M:%S %p')
      case 'n': return '\n'
      case 't': return '\t'
      case '%': return '%'
      default: return `%${c}`
    }
  }
  return format.replace(/%([-_^]?)(:?[A-Za-z%])/g, (_, flag: string, c: string) => {
    const s = c === ':z' ? '+00:00' : part(c)
    return flag === '-' ? s.replace(/^[0 ]+(?=\d)/, '') : flag === '_' ? s.replace(/^0+(?=\d)/, (z) => ' '.repeat(z.length)) : flag === '^' ? s.toUpperCase() : s
  })
}

/** Milliseconds for "2026-12-01 10:00", "@86400", "yesterday", "3 days ago", "Dec 1 2026 +2 hours"; null if unreadable. */
export function parseDate(text: string, now = Date.now()): number | null {
  let s = ` ${text.trim().toLowerCase()} `
  const stamp = /^\s*@(-?\d+(?:\.\d+)?)\s*$/.exec(s)
  if (stamp) return Number(stamp[1]) * 1000
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(s)
    if (m) s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`
    return m
  }
  const today = new Date(now)
  let [y, mo, d] = [today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()]
  let dated = false
  let ms: number | null = null
  let zone = 0
  const month = (name: string) => MONTHS.findIndex((x) => x.toLowerCase().startsWith(name.slice(0, 3)))
  let m = take(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) [y, mo, d, dated] = [Number(m[1]), Number(m[2]) - 1, Number(m[3]), true]
  else if ((m = take(/(\d{1,2})\/(\d{1,2})\/(\d{4})/))) [y, mo, d, dated] = [Number(m[3]), Number(m[1]) - 1, Number(m[2]), true]
  const clock = take(/t?(?<!\d)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?\s*(z\b|utc|gmt|[+-]\d{2}:?\d{2}(?!\d))?/)
  if (clock) {
    const h = (Number(clock[1]) % (clock[4] ? 12 : 24)) + (clock[4] === 'pm' ? 12 : 0)
    if (Number(clock[1]) > 23 || Number(clock[2]) > 59 || Number(clock[3] ?? 0) > 59) return null
    ms = ((h * 60 + Number(clock[2])) * 60 + Number(clock[3] ?? 0)) * 1000
    const z = /([+-])(\d{2}):?(\d{2})/.exec(clock[5] ?? '')
    if (z) zone = (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3])) * 60_000
  }
  const names = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec'
  if (!dated && (m = take(new RegExp(`\\b(\\d{1,2})\\s+((?:${names})[a-z]*)\\b`)))) [d, mo, dated] = [Number(m[1]), month(m[2]), true]
  else if (!dated && (m = take(new RegExp(`\\b((?:${names})[a-z]*)\\s+(\\d{1,2})\\b,?`)))) [d, mo, dated] = [Number(m[2]), month(m[1]), true]
  if (dated && (m = take(/(?<![-+\d])\b(\d{4})\b(?!\s*(sec|min|hour|day|week|month|year))/))) y = Number(m[1])
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return null
  if (take(/\b(midnight|today 00:00)\b/)) ms = 0
  if (take(/\bnoon\b/)) ms = 12 * 3_600_000
  let shift = 0
  let months = 0
  if (take(/\byesterday\b/)) shift -= DAY
  if (take(/\btomorrow\b/)) shift += DAY
  take(/\b(now|today)\b/)
  for (;;) {
    m = take(/([-+]?\s*\d+|\ban?\b|\bnext\b|\blast\b)?\s*\b(sec|second|min|minute|hour|day|week|fortnight|month|year)s?\b(\s+ago\b)?/)
    if (!m) break
    const n = (m[1] === undefined || /^(an?|next)$/.test(m[1]) ? 1 : m[1] === 'last' ? -1 : Number(m[1].replace(/\s+/g, ''))) * (m[3] ? -1 : 1)
    if (m[2] === 'month') months += n
    else if (m[2] === 'year') months += 12 * n
    else shift += n * UNIT[m[2]]
  }
  const weekday = take(/\b(next|last)?\s*(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b,?/)
  if (s.replace(/\b(utc|gmt|z)\b/g, '').trim()) return null
  if (weekday && !dated) {
    const want = DAYS.findIndex((x) => x.toLowerCase().startsWith(weekday[2]))
    const ahead = (want - new Date(Date.UTC(y, mo, d)).getUTCDay() + 7) % 7
    d += weekday[1] === 'last' ? (ahead || 7) - 7 : weekday[1] === 'next' && !ahead ? 7 : ahead
    dated = true
  }
  const time = ms ?? (dated ? 0 : now % DAY)
  return Date.UTC(y, mo + months, d) + time - zone + shift
}
