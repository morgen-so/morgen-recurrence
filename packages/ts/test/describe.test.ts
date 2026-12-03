// Runs the shared table ../../fixtures/describe/describe.json (the Dart
// package runs it in packages/dart/test/describe_test.dart), and checks the
// built-in weekday and month names against Intl.
import * as fs from 'fs'
import * as path from 'path'
import {
  describeLanguage,
  describeRRule,
  describeRRules,
  DESCRIBE_LANGUAGES,
  DescribeOptions,
  Frequency,
  jsCalendarToRRule,
  JSCalendarRecurrenceRule,
  RRule,
  RRuleSet,
  TimeZones,
} from '../src/index'
import { DESCRIBE_NAMES } from '../src/describe'

interface Case {
  id: string
  dtstart: string
  rrules: string[]
  hour12?: boolean
  timeZone?: string
  text: Record<string, string>
}
const table: { locales: Record<string, string>; zones: Record<string, string>; cases: Case[] } = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../fixtures/describe/describe.json'), 'utf8')
)

/** Fixed offsets such as "+09:00", in milliseconds. */
const offset = (zone: string) => {
  const o = table.zones[zone]
  if (!o) throw new Error(`No offset for ${zone}`)
  return (o[0] === '-' ? -1 : 1) * (Number(o.slice(1, 3)) * 60 + Number(o.slice(4, 6))) * 60_000
}
const zones: TimeZones = {
  fromInstant: (instant, zone) => new Date(instant.getTime() + offset(zone)),
  toInstant: (wall, zone) => new Date(wall.getTime() - offset(zone)),
}

const options = (c: Case) =>
  c.rrules.map((r) => {
    const o = RRule.parseString(r)
    o.dtstart = new Date(`${c.dtstart}Z`)
    return o
  })

describe('describe fixtures', () => {
  for (const c of table.cases) {
    it(c.id, () => {
      const opts = (locale: string): DescribeOptions => ({ locale, hour12: c.hour12, timeZone: c.timeZone, timeZones: zones })
      for (const [locale, text] of Object.entries(c.text)) {
        expect([locale, describeRRules(options(c), opts(locale))]).toEqual([locale, text])
      }
      if (c.rrules.length === 1) {
        expect(describeRRule(options(c)[0], opts('de'))).toBe(c.text.de)
        if (!c.hour12 && !c.timeZone) expect(describeRRule(options(c)[0], 'de')).toBe(c.text.de)
      }
    })
  }

  it('maps locales to languages', () => {
    for (const [locale, lang] of Object.entries(table.locales)) {
      expect([locale, describeLanguage(locale)]).toEqual([locale, lang])
    }
  })

  it('covers every language in every case', () => {
    for (const c of table.cases) expect(DESCRIBE_LANGUAGES.filter((l) => !(l in c.text))).toEqual([])
  })
})

describe('describeRRule', () => {
  it('takes an RRule, its options or an iCalendar string', () => {
    const s = 'DTSTART:20250106T093000\nRRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3'
    const text = 'Monatlich am letzten Freitag, 3-mal'
    expect(describeRRule(s, 'de-CH')).toBe(text)
    expect(describeRRule('FREQ=MONTHLY;BYDAY=-1FR;COUNT=3', 'de')).toBe(text)
    expect(describeRRule(RRule.fromString(s), 'de')).toBe(text)
    expect(describeRRule({ freq: Frequency.MONTHLY, byweekday: RRule.FR.nth(-1), count: 3 }, 'de')).toBe(text)
    expect(describeRRule({ freq: Frequency.WEEKLY, byweekday: [0, 'WE' as never] }, 'en')).toBe(
      'Every week on Monday and Wednesday'
    )
  })

  it("rejects an RRule's parsed options", () => {
    // RRule.options moves -1FR to bynweekday and adds DTSTART's time as BYHOUR/BYMINUTE.
    const rule = RRule.fromString('DTSTART:20250106T093000\nRRULE:FREQ=MONTHLY;BYDAY=-1FR')
    expect(() => describeRRule(rule.options)).toThrow(/origOptions/)
    expect(describeRRule(rule.origOptions)).toBe('Every month on the last Friday')
  })

  it('takes the start of an RRule built without dtstart, or from the options', () => {
    const now = new Date()
    const rule = new RRule({ freq: Frequency.DAILY, byminute: 30 })
    expect(describeRRule(rule)).toBe(`Every day at ${rule.options.dtstart.getUTCHours()}:30`)
    expect(now.getTime() - rule.options.dtstart.getTime()).toBeLessThan(60_000)

    const js = { frequency: 'daily', byMinute: [30] } satisfies JSCalendarRecurrenceRule
    const start = new Date('2025-01-06T09:30:00Z')
    const rrule = jsCalendarToRRule(js, { start, keepJsCalendarMeaning: true })!
    expect(describeRRule(rrule, { dtstart: start })).toBe('Every day at 9:30')
    // Without a start, the hour isn't guessed.
    expect(describeRRule(rrule)).toBe('Every day at minute 30')
    expect(describeRRule('FREQ=DAILY;BYHOUR=8;BYMINUTE=30')).toBe('Every day at 8:30')
  })

  it('describes the JSCalendar examples of the README', () => {
    const rule = { frequency: 'yearly', byMonthDay: [15] } satisfies JSCalendarRecurrenceRule
    const start = new Date('2025-03-15T09:00:00Z')
    expect(describeRRule(jsCalendarToRRule(rule)!)).toBe('Every month on the 15th')
    expect(describeRRule(jsCalendarToRRule(rule, { start, keepJsCalendarMeaning: true })!, { dtstart: start })).toBe(
      'Every year on March 15'
    )
    // A zoned UNTIL is an instant: its date needs the event's zone.
    const until = { frequency: 'weekly', until: '2027-01-31T08:30:00' } satisfies JSCalendarRecurrenceRule
    const zoned = jsCalendarToRRule(until, { untilForm: 'zoned', timeZone: 'Asia/Tokyo', zones })!
    expect(zoned).toBe('FREQ=WEEKLY;UNTIL=20270130T233000Z')
    expect(describeRRule(zoned, { timeZone: 'Asia/Tokyo', timeZones: zones })).toBe('Every week, until January 31, 2027')
    expect(describeRRule(jsCalendarToRRule(until)!)).toBe('Every week, until January 31, 2027')
  })

  it('keeps long lists of times short', () => {
    const all = (n: number) => Array.from({ length: n }, (_, i) => i).join(',')
    const rule = `FREQ=SECONDLY;BYHOUR=${all(24)};BYMINUTE=${all(60)};BYSECOND=${all(60)}`
    expect(describeRRule(rule)).toBe('Every day during hours 0–23 at minutes 0–59 at seconds 0–59')
  })

  it('describes the rules of an RRuleSet', () => {
    const set = new RRuleSet()
    set.rrule(new RRule({ freq: Frequency.WEEKLY, byweekday: RRule.TU }))
    set.rrule(new RRule({ freq: Frequency.YEARLY, bymonth: 12, bymonthday: 31 }))
    expect(describeRRules(set.rrules(), 'fr')).toBe('Toutes les semaines le mardi; tous les ans le 31 décembre')
  })

  it('reads UNTIL in the TZID of an RRule', () => {
    const rule = RRule.fromString('DTSTART;TZID=Asia/Tokyo:20250103T083000\nRRULE:FREQ=WEEKLY;UNTIL=20270130T233000Z')
    expect(describeRRule(rule, { timeZones: zones })).toBe('Every week, until January 31, 2027')
    expect(describeRRule(rule)).toBe('Every week, until January 30, 2027')
  })

  it('falls back to English for other languages', () => {
    expect(describeRRule('FREQ=DAILY', 'ja-JP')).toBe('Every day')
  })
})

describe('regional English follows Intl', () => {
  for (const locale of ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'en-IE', 'en-PH', 'en-001']) {
    it(locale, () => {
      const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      expect(describeRRule('FREQ=DAILY;UNTIL=20270131', locale)).toContain(date.format(Date.UTC(2027, 0, 31)))
      const clock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone: 'UTC' })
      expect(describeRRule('FREQ=DAILY;BYHOUR=17;BYMINUTE=5', { locale, hour12: true })).toContain(
        clock.format(Date.UTC(2025, 0, 1, 17, 5)).replace(/[\u00a0\u202f]/g, ' ')
      )
    })
  }
})

describe('built-in names match Intl', () => {
  const utc = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, m - 1, d, h, mi))
  for (const lang of DESCRIBE_LANGUAGES) {
    const locale = lang === 'pt' ? 'pt-BR' : lang === 'en' ? 'en-US' : lang
    it(lang, () => {
      const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
      const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' })
      // 2024-01-01 is a Monday.
      expect(DESCRIBE_NAMES[lang].days).toEqual([1, 2, 3, 4, 5, 6, 7].map((d) => weekday.format(utc(2024, 1, d))))
      expect(DESCRIBE_NAMES[lang].months).toEqual([...Array(12)].map((_, m) => month.format(utc(2024, m + 1, 1))))
    })

    // hourCycle h12 (1 to 12): with hour12, older ICU data (Node 18 and 20) writes midnight as "0:05 AM" in de/es/fr/it/pt.
    it(`${lang} 12-hour times follow Intl`, () => {
      const clock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone: 'UTC' })
      for (const h of [0, 1, 9, 12, 13, 23]) {
        const text = describeRRule(`FREQ=DAILY;BYHOUR=${h};BYMINUTE=5`, { locale: lang, hour12: true })
        expect(text).toContain(clock.format(utc(2025, 1, 1, h, 5)).replace(/[\u00a0\u202f]/g, ' '))
      }
    })

    it(`${lang} UNTIL dates follow Intl`, () => {
      const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      // Day 1 is spelled 1er / 1° / 1º in fr, it and pt; Intl writes 1.
      for (const [y, m, d] of [[2027, 1, 31], [2027, 8, 8], [2026, 11, 11], [2028, 2, 29]]) {
        const text = describeRRule(`FREQ=DAILY;UNTIL=${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`, lang)
        expect(text).toContain(date.format(utc(y, m, d)))
      }
    })
  }
})
