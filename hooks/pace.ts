// Decides when a card may show. The rules exist so that the cards never become
// noise: a card waits for a real pause, leaves room between cards, and goes
// quiet by itself for the rest of the day when nobody answers.

export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

// Short turns get no card: the answer would arrive before the question is read.
export const WAIT_IF_IT_FITS = 10_000
export const WAIT_IF_DUE = 30_000

const GAP = 10 * MINUTE
const GAP_IF_ONLY_DUE = 30 * MINUTE
const GAP_AFTER_NOT_NOW = 45 * MINUTE
export const MOST_PER_DAY = 12
export const QUIET_AFTER_MISSED = 3

export type Why = 'fits' | 'due' | 'asked'

export type Pace = {
  day: string
  shown: number
  // Cards in a row that nobody touched.
  missed: number
  lastAt: number
  notNowAt: number
  isQuiet: boolean
}

// The person's own calendar day, so that quiet ends with their night.
export function dayOf(now: number): string {
  const date = new Date(now)
  return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate()
}

export function paceFrom(saved: unknown, now: number): Pace {
  const today = dayOf(now)
  const fresh: Pace = { day: today, shown: 0, missed: 0, lastAt: 0, notNowAt: 0, isQuiet: false }
  if (typeof saved !== 'object' || saved === null) return fresh
  const pace = { ...fresh, ...(saved as Partial<Pace>) }
  // A new day starts over, but still keeps the gap after a card from last night.
  return pace.day === today ? pace : { ...fresh, lastAt: pace.lastAt, notNowAt: pace.notNowAt }
}

export function mayShow(pace: Pace, now: number, why: Why): boolean {
  if (why === 'asked') return true
  if (pace.isQuiet || pace.shown >= MOST_PER_DAY) return false
  if (now - pace.notNowAt < GAP_AFTER_NOT_NOW) return false
  return now - pace.lastAt >= (why === 'fits' ? GAP : GAP_IF_ONLY_DUE)
}

export function afterShown(pace: Pace, now: number): Pace {
  return { ...pace, shown: pace.shown + 1, lastAt: now }
}

export function afterAnswered(pace: Pace, now: number): Pace {
  return { ...pace, missed: 0, lastAt: now }
}

export function afterNotNow(pace: Pace, now: number): Pace {
  return { ...pace, missed: 0, notNowAt: now }
}

export function afterMissed(pace: Pace): Pace {
  const missed = pace.missed + 1
  return { ...pace, missed, isQuiet: pace.isQuiet || missed >= QUIET_AFTER_MISSED }
}
