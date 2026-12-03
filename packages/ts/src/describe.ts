// Localized descriptions of recurrence rules ("Every 2 weeks on Monday and
// Thursday", "Monatlich am letzten Werktag", "Tous les ans le 15 mars").
//
// Morgen addition, not in rrule.js. rrule.js `toText` (src/nlp) is English
// only and cannot inflect words; it is kept unchanged for compatibility.
//
// Same output as the Dart package (lib/src/describe.dart), line for line: both
// run the shared table fixtures/describe/describe.json. Change both together.
//
// Weekday and month names are built in rather than read from Intl, so that the
// output never depends on the ICU data of the runtime and stays identical to
// Dart. test/describe.test.ts checks them against Intl.DateTimeFormat.
import { RRule } from './rrule'
import { Frequency, Options, ByWeekday } from './types'
import { ALL_WEEKDAYS, Weekday, WeekdayStr } from './weekday'
import type { TimeZones } from './jscalendar'

/** The languages [describeRRule] writes. Any other locale gets English. */
export type DescribeLanguage = 'en' | 'de' | 'es' | 'fr' | 'it' | 'pt'
export const DESCRIBE_LANGUAGES: readonly DescribeLanguage[] = ['en', 'de', 'es', 'fr', 'it', 'pt']

/** A rule as [describeRRule] takes it: an RRule, its options, or an RRULE string. */
export type DescribableRule = RRule | Partial<Options> | string

/** How [describeRRule] writes a rule. */
export interface DescribeOptions {
  /**
   * Any locale: "en", "de", "pt-BR", "fr_CH"… (default "en"). Other languages
   * get English. In English, the region picks the date order and how AM/PM
   * are written, as Intl does: "January 31, 2027" and "9:30 AM" for the US
   * and the Philippines (and plain "en"), "January 31, 2027" and
   * "9:30 a.m." for Canada, "31 January 2027" and "9:30 am" elsewhere
   * (en-GB, en-AU, en-IN…).
   */
  locale?: string
  /** 12-hour times ("9:30 AM") instead of 24-hour ones ("9:30"). Default false. */
  hour12?: boolean
  /**
   * The event's time zone (IANA name). UNTIL is then read as a UTC instant,
   * as RFC 5545 requires for an event with a time zone, and shown with its
   * date in this zone: UNTIL=20270130T230000Z is January 31 in Asia/Tokyo.
   * Needs [timeZones] unless the zone is UTC. Defaults to the TZID of an
   * RRule. Leave it out for all-day and floating events, whose UNTIL is
   * already a date of their own.
   */
  timeZone?: string
  /** Time zone conversions (see TimeZones), for [timeZone]. */
  timeZones?: TimeZones
  /**
   * The event's start (floating: its wall-clock time as UTC fields), for a
   * rule without DTSTART, such as the output of jsCalendarToRRule. It gives
   * the parts of a time of day the rule leaves out: the 9 of a 09:00 event's
   * BYMINUTE=30. Without a start they are not guessed ("at minute 30").
   */
  dtstart?: Date
}

/**
 * Describes a recurrence rule: "Every 2 weeks on Monday and Thursday, 6
 * times". [options] is a locale ("de", "pt-BR"…) or [DescribeOptions]. Every
 * part of the rule is described: frequency and interval, weekdays, nth
 * weekdays, month days, months, year days, week numbers, BYSETPOS, times of
 * day, COUNT and UNTIL. The text starts with a capital letter and has no
 * final period.
 *
 * Only what the rule states is described: a weekly rule without BYDAY is
 * "Every week", not "Every week on <DTSTART's weekday>". DTSTART is only read
 * for the parts of a time of day the rule leaves out (the minute of a BYHOUR
 * time). UNTIL is written with its own date fields, or in the event's time
 * zone when [DescribeOptions.timeZone] is given. Not described: WKST and
 * SKIP/RSCALE.
 *
 * BYSETPOS reads "on the second Monday" when it picks among BYDAY days; otherwise the rule
 * is described without it, followed by ", only the second occurrence of each
 * month". More than 10 times of day are described by their hours, minutes and
 * seconds ("during hours 9–17 at minutes 0 and 30").
 *
 * Pass the rule as written: an RRule, its `origOptions` or an RRULE string.
 * An RRule's `options` are rrule.js's internal form, filled in from DTSTART, and
 * are rejected.
 *
 * Portuguese is Brazilian.
 */
export function describeRRule(rule: DescribableRule, options: string | DescribeOptions = {}): string {
  return describeRRules([rule], options)
}

/**
 * Describes several rules of one event (an RRuleSet's `rrules()`, or the
 * `recurrenceRules` of a JSCalendar object converted with jsCalendarToRRule),
 * separated by semicolons: "Every week on Monday; every month on the 1st".
 */
export function describeRRules(rules: readonly DescribableRule[], options: string | DescribeOptions = {}): string {
  const o = typeof options === 'string' ? { locale: options } : options
  const lang = languageOf(o.locale ?? 'en')
  return capitalize(rules.map((r) => describe(toModel(r, o), lang, !!o.hour12)).join('; '))
}

/** The language [describeRRule] uses for [locale]. */
export function describeLanguage(locale: string): DescribeLanguage {
  const base = String(locale).toLowerCase().split(/[-_]/)[0] as DescribeLanguage
  return DESCRIBE_LANGUAGES.indexOf(base) >= 0 ? base : 'en'
}

// =============================================================================
// Rule model
// =============================================================================

const YEARLY = Frequency.YEARLY
const MONTHLY = Frequency.MONTHLY
const WEEKLY = Frequency.WEEKLY
const DAILY = Frequency.DAILY
const HOURLY = Frequency.HOURLY
const MINUTELY = Frequency.MINUTELY
const SECONDLY = Frequency.SECONDLY

/** Plain weekdays are 0 (Monday) … 6 (Sunday); nth weekdays are [n, weekday]. */
interface Model {
  freq: number
  interval: number
  count: number | null
  until: [number, number, number] | null
  setpos: number[]
  months: number[]
  monthdays: number[]
  yeardays: number[]
  weeknos: number[]
  days: number[]
  nth: [number, number][]
  hours: number[]
  minutes: number[]
  seconds: number[]
  startHour: number
  startMinute: number
  startSecond: number
  /** False for a rule without DTSTART: startHour… are then 0 and not shown. */
  startKnown: boolean
}

const list = <T>(v: T | T[] | null | undefined): T[] =>
  v === null || v === undefined ? [] : Array.isArray(v) ? v : [v]

function toWeekday(d: ByWeekday): Weekday {
  if (d instanceof Weekday) return d
  if (typeof d === 'number') return new Weekday(d)
  const m = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/i.exec(String(d).trim())
  if (!m) throw new Error(`Invalid weekday ${d}`)
  const day = ALL_WEEKDAYS.indexOf(m[2].toUpperCase() as WeekdayStr)
  return new Weekday(day, m[1] ? parseInt(m[1], 10) : undefined)
}

const isUtcName = (zone: string) => /^(etc\/)?utc$/i.test(zone)

function toModel(rule: DescribableRule, options: DescribeOptions): Model {
  const o: Partial<Options> =
    rule instanceof RRule ? rule.origOptions : typeof rule === 'string' ? RRule.parseString(rule) : rule
  if (o.freq === undefined || o.freq === null) throw new Error('A rule needs a frequency')
  // rrule.js's parsed options (RRule.options): BYDAY with an nth is moved to
  // bynweekday and DTSTART's time fills byhour/byminute/bysecond, so the rule
  // as written can't be told apart any more.
  if (Array.isArray(o.bynmonthday) || Array.isArray(o.bynweekday))
    throw new Error('describeRRule needs the rule as written: pass the RRule, its origOptions or an RRULE string, not RRule.options')
  const days: number[] = []
  const nth: [number, number][] = []
  for (const d of list(o.byweekday)) {
    const w = toWeekday(d)
    // Like rrule.js, an nth weekday only counts in MONTHLY and YEARLY rules.
    if (w.n && o.freq <= MONTHLY) nth.push([w.n, w.weekday])
    else days.push(w.weekday)
  }
  // An RRule built without dtstart starts now: its options have the time used.
  const dt = rule instanceof RRule ? rule.options.dtstart : o.dtstart ?? options.dtstart
  let until = o.until
  const zone = options.timeZone ?? (rule instanceof RRule ? rule.options.tzid : o.tzid)
  if (until && zone && !isUtcName(zone) && options.timeZones) until = options.timeZones.fromInstant(until, zone)
  return makeModel({
    freq: o.freq,
    interval: o.interval ?? 1,
    count: o.count ?? null,
    until: until ? [until.getUTCFullYear(), until.getUTCMonth() + 1, until.getUTCDate()] : null,
    setpos: list(o.bysetpos),
    months: list(o.bymonth),
    monthdays: list(o.bymonthday),
    yeardays: list(o.byyearday),
    weeknos: list(o.byweekno),
    days,
    nth,
    hours: list(o.byhour),
    minutes: list(o.byminute),
    seconds: list(o.bysecond),
    startHour: dt ? dt.getUTCHours() : 0,
    startMinute: dt ? dt.getUTCMinutes() : 0,
    startSecond: dt ? dt.getUTCSeconds() : 0,
    startKnown: !!dt,
  })
}

/** Unique values, positive ones first, each group in ascending order. */
function ordered(values: number[]): number[] {
  const unique = values.filter((v, i) => values.indexOf(v) === i)
  const pos = unique.filter((v) => v > 0).sort((a, b) => a - b)
  const neg = unique.filter((v) => v < 0).sort((a, b) => a - b)
  return pos.concat(neg)
}

const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i])
const MON_FRI = [0, 1, 2, 3, 4]

/**
 * Sorts the parts and rewrites the rule into the simplest frequency with the
 * same occurrences, so that DAILY;BYDAY=MO reads "every week on Monday" and
 * MONTHLY;BYMONTH=3;BYMONTHDAY=15 "every year on March 15".
 */
function makeModel(m: Model): Model {
  m.interval = Math.max(1, m.interval)
  m.setpos = ordered(m.setpos)
  m.months = ordered(m.months)
  m.monthdays = ordered(m.monthdays)
  m.yeardays = ordered(m.yeardays)
  m.weeknos = ordered(m.weeknos)
  m.days = ordered(m.days.map((d) => d + 1)).map((d) => d - 1)
  const nth: [number, number][] = []
  for (const [n, d] of m.nth) if (!nth.some(([n2, d2]) => n2 === n && d2 === d)) nth.push([n, d])
  m.nth = nth.sort((a, b) => (a[0] > 0) !== (b[0] > 0) ? (a[0] > 0 ? -1 : 1) : a[0] - b[0] || a[1] - b[1])
  m.hours = ordered(m.hours.map((h) => h + 1)).map((h) => h - 1)
  m.minutes = ordered(m.minutes.map((v) => v + 1)).map((v) => v - 1)
  m.seconds = ordered(m.seconds.map((v) => v + 1)).map((v) => v - 1)
  if (m.setpos.length) return m

  // All seven weekdays select nothing out: "every day".
  if (m.days.length === 7 && !m.nth.length) {
    const otherDays = m.monthdays.length || m.yeardays.length || m.weeknos.length
    if (m.freq >= DAILY || otherDays) m.days = []
    else if (m.interval === 1) {
      m.days = []
      m.freq = DAILY
    }
  }

  const onlyDays = () => m.days.length > 0 && !m.nth.length && !m.monthdays.length && !m.yeardays.length && !m.weeknos.length
  for (let changed = m.interval === 1; changed; ) {
    const freq = m.freq
    switch (freq) {
      case SECONDLY:
        if (m.seconds.length) m.freq = MINUTELY
        break
      case MINUTELY:
        if (m.minutes.length) m.freq = HOURLY
        break
      case HOURLY:
        if (m.hours.length) m.freq = DAILY
        break
      case DAILY:
      case WEEKLY:
        if (m.yeardays.length || m.weeknos.length) m.freq = YEARLY
        else if (m.monthdays.length) m.freq = m.months.length ? YEARLY : MONTHLY
        else if (freq === DAILY && m.days.length) m.freq = WEEKLY
        break
      case MONTHLY:
        if (m.months.length) m.freq = YEARLY
        else if (onlyDays()) m.freq = WEEKLY
        break
      case YEARLY:
        if (onlyDays()) m.freq = WEEKLY
        else if (m.monthdays.length && !m.months.length && !m.nth.length && !m.yeardays.length && !m.weeknos.length)
          m.freq = MONTHLY
        break
    }
    changed = m.freq !== freq
  }
  return m
}

// =============================================================================
// Composition
// =============================================================================

/** What an ordinal counts: a day, a weekday (Mon–Fri), one weekday, any of several weekdays, a week. */
type Noun =
  | { k: 'day' }
  | { k: 'weekday' }
  | { k: 'wd'; wd: number }
  | { k: 'days'; wds: number[] }
  | { k: 'week' }
  | { k: 'occurrence' }
interface Item {
  n: number
  noun: Noun
}

const sameNoun = (a: Noun, b: Noun) =>
  a.k === b.k &&
  (a.k !== 'wd' || a.wd === (b as typeof a).wd) &&
  (a.k !== 'days' || sameList(a.wds, (b as typeof a).wds))

const allSameNoun = (items: Item[]) => items.every((i) => sameNoun(i.noun, items[0].noun))

/** "a, b and c" */
function join(items: string[], conj: string): string {
  if (items.length <= 1) return items.join('')
  return items.slice(0, -1).join(', ') + ' ' + conj + ' ' + items[items.length - 1]
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const pad = (n: number) => (n < 10 ? '0' : '') + n

type Time = [number, number, number | null]

function describe(m: Model, l: Lang, hour12: boolean): string {
  const F = m.freq
  const monFri = sameList(m.days, MON_FRI)
  // BYSETPOS picks among all occurrences of a period. It picks days ("the
  // second Monday") only when each day has one time, and the period's days are
  // all of its days that match BYDAY (and BYMONTH). Without BYDAY the day comes
  // from DTSTART (the 15th of each month), and there is one per period.
  const daySetpos =
    m.setpos.length > 0 &&
    m.days.length > 0 &&
    F <= WEEKLY &&
    !m.nth.length &&
    !m.monthdays.length &&
    !m.yeardays.length &&
    !m.weeknos.length &&
    m.hours.length <= 1 &&
    m.minutes.length <= 1 &&
    m.seconds.length <= 1 &&
    !(F === YEARLY && m.months.length > 1)
  // Weekdays restricting month days or year days: ", if it's a Friday".
  const filterDays = m.monthdays.length > 0 || m.yeardays.length > 0
  const andJoin = (a: string, b: string) => (a && b ? `${a} ${l.and} ${b}` : a || b)
  let head: string
  const parts: string[] = []
  let daysUsed = false
  let monthsUsed = false
  // ", if it's a Friday" comes after the other parts that pick days.
  let filter = ''

  if (F === WEEKLY && !daySetpos) {
    daysUsed = true
    if (!m.days.length) head = l.frame(F, m.interval)
    else if (monFri) head = m.interval === 1 ? l.everyWeekday : `${l.frame(F, m.interval)} ${l.onWeekdays}`
    else head = l.weeklyOn(m.days, m.interval)
  } else {
    head = l.frame(F, m.interval)
  }

  const scope = () => {
    if (F !== YEARLY) return
    if (m.months.length) {
      parts.push(l.ofMonths(m.months))
      monthsUsed = true
    } else {
      parts.push(l.ofYear)
    }
  }

  if (daySetpos) {
    const noun: Noun = m.days.length === 7
      ? { k: 'day' }
      : monFri
      ? { k: 'weekday' }
      : m.days.length === 1
      ? { k: 'wd', wd: m.days[0] }
      : { k: 'days', wds: m.days }
    parts.push(l.ordinals(m.setpos.map((n) => ({ n, noun }))))
    daysUsed = true
    scope()
  } else if (m.monthdays.length) {
    const pos = m.monthdays.filter((d) => d > 0)
    const neg = m.monthdays.filter((d) => d < 0)
    if (F === YEARLY && m.months.length === 1 && !neg.length) {
      parts.push(l.date(m.months[0], pos))
      monthsUsed = true
    } else {
      parts.push(
        andJoin(pos.length ? l.monthdays(pos) : '', neg.length ? l.ordinals(neg.map((n) => ({ n, noun: { k: 'day' } }))) : '')
      )
      if (F === YEARLY && m.months.length) {
        parts.push(l.ofMonths(m.months))
        monthsUsed = true
      }
    }
  } else if (m.nth.length && !filterDays) {
    const nth = l.ordinals(m.nth.map(([n, wd]) => ({ n, noun: { k: 'wd', wd } })))
    parts.push(m.days.length && !daysUsed ? andJoin(l.onDays(m.days), nth) : nth)
    daysUsed = true
    scope()
  }
  if (m.days.length && !daysUsed && !filterDays) parts.push(monFri ? l.onWeekdays : l.onDays(m.days))
  if (filterDays && ((m.days.length && !daysUsed) || m.nth.length)) {
    const nth = m.nth.length
      ? l.nominal(m.nth.map(([n, wd]) => ({ n, noun: { k: 'wd', wd } })), l.or) +
        (F === YEARLY && !m.months.length ? ` ${l.ofYear}` : '')
      : ''
    filter = l.ifDays(daysUsed ? [] : m.days, nth)
  }

  if (m.yeardays.length) {
    parts.push(l.ordinals(m.yeardays.map((n) => ({ n, noun: { k: 'day' } }))))
    parts.push(l.ofYear)
  }
  if (m.weeknos.length) {
    const pos = m.weeknos.filter((w) => w > 0)
    const neg = m.weeknos.filter((w) => w < 0)
    parts.push(
      andJoin(
        pos.length ? l.weeks(pos) : '',
        neg.length ? `${l.ordinals(neg.map((n) => ({ n, noun: { k: 'week' } })))} ${l.ofYear}` : ''
      )
    )
  }
  if (m.months.length && !monthsUsed) parts.push(l.inMonths(m.months))
  if (filter) parts.push(filter)

  const showSeconds = m.seconds.some((s) => s !== 0)
  const clockTimes = m.startKnown || (m.hours.length > 0 && m.minutes.length > 0)
  if (clockTimes && (F <= DAILY ? m.hours.length || m.minutes.length || m.seconds.length : F === HOURLY && m.hours.length)) {
    // Times of day: what the rule leaves out comes from DTSTART.
    const hours = m.hours.length ? m.hours : [m.startHour]
    const minutes = m.minutes.length ? m.minutes : [m.startMinute]
    const seconds = showSeconds ? m.seconds : [m.seconds.length ? m.seconds[0] : m.startSecond]
    if (hours.length * minutes.length * seconds.length <= MAX_CLOCKS) {
      const times: Time[] = []
      for (const h of hours) for (const mi of minutes) for (const s of seconds) times.push([h, mi, showSeconds ? s : null])
      parts.push(clocks(l, times, hour12))
    } else {
      parts.push(l.hours(hours), l.minutes(minutes))
      if (showSeconds) parts.push(l.seconds(seconds))
    }
  } else {
    if (m.hours.length) parts.push(l.hours(m.hours))
    if (m.minutes.length) parts.push(l.minutes(m.minutes))
    if (m.seconds.length) parts.push(l.seconds(m.seconds))
  }

  if (m.setpos.length && !daySetpos)
    parts.push(`, ${l.only} ${l.nominal(m.setpos.map((n) => ({ n, noun: { k: 'occurrence' } })), l.and)} ${l.each[F]}`)

  if (m.count !== null) parts.push(l.count(m.count))
  if (m.until) parts.push(l.until(m.until[0], m.until[1], m.until[2]))

  let text = head
  for (const p of parts) if (p) text += p.charAt(0) === ',' ? p : ' ' + p
  return text
}

/** More times of day than this are described by their hours, minutes and seconds. */
const MAX_CLOCKS = 10

/** Runs of three or more consecutive numbers become ranges: 0–59. */
function ranges(ns: number[]): string[] {
  const out: string[] = []
  for (let i = 0; i < ns.length; ) {
    let j = i
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++
    if (j - i >= 2) out.push(`${ns[i]}–${ns[j]}`)
    else for (let k = i; k <= j; k++) out.push(String(ns[k]))
    i = j + 1
  }
  return out
}

/** "at 9:30 and 17:00": 12-hour clocks are "9:30 AM", with the language's AM and PM. */
function clocks(l: Lang, times: Time[], hour12: boolean): string {
  const hour = (h: number) => (hour12 ? h % 12 || 12 : h)
  const text = times.map((t) => {
    if (!hour12) return l.clock(t)
    const [h, m, s] = t
    return `${hour(h)}:${pad(m)}${s === null ? '' : `:${pad(s)}`} ${l.ampm[h < 12 ? 0 : 1]}`
  })
  return l.times(text, hour(times[0][0]) === 1)
}

// =============================================================================
// Languages
// =============================================================================

interface Lang {
  and: string
  or: string
  /** "every 2 weeks" */
  frame(freq: number, n: number): string
  /** "every weekday" (Monday to Friday), as a whole rule. */
  everyWeekday: string
  /** "every week on Monday and Thursday" */
  weeklyOn(days: number[], n: number): string
  /** Monday to Friday after a frequency: "every 2 weeks on weekdays" */
  onWeekdays: string
  /** "on Monday and Thursday" */
  onDays(days: number[]): string
  /** "on the first and last weekday", "on the first Monday and the last Friday" */
  ordinals(items: Item[]): string
  /** Positive month days: "on the 1st and 15th" */
  monthdays(days: number[]): string
  /** Positive days of one month: "on March 1 and 15" */
  date(month: number, days: number[]): string
  /** After an ordinal: "of January and July" */
  ofMonths(months: number[]): string
  /** "in January and July" */
  inMonths(months: number[]): string
  ofYear: string
  /** As a subject, joined by [conj]: "the first Monday or the last Friday", "the first and last occurrence" */
  nominal(items: Item[], conj: string): string
  /** Weekdays and nth weekdays ("the first Monday") filtering month days: ", if it's a Friday" */
  ifDays(days: number[], nth: string): string
  /** BYSETPOS that doesn't pick days: ", only the first occurrence of each month" */
  only: string
  /** "of each month", by frequency */
  each: string[]
  /** Positive week numbers: "in week 20" */
  weeks(weeks: number[]): string
  /** "9:30" on the 24-hour clock */
  clock(time: Time): string
  /** The 12-hour clock's AM and PM */
  ampm: [string, string]
  /** "at 9:30 and 17:00"; [one]: the first hour is 1 o'clock ("a la 1:00"). */
  times(clocks: string[], one: boolean): string
  /** Minutes of each hour: "at minute 30" */
  minutes(minutes: number[]): string
  /** Seconds of each minute: "at second 30" */
  seconds(seconds: number[]): string
  /** Hours of each day: "during hour 9" */
  hours(hours: number[]): string
  count(n: number): string
  until(year: number, month: number, day: number): string
}

/** "0 and 30", "0–59": a number list with ranges. */
const numbers = (ns: number[], conj: string) => join(ranges(ns), conj)

/**
 * Ordinals with their article, as a subject ("le premier lundi ou le dernier
 * vendredi"), in French, Spanish, Italian and Portuguese.
 */
function romanceNominal(
  items: Item[],
  conj: string,
  ordinal: (n: number, fem: boolean) => [string, string],
  noun: (noun: Noun) => [string, boolean],
  article: (word: string, fem: boolean) => string
): string {
  const ords = items.map((i) => ordinal(i.n, noun(i.noun)[1]))
  if (allSameNoun(items) && ords.every(([, s]) => !s)) {
    const [name, fem] = noun(items[0].noun)
    return `${join(ords.map(([w]) => article(w, fem) + w), conj)} ${name}`
  }
  return join(
    items.map((i, x) => {
      const [name, fem] = noun(i.noun)
      const [w, suffix] = ords[x]
      return `${article(w, fem)}${w} ${name}${suffix}`
    }),
    conj
  )
}

/** "a Monday or the first Friday": the parts of an ", if it's …" filter. */
const either = (a: string, b: string, conj: string) => (a && b ? `${a} ${conj} ${b}` : a || b)

const hm = ([h, m, s]: Time) => `${h}:${pad(m)}` + (s === null ? '' : `:${pad(s)}`)
const isMonFri = (days: number[]) => sameList(days, MON_FRI)

// ----------------------------------------------------------------------------- en

const EN_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const EN_ORD = ['first', 'second', 'third', 'fourth', 'fifth']

function enNumber(n: number): string {
  const t = n % 100
  if (t >= 11 && t <= 13) return `${n}th`
  return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th')
}

function enOrdinal(n: number): string {
  if (n > 0) return n <= 5 ? EN_ORD[n - 1] : enNumber(n)
  if (n === -1) return 'last'
  if (n === -2) return 'second-to-last'
  return (-n <= 5 ? EN_ORD[-n - 1] : enNumber(-n)) + '-to-last'
}

function enNoun(noun: Noun): string {
  switch (noun.k) {
    case 'day':
      return 'day'
    case 'weekday':
      return 'weekday'
    case 'wd':
      return EN_DAYS[noun.wd]
    case 'days':
      return join(noun.wds.map((d) => EN_DAYS[d]), 'or')
    case 'week':
      return 'week'
    case 'occurrence':
      return 'occurrence'
  }
}

const EN_UNITS = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second']

const en: Lang = {
  and: 'and',
  or: 'or',
  frame: (f, n) => (n === 1 ? `every ${EN_UNITS[f]}` : `every ${n} ${EN_UNITS[f]}s`),
  everyWeekday: 'every weekday',
  weeklyOn: (days, n) => `${en.frame(WEEKLY, n)} ${en.onDays(days)}`,
  onWeekdays: 'on weekdays',
  onDays: (days) => `on ${join(days.map((d) => EN_DAYS[d]), 'and')}`,
  ordinals: (items) => {
    const prep = items[0].noun.k === 'week' ? 'in' : 'on'
    if (allSameNoun(items)) return `${prep} the ${join(items.map((i) => enOrdinal(i.n)), 'and')} ${enNoun(items[0].noun)}`
    return `${prep} ${join(items.map((i) => `the ${enOrdinal(i.n)} ${enNoun(i.noun)}`), 'and')}`
  },
  monthdays: (days) => `on the ${join(days.map(enNumber), 'and')}`,
  date: (month, days) => `on ${EN_MONTHS[month - 1]} ${join(days.map(String), 'and')}`,
  ofMonths: (months) => `of ${join(months.map((m) => EN_MONTHS[m - 1]), 'and')}`,
  inMonths: (months) => `in ${join(months.map((m) => EN_MONTHS[m - 1]), 'and')}`,
  ofYear: 'of the year',
  nominal: (items, conj) =>
    allSameNoun(items)
      ? `the ${join(items.map((i) => enOrdinal(i.n)), conj)} ${enNoun(items[0].noun)}`
      : join(items.map((i) => `the ${enOrdinal(i.n)} ${enNoun(i.noun)}`), conj),
  ifDays: (days, nth) =>
    `, if it's ${either(days.length ? `a ${isMonFri(days) ? 'weekday' : join(days.map((d) => EN_DAYS[d]), 'or')}` : '', nth, 'or')}`,
  only: 'only',
  each: EN_UNITS.map((u) => `of each ${u}`),
  weeks: (weeks) => (weeks.length === 1 ? `in week ${weeks[0]}` : `in weeks ${join(weeks.map(String), 'and')}`),
  clock: hm,
  ampm: ['AM', 'PM'],
  times: (clocks) => `at ${join(clocks, 'and')}`,
  minutes: (ms) => (ms.length === 1 ? `at minute ${ms[0]}` : `at minutes ${numbers(ms, 'and')}`),
  seconds: (ss) => (ss.length === 1 ? `at second ${ss[0]}` : `at seconds ${numbers(ss, 'and')}`),
  hours: (hs) => (hs.length === 1 ? `during hour ${hs[0]}` : `during hours ${numbers(hs, 'and')}`),
  count: (n) => (n === 1 ? ', once' : `, ${n} times`),
  until: (y, m, d) => `, until ${EN_MONTHS[m - 1]} ${d}, ${y}`,
}

/** English outside the US: "on 15 March", "until 31 January 2027", "9:30 am". */
const enDayFirst: Lang = {
  ...en,
  ampm: ['am', 'pm'],
  date: (month, days) => `on ${join(days.map(String), 'and')} ${EN_MONTHS[month - 1]}`,
  until: (y, m, d) => `, until ${d} ${EN_MONTHS[m - 1]} ${y}`,
}

/** Canadian English: "January 31, 2027", "9:30 a.m." */
const enCanada: Lang = { ...en, ampm: ['a.m.', 'p.m.'] }

/** Regions whose English writes the month first, as the US does: "January 31, 2027". */
const EN_US_STYLE = ['US', 'PH', 'AS', 'GU', 'MP', 'PR', 'UM', 'VI']

// ----------------------------------------------------------------------------- de

const DE_DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
const DE_MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const DE_ORD = ['ersten', 'zweiten', 'dritten', 'vierten', 'fünften']
const DE_FROM_END = ['letzten', 'vorletzten', 'drittletzten', 'viertletzten', 'fünftletzten']

/** Dative after "am" / "in der": the ending is -en for every gender. */
function deOrdinal(n: number): string {
  if (n > 0) return n <= 5 ? DE_ORD[n - 1] : `${n}.`
  return -n <= 5 ? DE_FROM_END[-n - 1] : `${-n}.-letzten`
}

function deNoun(noun: Noun): string {
  switch (noun.k) {
    case 'day':
      return 'Tag'
    case 'weekday':
      return 'Werktag'
    case 'wd':
      return DE_DAYS[noun.wd]
    case 'days':
      return join(noun.wds.map((d) => DE_DAYS[d]), 'oder')
    case 'week':
      return 'Kalenderwoche'
    case 'occurrence':
      return 'Termin'
  }
}

/** Nominative after "der": erste, letzte, 6. */
const deNominative = (n: number) => deOrdinal(n).replace(/en$/, 'e')

const DE_EVERY = ['jährlich', 'monatlich', 'wöchentlich', 'täglich', 'stündlich', 'jede Minute', 'jede Sekunde']
const DE_UNITS = ['Jahre', 'Monate', 'Wochen', 'Tage', 'Stunden', 'Minuten', 'Sekunden']

const de: Lang = {
  and: 'und',
  or: 'oder',
  frame: (f, n) => (n === 1 ? DE_EVERY[f] : `alle ${n} ${DE_UNITS[f]}`),
  everyWeekday: 'werktags (Mo–Fr)',
  weeklyOn: (days, n) => `${de.frame(WEEKLY, n)} ${de.onDays(days)}`,
  onWeekdays: 'von Montag bis Freitag',
  onDays: (days) => `am ${join(days.map((d) => DE_DAYS[d]), 'und')}`,
  ordinals: (items) => {
    const prep = items[0].noun.k === 'week' ? 'in der' : 'am'
    if (allSameNoun(items)) return `${prep} ${join(items.map((i) => deOrdinal(i.n)), 'und')} ${deNoun(items[0].noun)}`
    return join(
      items.map((i) => `${i.noun.k === 'week' ? 'in der' : 'am'} ${deOrdinal(i.n)} ${deNoun(i.noun)}`),
      'und'
    )
  },
  monthdays: (days) => `am ${join(days.map((d) => `${d}.`), 'und')}`,
  date: (month, days) => `am ${join(days.map((d) => `${d}.`), 'und')} ${DE_MONTHS[month - 1]}`,
  ofMonths: (months) => `im ${join(months.map((m) => DE_MONTHS[m - 1]), 'und')}`,
  inMonths: (months) => `im ${join(months.map((m) => DE_MONTHS[m - 1]), 'und')}`,
  ofYear: 'des Jahres',
  nominal: (items, conj) => {
    const art = (noun: Noun) => (noun.k === 'week' ? 'die' : 'der')
    if (allSameNoun(items))
      return `${art(items[0].noun)} ${join(items.map((i) => deNominative(i.n)), conj)} ${deNoun(items[0].noun)}`
    return join(items.map((i) => `${art(i.noun)} ${deNominative(i.n)} ${deNoun(i.noun)}`), conj)
  },
  ifDays: (days, nth) =>
    `, wenn es ${either(days.length ? `ein ${isMonFri(days) ? 'Werktag' : join(days.map((d) => DE_DAYS[d]), 'oder')}` : '', nth, 'oder')} ist`,
  only: 'nur',
  each: ['jedes Jahres', 'jedes Monats', 'jeder Woche', 'jedes Tages', 'jeder Stunde', 'jeder Minute', 'jeder Sekunde'],
  weeks: (weeks) =>
    weeks.length === 1 ? `in Kalenderwoche ${weeks[0]}` : `in den Kalenderwochen ${join(weeks.map(String), 'und')}`,
  clock: hm,
  ampm: ['AM', 'PM'],
  times: (clocks) => `um ${join(clocks, 'und')}`,
  minutes: (ms) => (ms.length === 1 ? `zur Minute ${ms[0]}` : `zu den Minuten ${numbers(ms, 'und')}`),
  seconds: (ss) => (ss.length === 1 ? `zur Sekunde ${ss[0]}` : `zu den Sekunden ${numbers(ss, 'und')}`),
  hours: (hs) => (hs.length === 1 ? `in der Stunde ${hs[0]}` : `in den Stunden ${numbers(hs, 'und')}`),
  count: (n) => (n === 1 ? ', einmal' : `, ${n}-mal`),
  until: (y, m, d) => `, bis zum ${d}. ${DE_MONTHS[m - 1]} ${y}`,
}

// ----------------------------------------------------------------------------- fr

const FR_DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
const FR_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const FR_ORD = ['premier', 'deuxième', 'troisième', 'quatrième', 'cinquième']

/** [word, suffix]: positions from the end beyond the second say "en partant de la fin". */
function frOrdinal(n: number, fem: boolean): [string, string] {
  const k = Math.abs(n)
  const fromStart = (k: number) => (k === 1 ? (fem ? 'première' : 'premier') : k <= 5 ? FR_ORD[k - 1] : `${k}e`)
  if (n > 0) return [fromStart(n), '']
  if (k === 1) return [fem ? 'dernière' : 'dernier', '']
  if (k === 2) return [fem ? 'avant-dernière' : 'avant-dernier', '']
  return [fromStart(k), ' en partant de la fin']
}

/** "le", "la" or "l'" before [word]. A digit never elides (le 8e, le 11e). */
const frArticle = (word: string, fem: boolean) => (/^[aeiouéè]/.test(word) ? "l'" : fem ? 'la ' : 'le ')

function frNoun(noun: Noun): [string, boolean] {
  switch (noun.k) {
    case 'day':
      return ['jour', false]
    case 'weekday':
      return ['jour ouvré', false]
    case 'wd':
      return [FR_DAYS[noun.wd], false]
    case 'days':
      return [join(noun.wds.map((d) => FR_DAYS[d]), 'ou'), false]
    case 'week':
      return ['semaine', true]
    case 'occurrence':
      return ['occurrence', true]
  }
}

const frDay = (d: number) => (d === 1 ? '1er' : String(d))
const frMonths = (months: number[]) => join(months.map((m) => FR_MONTHS[m - 1]), 'et')
const frTime = ([h, m, s]: Time) =>
  s !== null ? `${h}:${pad(m)}:${pad(s)}` : m === 0 ? `${h} h` : `${h} h ${pad(m)}`

const FR_EVERY = ['tous les ans', 'tous les mois', 'toutes les semaines', 'tous les jours', 'toutes les heures', 'toutes les minutes', 'toutes les secondes']
const FR_UNITS = ['tous les # ans', 'tous les # mois', 'toutes les # semaines', 'tous les # jours', 'toutes les # heures', 'toutes les # minutes', 'toutes les # secondes']

const fr: Lang = {
  and: 'et',
  or: 'ou',
  frame: (f, n) => (n === 1 ? FR_EVERY[f] : FR_UNITS[f].replace('#', String(n))),
  everyWeekday: 'tous les jours ouvrés',
  weeklyOn: (days, n) => `${fr.frame(WEEKLY, n)} ${fr.onDays(days)}`,
  onWeekdays: 'du lundi au vendredi',
  onDays: (days) => join(days.map((d) => `le ${FR_DAYS[d]}`), 'et'),
  ordinals: (items) => {
    const ords = items.map((i) => frOrdinal(i.n, frNoun(i.noun)[1]))
    if (allSameNoun(items) && ords.every(([, s]) => !s)) {
      const [noun, fem] = frNoun(items[0].noun)
      return `${join(ords.map(([w]) => frArticle(w, fem) + w), 'et')} ${noun}`
    }
    return join(
      items.map((i, x) => {
        const [noun, fem] = frNoun(i.noun)
        const [w, suffix] = ords[x]
        return `${frArticle(w, fem)}${w} ${noun}${suffix}`
      }),
      'et'
    )
  },
  monthdays: (days) => join(days.map((d) => `le ${frDay(d)}`), 'et'),
  date: (month, days) => `${join(days.map((d) => `le ${frDay(d)}`), 'et')} ${FR_MONTHS[month - 1]}`,
  ofMonths: (months) => (/^[aeiouéè]/.test(FR_MONTHS[months[0] - 1]) ? "d'" : 'de ') + frMonths(months),
  inMonths: (months) => `en ${frMonths(months)}`,
  ofYear: "de l'année",
  nominal: (items, conj) => romanceNominal(items, conj, frOrdinal, frNoun, frArticle),
  ifDays: (days, nth) =>
    `, si c'est ${either(days.length ? `un ${isMonFri(days) ? 'jour ouvré' : join(days.map((d) => FR_DAYS[d]), 'ou')}` : '', nth, 'ou')}`,
  only: 'uniquement',
  each: ['de chaque année', 'de chaque mois', 'de chaque semaine', 'de chaque jour', 'de chaque heure', 'de chaque minute', 'de chaque seconde'],
  weeks: (weeks) => (weeks.length === 1 ? `en semaine ${weeks[0]}` : `en semaines ${join(weeks.map(String), 'et')}`),
  clock: frTime,
  ampm: ['AM', 'PM'],
  times: (clocks) => `à ${join(clocks, 'et')}`,
  minutes: (ms) => (ms.length === 1 ? `à la minute ${ms[0]}` : `aux minutes ${numbers(ms, 'et')}`),
  seconds: (ss) => (ss.length === 1 ? `à la seconde ${ss[0]}` : `aux secondes ${numbers(ss, 'et')}`),
  hours: (hs) => (hs.length === 1 ? `pendant l'heure ${hs[0]}` : `pendant les heures ${numbers(hs, 'et')}`),
  count: (n) => `, ${n} fois`,
  until: (y, m, d) => `, jusqu'au ${frDay(d)} ${FR_MONTHS[m - 1]} ${y}`,
}

// ----------------------------------------------------------------------------- es

const ES_DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const ES_MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
// Before a noun: primer, tercer.
const ES_ORD_M = ['primer', 'segundo', 'tercer', 'cuarto', 'quinto']
const ES_ORD_F = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta']

function esOrdinal(n: number, fem: boolean): [string, string] {
  const k = Math.abs(n)
  const fromStart = (k: number) => (k <= 5 ? (fem ? ES_ORD_F : ES_ORD_M)[k - 1] : `${k}.${fem ? 'ª' : 'º'}`)
  if (n > 0) return [fromStart(n), '']
  if (k === 1) return [fem ? 'última' : 'último', '']
  if (k === 2) return [fem ? 'penúltima' : 'penúltimo', '']
  return [fromStart(k), ' contando desde el final']
}

function esNoun(noun: Noun): [string, boolean] {
  switch (noun.k) {
    case 'day':
      return ['día', false]
    case 'weekday':
      return ['día laborable', false]
    case 'wd':
      return [ES_DAYS[noun.wd], false]
    case 'days':
      return [join(noun.wds.map((d) => ES_DAYS[d]), 'o'), false]
    case 'week':
      return ['semana', true]
    case 'occurrence':
      return ['repetición', true]
  }
}

const esMonths = (months: number[]) => join(months.map((m) => ES_MONTHS[m - 1]), 'y')

const ES_EVERY = ['cada año', 'cada mes', 'cada semana', 'cada día', 'cada hora', 'cada minuto', 'cada segundo']
const ES_UNITS = ['años', 'meses', 'semanas', 'días', 'horas', 'minutos', 'segundos']

const es: Lang = {
  and: 'y',
  or: 'o',
  frame: (f, n) => (n === 1 ? ES_EVERY[f] : `cada ${n} ${ES_UNITS[f]}`),
  everyWeekday: 'todos los días laborables',
  weeklyOn: (days, n) => `${es.frame(WEEKLY, n)} ${es.onDays(days)}`,
  onWeekdays: 'de lunes a viernes',
  onDays: (days) => join(days.map((d) => `el ${ES_DAYS[d]}`), 'y'),
  ordinals: (items) => {
    const ords = items.map((i) => esOrdinal(i.n, esNoun(i.noun)[1]))
    const prep = (noun: Noun) => (noun.k === 'week' ? 'en ' : '')
    const art = (fem: boolean) => (fem ? 'la ' : 'el ')
    if (allSameNoun(items) && ords.every(([, s]) => !s)) {
      const [noun, fem] = esNoun(items[0].noun)
      return `${prep(items[0].noun)}${join(ords.map(([w]) => art(fem) + w), 'y')} ${noun}`
    }
    return join(
      items.map((i, x) => {
        const [noun, fem] = esNoun(i.noun)
        const [w, suffix] = ords[x]
        return `${prep(i.noun)}${art(fem)}${w} ${noun}${suffix}`
      }),
      'y'
    )
  },
  monthdays: (days) => (days.length === 1 ? `el día ${days[0]}` : `los días ${join(days.map(String), 'y')}`),
  date: (month, days) =>
    (days.length === 1 ? `el ${days[0]}` : `los días ${join(days.map(String), 'y')}`) + ` de ${ES_MONTHS[month - 1]}`,
  ofMonths: (months) => `de ${esMonths(months)}`,
  inMonths: (months) => `en ${esMonths(months)}`,
  ofYear: 'del año',
  nominal: (items, conj) => romanceNominal(items, conj, esOrdinal, esNoun, (_, fem) => (fem ? 'la ' : 'el ')),
  ifDays: (days, nth) =>
    `, si es ${either(days.length ? (isMonFri(days) ? 'un día laborable' : join(days.map((d) => ES_DAYS[d]), 'o')) : '', nth, 'o')}`,
  only: 'solo',
  each: ['de cada año', 'de cada mes', 'de cada semana', 'de cada día', 'de cada hora', 'de cada minuto', 'de cada segundo'],
  weeks: (weeks) => (weeks.length === 1 ? `en la semana ${weeks[0]}` : `en las semanas ${join(weeks.map(String), 'y')}`),
  clock: hm,
  ampm: ['a. m.', 'p. m.'],
  times: (clocks, one) => `${one ? 'a la' : 'a las'} ${join(clocks, 'y')}`,
  minutes: (ms) => (ms.length === 1 ? `en el minuto ${ms[0]}` : `en los minutos ${numbers(ms, 'y')}`),
  seconds: (ss) => (ss.length === 1 ? `en el segundo ${ss[0]}` : `en los segundos ${numbers(ss, 'y')}`),
  hours: (hs) => (hs.length === 1 ? `durante la hora ${hs[0]}` : `durante las horas ${numbers(hs, 'y')}`),
  count: (n) => (n === 1 ? ', 1 vez' : `, ${n} veces`),
  until: (y, m, d) => `, hasta el ${d} de ${ES_MONTHS[m - 1]} de ${y}`,
}

// ----------------------------------------------------------------------------- it

const IT_DAYS = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica']
const IT_MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre']
const IT_ORD = ['primo', 'secondo', 'terzo', 'quarto', 'quinto']

function itOrdinal(n: number, fem: boolean): [string, string] {
  const k = Math.abs(n)
  const fromStart = (k: number) => (k <= 5 ? IT_ORD[k - 1].slice(0, -1) + (fem ? 'a' : 'o') : `${k}${fem ? 'ª' : '°'}`)
  if (n > 0) return [fromStart(n), '']
  if (k === 1) return [fem ? 'ultima' : 'ultimo', '']
  if (k === 2) return [fem ? 'penultima' : 'penultimo', '']
  return [fromStart(k), ' dalla fine']
}

/** Numbers read with a leading vowel: otto, undici, ottanta… */
const itVowelNumber = (n: number) => n === 8 || n === 11 || (n >= 80 && n < 90) || (n >= 800 && n < 900)
const itElides = (word: string) => /^[aeiou]/.test(word) || (/^\d/.test(word) && itVowelNumber(parseInt(word, 10)))
const itArticle = (word: string, fem: boolean) => (itElides(word) ? "l'" : fem ? 'la ' : 'il ')

function itNoun(noun: Noun): [string, boolean] {
  switch (noun.k) {
    case 'day':
      return ['giorno', false]
    case 'weekday':
      return ['giorno feriale', false]
    case 'wd':
      return [IT_DAYS[noun.wd], noun.wd === 6]
    case 'days':
      return [join(noun.wds.map((d) => IT_DAYS[d]), 'o'), noun.wds[0] === 6]
    case 'week':
      return ['settimana', true]
    case 'occurrence':
      return ['occorrenza', true]
  }
}

/** "il 15", "l'8", "il 1°" */
const itDay = (d: number) => (d === 1 ? 'il 1°' : itVowelNumber(d) ? `l'${d}` : `il ${d}`)
const itMonths = (months: number[]) => join(months.map((m) => IT_MONTHS[m - 1]), 'e')
const itDayName = (d: number) => `${d === 6 ? 'la' : 'il'} ${IT_DAYS[d]}`

const IT_EVERY = ['ogni anno', 'ogni mese', 'ogni settimana', 'ogni giorno', 'ogni ora', 'ogni minuto', 'ogni secondo']
const IT_UNITS = ['anni', 'mesi', 'settimane', 'giorni', 'ore', 'minuti', 'secondi']

const it: Lang = {
  and: 'e',
  or: 'o',
  frame: (f, n) => (n === 1 ? IT_EVERY[f] : `ogni ${n} ${IT_UNITS[f]}`),
  everyWeekday: 'ogni giorno feriale',
  weeklyOn: (days, n) =>
    n === 1 ? `ogni ${join(days.map((d) => IT_DAYS[d]), 'e')}` : `${it.frame(WEEKLY, n)} ${it.onDays(days)}`,
  onWeekdays: 'dal lunedì al venerdì',
  onDays: (days) => join(days.map(itDayName), 'e'),
  ordinals: (items) => {
    const ords = items.map((i) => itOrdinal(i.n, itNoun(i.noun)[1]))
    // "nella", "nell'" for weeks.
    const art = (noun: Noun, word: string, fem: boolean) => {
      const a = itArticle(word, fem)
      return noun.k !== 'week' ? a : a === "l'" ? "nell'" : 'nella '
    }
    if (allSameNoun(items) && ords.every(([, s]) => !s)) {
      const [noun, fem] = itNoun(items[0].noun)
      return `${join(ords.map(([w]) => art(items[0].noun, w, fem) + w), 'e')} ${noun}`
    }
    return join(
      items.map((i, x) => {
        const [noun, fem] = itNoun(i.noun)
        const [w, suffix] = ords[x]
        return `${art(i.noun, w, fem)}${w} ${noun}${suffix}`
      }),
      'e'
    )
  },
  monthdays: (days) => (days.length === 1 ? `il giorno ${days[0]}` : `i giorni ${join(days.map(String), 'e')}`),
  date: (month, days) => `${join(days.map(itDay), 'e')} ${IT_MONTHS[month - 1]}`,
  ofMonths: (months) => `di ${itMonths(months)}`,
  inMonths: (months) => `a ${itMonths(months)}`,
  ofYear: "dell'anno",
  nominal: (items, conj) => romanceNominal(items, conj, itOrdinal, itNoun, itArticle),
  ifDays: (days, nth) =>
    `, se è ${either(days.length ? (isMonFri(days) ? 'un giorno feriale' : join(days.map((d) => IT_DAYS[d]), 'o')) : '', nth, 'o')}`,
  only: 'solo',
  each: ['di ogni anno', 'di ogni mese', 'di ogni settimana', 'di ogni giorno', "di ogni ora", 'di ogni minuto', 'di ogni secondo'],
  weeks: (weeks) =>
    weeks.length === 1 ? `nella settimana ${weeks[0]}` : `nelle settimane ${join(weeks.map(String), 'e')}`,
  clock: hm,
  ampm: ['AM', 'PM'],
  times: (clocks, one) => `${one ? "all'" : 'alle '}${join(clocks, 'e')}`,
  minutes: (ms) => (ms.length === 1 ? `al minuto ${ms[0]}` : `ai minuti ${numbers(ms, 'e')}`),
  seconds: (ss) => (ss.length === 1 ? `al secondo ${ss[0]}` : `ai secondi ${numbers(ss, 'e')}`),
  hours: (hs) => (hs.length === 1 ? `durante l'ora ${hs[0]}` : `durante le ore ${numbers(hs, 'e')}`),
  count: (n) => (n === 1 ? ', 1 volta' : `, ${n} volte`),
  until: (y, m, d) => `, fino ${d === 1 ? 'al 1°' : itVowelNumber(d) ? `all'${d}` : `al ${d}`} ${IT_MONTHS[m - 1]} ${y}`,
}

// ----------------------------------------------------------------------------- pt (Brazil)

const PT_DAYS = ['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo']
const PT_MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const PT_ORD = ['primeiro', 'segundo', 'terceiro', 'quarto', 'quinto']

function ptOrdinal(n: number, fem: boolean): [string, string] {
  const k = Math.abs(n)
  const fromStart = (k: number) => (k <= 5 ? PT_ORD[k - 1].slice(0, -1) + (fem ? 'a' : 'o') : `${k}${fem ? 'ª' : 'º'}`)
  if (n > 0) return [fromStart(n), '']
  if (k === 1) return [fem ? 'última' : 'último', '']
  if (k === 2) return [fem ? 'penúltima' : 'penúltimo', '']
  return [fromStart(k), ' contando do fim']
}

/** Monday to Friday (segunda-feira…) are feminine, Saturday and Sunday masculine. */
const ptFem = (d: number) => d < 5

function ptNoun(noun: Noun): [string, boolean] {
  switch (noun.k) {
    case 'day':
      return ['dia', false]
    case 'weekday':
      return ['dia útil', false]
    case 'wd':
      return [PT_DAYS[noun.wd], ptFem(noun.wd)]
    case 'days':
      return [join(noun.wds.map((d) => PT_DAYS[d]), 'ou'), ptFem(noun.wds[0])]
    case 'week':
      return ['semana', true]
    case 'occurrence':
      return ['ocorrência', true]
  }
}

const ptDay = (d: number) => (d === 1 ? '1º' : String(d))
const ptMonths = (months: number[]) => join(months.map((m) => PT_MONTHS[m - 1]), 'e')

const PT_EVERY = ['todo ano', 'todo mês', 'toda semana', 'todos os dias', 'a cada hora', 'a cada minuto', 'a cada segundo']
const PT_UNITS = ['anos', 'meses', 'semanas', 'dias', 'horas', 'minutos', 'segundos']

const pt: Lang = {
  and: 'e',
  or: 'ou',
  frame: (f, n) => (n === 1 ? PT_EVERY[f] : `a cada ${n} ${PT_UNITS[f]}`),
  everyWeekday: 'todos os dias úteis',
  weeklyOn: (days, n) => `${pt.frame(WEEKLY, n)} ${pt.onDays(days)}`,
  onWeekdays: 'de segunda a sexta-feira',
  onDays: (days) => join(days.map((d) => `${ptFem(d) ? 'na' : 'no'} ${PT_DAYS[d]}`), 'e'),
  ordinals: (items) => {
    const ords = items.map((i) => ptOrdinal(i.n, ptNoun(i.noun)[1]))
    if (allSameNoun(items) && ords.every(([, s]) => !s)) {
      const [noun, fem] = ptNoun(items[0].noun)
      return `${join(ords.map(([w]) => `${fem ? 'na' : 'no'} ${w}`), 'e')} ${noun}`
    }
    return join(
      items.map((i, x) => {
        const [noun, fem] = ptNoun(i.noun)
        const [w, suffix] = ords[x]
        return `${fem ? 'na' : 'no'} ${w} ${noun}${suffix}`
      }),
      'e'
    )
  },
  monthdays: (days) => (days.length === 1 ? `no dia ${ptDay(days[0])}` : `nos dias ${join(days.map(ptDay), 'e')}`),
  date: (month, days) =>
    (days.length === 1 ? `em ${ptDay(days[0])}` : `nos dias ${join(days.map(ptDay), 'e')}`) + ` de ${PT_MONTHS[month - 1]}`,
  ofMonths: (months) => `de ${ptMonths(months)}`,
  inMonths: (months) => `em ${ptMonths(months)}`,
  ofYear: 'do ano',
  nominal: (items, conj) => romanceNominal(items, conj, ptOrdinal, ptNoun, (_, fem) => (fem ? 'a ' : 'o ')),
  ifDays: (days, nth) =>
    `, se for ${either(days.length ? (isMonFri(days) ? 'um dia útil' : join(days.map((d) => PT_DAYS[d]), 'ou')) : '', nth, 'ou')}`,
  only: 'somente',
  each: ['de cada ano', 'de cada mês', 'de cada semana', 'de cada dia', 'de cada hora', 'de cada minuto', 'de cada segundo'],
  weeks: (weeks) => (weeks.length === 1 ? `na semana ${weeks[0]}` : `nas semanas ${join(weeks.map(String), 'e')}`),
  clock: hm,
  ampm: ['AM', 'PM'],
  times: (clocks, one) => `${one ? 'à' : 'às'} ${join(clocks, 'e')}`,
  minutes: (ms) => (ms.length === 1 ? `no minuto ${ms[0]}` : `nos minutos ${numbers(ms, 'e')}`),
  seconds: (ss) => (ss.length === 1 ? `no segundo ${ss[0]}` : `nos segundos ${numbers(ss, 'e')}`),
  hours: (hs) => (hs.length === 1 ? `durante a hora ${hs[0]}` : `durante as horas ${numbers(hs, 'e')}`),
  count: (n) => (n === 1 ? ', 1 vez' : `, ${n} vezes`),
  until: (y, m, d) => `, até ${ptDay(d)} de ${PT_MONTHS[m - 1]} de ${y}`,
}

const LANGUAGES: Record<DescribeLanguage, Lang> = { en, de, es, fr, it, pt }
function languageOf(locale: string): Lang {
  const lang = describeLanguage(locale)
  if (lang !== 'en') return LANGUAGES[lang]
  // The region is the first later part of two letters or three digits: en-GB, en_Latn_AU, en-001.
  const region = String(locale)
    .split(/[-_]/)
    .slice(1)
    .find((p) => /^([a-z]{2}|\d{3})$/i.test(p))
  if (!region || EN_US_STYLE.indexOf(region.toUpperCase()) >= 0) return en
  return region.toUpperCase() === 'CA' ? enCanada : enDayFirst
}

/** Built-in names, for checking them against Intl. @internal */
export const DESCRIBE_NAMES: Record<DescribeLanguage, { days: string[]; months: string[] }> = {
  en: { days: EN_DAYS, months: EN_MONTHS },
  de: { days: DE_DAYS, months: DE_MONTHS },
  es: { days: ES_DAYS, months: ES_MONTHS },
  fr: { days: FR_DAYS, months: FR_MONTHS },
  it: { days: IT_DAYS, months: IT_MONTHS },
  pt: { days: PT_DAYS, months: PT_MONTHS },
}
