# @morgen-so/rrule

Morgen's fork of [rrule.js](https://github.com/jkbrzt/rrule) 2.8.0. It is a
drop-in replacement with the same exports, options and query methods. It adds
bug fixes, bounded iteration, faster expansion and pluggable time zones. The
Dart package in this repository passes the same conformance corpus.

```ts
import { RRule, rrulestr } from '@morgen-so/rrule'

const rule = rrulestr('DTSTART;TZID=UTC:20240101T090000\nRRULE:FREQ=MONTHLY;BYDAY=2WE,SA')
rule.between(new Date('2024-01-01'), new Date('2024-03-01'), true)
```

It also converts recurrence to and from JSCalendar (RFC 8984):
`recurrenceFromICal` / `recurrenceToICal` for a whole recurrence, and
`rruleToJsCalendar`, `jsCalendarToRRule`, `recurrenceOverridesFromICal` and
`recurrenceOverridesToICal` for its parts. They are lenient by default
(problems go to `onWarning`; `strict: true` throws). See
[JSCalendar conversion](../../README.md#jscalendar-conversion). It follows the RFCs, not Morgen's
schemas: what a project adapts (the frequency limit, a default `interval`,
`null` for no recurrence, override components, provider writes) is in
[What the caller adapts](../../README.md#what-the-caller-adapts).

## Describing rules in words

`describeRRule(rule, options)` describes a rule in English, German, Spanish,
French, Italian or Brazilian Portuguese. `rule` is an `RRule`, its
`origOptions` or an RRULE string. An `RRule`'s `options` are rejected: rrule.js
fills them in from DTSTART (an `FREQ=MONTHLY;BYDAY=-1FR` rule gets `byhour` 9,
`byminute` 30), so they no longer say what the rule says. `options` is a
locale or `{ locale, hour12, timeZone, timeZones, dtstart }`.
`describeRRules(rules, options)` joins several rules of one event with
semicolons, for example an `RRuleSet`'s `rrules()`:

```ts
import { describeRRule, describeRRules, jsCalendarToRRule, JSCalendarRecurrenceRule } from '@morgen-so/rrule'

describeRRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=6', 'en')
// "Every 2 weeks on Tuesday and Thursday, 6 times"
describeRRule('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'de')  // "Monatlich am letzten Werktag"
describeRRule('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'fr')  // "Tous les ans le quatrième jeudi de novembre"
describeRRule('FREQ=WEEKLY;BYDAY=MO;UNTIL=20270131', 'pt-BR')
// "Toda semana na segunda-feira, até 31 de janeiro de 2027"
describeRRule('FREQ=DAILY;BYHOUR=8;BYMINUTE=30;UNTIL=20270130T233000Z', {
  locale: 'en-GB',
  hour12: true,
  timeZone: 'Asia/Tokyo',
  timeZones, // the conversions passed to the JSCalendar functions
})
// "Every day at 8:30 am, until 31 January 2027"
```

- **`locale`**: any locale (`'pt-BR'`, `'de_CH'`); other languages get
  English. In English the region decides, as `Intl` does: "January 31, 2027"
  and "9:30 AM" for `en`/`en-US`, "9:30 a.m." for `en-CA`, "31 January 2027"
  and "9:30 am" for `en-GB`, `en-AU`, `en-IN` and the rest.
- **`hour12`**: 12-hour times ("9:30 AM", Spanish "9:30 a. m."). The default
  is 24-hour ("9:30", French "9 h 30"). Pass the user's app setting.
- **`timeZone`** and **`timeZones`**: the event's time zone, and the
  `TimeZones` conversions. UNTIL is then read as a UTC instant, as RFC 5545
  requires for an event with a time zone, and its date is shown in that zone.
  Without them, a UTC UNTIL shows its UTC date. That date can be a day early
  (Tokyo, 08:30 on January 31 is `20270130T233000Z`) or a day late (Los Angeles,
  end of January 31 is `20270201T075959Z`). `timeZone` defaults to the TZID of
  an `RRule`. Leave both out only when UNTIL is a local date or time: all-day
  and floating events, and rules from `jsCalendarToRRule` with the default
  `untilForm: 'local'`. With `untilForm: 'utc'` or `'zoned'`, pass the event's
  zone and the conversions.
- **`dtstart`**: the event's start (floating), for a rule without DTSTART such
  as the output of `jsCalendarToRRule`. It gives the parts of a time of day the
  rule leaves out: a 09:30 event's `BYMINUTE=30` is "at 9:30". Without a start
  nothing is guessed ("at minute 30"). An `RRule` has its own.

For a JSCalendar rule, convert it with `keepJsCalendarMeaning` and the event's
start, so that the RRULE has the occurrences RFC 8984 gives it, and pass the
start to `describeRRule` too. Without `keepJsCalendarMeaning` a yearly rule with
only `byMonthDay` becomes an RRULE for every month:

```ts
const rule = { frequency: 'yearly', byMonthDay: [15] } satisfies JSCalendarRecurrenceRule
const start = new Date('2025-03-15T09:00:00Z') // floating: 09:00 on March 15
describeRRule(jsCalendarToRRule(rule)!) // "Every month on the 15th" (FREQ=YEARLY;BYMONTHDAY=15)
describeRRule(jsCalendarToRRule(rule, { start, keepJsCalendarMeaning: true })!, { dtstart: start })
// "Every year on March 15" (FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15)
```

Every rule part is described: frequency and interval, weekdays ("every
weekday" for Monday to Friday), nth weekdays, month days, months, year days,
week numbers, BYSETPOS, times of day, COUNT and UNTIL. A rule is first rewritten
into the simplest frequency with the same occurrences (`DAILY;BYDAY=MO` reads
"Every week on Monday"). Only what the rule states is described: a weekly
rule without BYDAY is "Every week", whatever its DTSTART. WKST and SKIP are not
described.

BYSETPOS reads "on the second Monday" when it picks among the days of BYDAY.
When it picks among several times a day, among month days, or among the one
day per period that DTSTART gives, the rule is described without it and
then ", only the second occurrence of each month". More than 10 times of day
are described by their hours, minutes and seconds, with ranges: "Every day
during hours 9–17 at minutes 0 and 30".

The Dart package gives the same text for the same rule: both run the table in
[`fixtures/describe/describe.json`](../../fixtures/describe/describe.json).
rrule.js's English-only `toText()` is unchanged.

All of rrule.js's documentation applies, with the differences below. Bugs 1–5
are described in the [repository README](../../README.md#what-changes-compared-with-rrulejs-280).

## Differences from rrule.js 2.8.0

- **Fixed expansion bugs:**
  - mixed plain and nth BYDAY;
  - BYSETPOS out of range and duplicates;
  - unsorted BYHOUR/BYMINUTE/BYSECOND;
  - sub-daily counters.

  As a result, `rule.options.byhour`, `byminute` and `bysecond` are sorted and
  de-duplicated.
- **More fixes, from the [review of 16 November 2026](../../docs/REVIEW-2026-11-16.md):**
  - week numbers at year boundaries;
  - the first week of WEEKLY + BYSETPOS rules;
  - `DTSTART;VALUE=DATE` and DTSTART parameters in any order;
  - years 0–99 and pre-1970 milliseconds;
  - `rrulestr` sets honour `options.dtstart`/`tzid`;
  - set callbacks run in chronological order;
  - caches are invalidated (set changes, mutated query dates, adapter
    changes);
  - clones keep their configuration;
  - weekday strings and UNTIL serialize correctly.
- **Validation.** `new RRule()` (and so `rrulestr`, `fromString`) throws for
  values outside RFC 5545's ranges, where rrule.js looped forever or silently
  changed the rule: negative or non-integer INTERVAL/COUNT, `BYHOUR=25`,
  `BYMONTHDAY=0`, `BYWEEKNO=54`, and so on. `RRule.parseString` still returns
  what it parsed, unchecked, as before. `COUNT=0`/`INTERVAL=0` remain empty
  rules. `BYSECOND=60` (a leap second) is accepted but never matches.
- **SKIP** (RFC 7529): `RSCALE=GREGORIAN;SKIP=FORWARD|BACKWARD` in RRULE
  strings, or the `skip` option (`'OMIT' | 'FORWARD' | 'BACKWARD'`). For
  example, a monthly rule on the 31st falls on February 29 with BACKWARD.
  rrule.js threw on these properties.
- **Bounded iteration.** Rules that never match return quickly instead of
  iterating to year 9999 or looping forever. `rule.maxPeriods` (default
  `DEFAULT_MAX_PERIODS = 200000`) is a safety net: iteration stops after that
  many *consecutive* periods without a candidate.
- **No built-in time zone conversion.** rrule.js converted TZID results with
  `Intl` (`dateInTimeZone`). Here a TZID other than UTC goes through the
  adapter installed with `setTimeZoneAdapter()`. Without one, results are the
  floating wall-clock times, which is also what `TZID=UTC` and TZID-less rules
  give in both libraries. With an adapter, UNTIL is compared as a UTC instant
  (RFC 5545), parsed RDATE/EXDATE values are converted according to their
  own form (UTC, own TZID, or floating), and cached results are discarded
  when the adapter changes.

  ```ts
  import moment from 'moment-timezone'
  import { setTimeZoneAdapter } from '@morgen-so/rrule'

  setTimeZoneAdapter({
    fromWallTime: (wall, tzid) => moment.tz(wall.toISOString().slice(0, 23), tzid).toDate(),
  })
  ```

- **Packaging.** ES2018 output: `dist/cjs` for `require` and Node, `dist/esm`
  through the `module` condition for bundlers. There is no UMD bundle.

## API compatibility

The common call shapes below are exercised against upstream rrule 2.8.0 in
[`test/api-compat.test.ts`](test/api-compat.test.ts):

- `rrulestr('DTSTART;TZID=UTC:…\nRRULE:…')`, then `.between(a, b, true)`, `.origOptions.until/.count`, assigning `.options.until`;
- `rrulestr('DTSTART:…\n…').after(date, false)`;
- `RRule.fromString(str)`, `.origOptions`, `.toString()`, `new RRule({...origOptions, freq})`;
- `RRule.parseString(body)`, `new RRule(options)`, `.after(d, false)`, `.all(callback)`;
- `RRule.parseText(text)`, `new RRule(options)`, `.toText()`, `.options.freq`;
- `RRule.YEARLY … SECONDLY`, `Frequency`, `Weekday` (`instanceof`), types `ByWeekday`, `Options`, `RRuleSet`.

The rest of the rrule.js API is unchanged and covered by rrule.js's own
tests in `test/`: `RRuleSet` with `rdate`/`exdate`/`exrule`, `before`, `count`,
`clone`, `toText`/`fromText`, caching and `noCache`.

## Development

```bash
npm ci
npm run build       # dist/esm + dist/cjs
npm test            # rrule.js suite + conformance fixtures + API compatibility
npm run bench       # vs upstream rrule 2.8.0
```

BSD 3-Clause; see [LICENCE](LICENCE).
