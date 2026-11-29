// The README's caller-side code ("What the caller adapts" and "Replacing the
// ical.ts converters") is the code of examples/caller-adapters.ts, which
// `npm run typecheck` compiles.
import * as fs from 'fs'
import * as path from 'path'
import { recurrenceLines, recurrenceToSave, ruleForWrite, warnings } from '../examples/caller-adapters'
import { jsCalendarToRRule, RRule } from '../src/index'
import { zones } from './zones'

it('the README adapters are the compiled examples', () => {
  const readme = fs.readFileSync(path.join(__dirname, '../../../README.md'), 'utf8')
  const section = readme.slice(readme.indexOf('### What the caller adapts'), readme.indexOf('## Performance'))
  const blocks = [...section.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1])
  expect(blocks.length).toBeGreaterThanOrEqual(4)
  const example = fs.readFileSync(path.join(__dirname, '../examples/caller-adapters.ts'), 'utf8')
  const lines = new Set(example.split('\n').map((l) => l.trim()))
  const missing = blocks.flatMap((b) => b.split('\n').map((l) => l.trim()).filter((l) => l && !lines.has(l)))
  expect(missing).toEqual([])
})

it('the writer recipe takes an event with overrides and no rules', () => {
  const r = recurrenceLines(undefined, { '2024-01-05T09:00:00': {} }, false, undefined)
  expect(r).toEqual({ properties: ['RDATE:20240105T090000'], overrides: [] })
  expect(recurrenceLines(null, null, false, undefined)).toEqual({ properties: [], overrides: [] })
  // A backend or integration-service rule has no `interval`.
  const weekly = { frequency: 'weekly' as const, byDay: [{ day: 'mo' }] }
  expect(recurrenceLines([weekly], null, true, null).properties).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO'])
})

it('a rule the integration service rejects is not written', () => {
  // A stand-in for the service's validator: nthOfPeriod in 1..4 or -1.
  const validate = (rule: { byDay?: { nthOfPeriod?: number }[] }) => {
    if (rule.byDay?.some((d) => d.nthOfPeriod !== undefined && ![1, 2, 3, 4, -1].includes(d.nthOfPeriod))) {
      throw new Error('byDay[i].nthOfPeriod must be an integer in [1, 2, 3, 4, -1]')
    }
  }
  warnings.length = 0
  const fifth = { frequency: 'monthly', byDay: [{ day: 'mo', nthOfPeriod: 5 }] } as const
  expect(ruleForWrite({ ...fifth, byDay: [...fifth.byDay] }, validate)).toBeNull()
  expect(warnings).toEqual(['Rule not written: byDay[i].nthOfPeriod must be an integer in [1, 2, 3, 4, -1]'])
  expect(ruleForWrite({ frequency: 'monthly', byDay: [{ day: 'mo', nthOfPeriod: -1 }] }, validate)).not.toBeNull()
})

it('a recurrence read with a warning is not saved', () => {
  const options = { timeZone: 'Europe/Zurich', zones }
  // The only RDATE is the second 02:30 of October 26, 2025: left out, so the overrides would be empty.
  warnings.length = 0
  expect(recurrenceToSave(['RDATE:20251026T013000Z'], options)).toBeNull()
  expect(warnings).toHaveLength(1)
  expect(recurrenceToSave(['RDATE:20251026T003000Z'], options)?.recurrenceOverrides).toEqual({
    '2025-10-26T02:30:00': {},
  })
  // Without the event's zone, a UTC value keeps its fields: also not saved.
  expect(recurrenceToSave(['EXDATE:20250105T090000Z'], {})).toBeNull()
  // Morgen stores no EXRULE and no hourly rule: writing the rest back would add occurrences.
  warnings.length = 0
  expect(recurrenceToSave(['RRULE:FREQ=DAILY', 'EXRULE:FREQ=WEEKLY;BYDAY=SU'], options)).toBeNull()
  expect(recurrenceToSave(['RRULE:FREQ=HOURLY'], options)).toBeNull()
  expect(warnings).toEqual([])
  expect(recurrenceToSave(['RRULE:FREQ=DAILY'], options)?.recurrenceRules).toEqual([
    { '@type': 'RecurrenceRule', frequency: 'daily', interval: 1 },
  ])
  // The stored rule keeps the RRULE's dates: the 15th of three months of 2024, not of three Januaries.
  const [stored] = recurrenceToSave(['RRULE:FREQ=YEARLY;BYMONTHDAY=15;COUNT=3'], options)!.recurrenceRules
  const start = new Date('2024-01-15T09:00:00Z')
  const back = jsCalendarToRRule(stored, { keepJsCalendarMeaning: true, start })!
  const dates = new RRule({ ...RRule.parseString(back), dtstart: start }).all()
  expect(dates.map((d) => d.toISOString().slice(0, 10))).toEqual(['2024-01-15', '2024-02-15', '2024-03-15'])
})
