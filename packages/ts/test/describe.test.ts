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
  Frequency,
  RRule,
  RRuleSet,
} from '../src/index'
import { DESCRIBE_NAMES } from '../src/describe'

interface Case {
  id: string
  dtstart: string
  rrules: string[]
  text: Record<string, string>
}
const table: { locales: Record<string, string>; cases: Case[] } = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../fixtures/describe/describe.json'), 'utf8')
)

const options = (c: Case) =>
  c.rrules.map((r) => {
    const o = RRule.parseString(r)
    o.dtstart = new Date(`${c.dtstart}Z`)
    return o
  })

describe('describe fixtures', () => {
  for (const c of table.cases) {
    it(c.id, () => {
      for (const lang of DESCRIBE_LANGUAGES) {
        expect([lang, describeRRules(options(c), lang)]).toEqual([lang, c.text[lang]])
      }
      if (c.rrules.length === 1) {
        expect(describeRRule(options(c)[0], 'de')).toBe(c.text.de)
      }
    })
  }

  it('maps locales to languages', () => {
    for (const [locale, lang] of Object.entries(table.locales)) {
      expect([locale, describeLanguage(locale)]).toEqual([locale, lang])
    }
  })

  it('covers every language in every case', () => {
    for (const c of table.cases) expect(Object.keys(c.text).sort()).toEqual([...DESCRIBE_LANGUAGES].sort())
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

  it('describes the rules of an RRuleSet', () => {
    const set = new RRuleSet()
    set.rrule(new RRule({ freq: Frequency.WEEKLY, byweekday: RRule.TU }))
    set.rrule(new RRule({ freq: Frequency.YEARLY, bymonth: 12, bymonthday: 31 }))
    expect(describeRRules(set.rrules(), 'fr')).toBe('Toutes les semaines le mardi; tous les ans le 31 décembre')
  })

  it('falls back to English for other languages', () => {
    expect(describeRRule('FREQ=DAILY', 'ja-JP')).toBe('Every day')
  })
})

describe('built-in names match Intl', () => {
  const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d))
  for (const lang of DESCRIBE_LANGUAGES) {
    const locale = lang === 'pt' ? 'pt-BR' : lang === 'en' ? 'en-US' : lang
    it(lang, () => {
      const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
      const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' })
      // 2024-01-01 is a Monday.
      expect(DESCRIBE_NAMES[lang].days).toEqual([1, 2, 3, 4, 5, 6, 7].map((d) => weekday.format(utc(2024, 1, d))))
      expect(DESCRIBE_NAMES[lang].months).toEqual([...Array(12)].map((_, m) => month.format(utc(2024, m + 1, 1))))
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
