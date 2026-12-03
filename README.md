# morgen-recurrence

RFC 5545 recurrence rule (RRULE) expansion in two small idiomatic
implementations that must produce **identical** results:

| package | language | origin |
|---|---|---|
| [`packages/ts`](packages/ts) — `@morgen-so/rrule` | TypeScript | fork of [rrule.js](https://github.com/jkbrzt/rrule) 2.8.0, drop-in API |
| [`packages/dart`](packages/dart) — `morgen_rrule` | Dart | port of the rrule.js core |

Both run one shared conformance corpus, [`fixtures/`](fixtures), in CI, plus a
differential fuzz job on fresh random rules. Both also convert recurrence to
and from JSCalendar (RFC 8984; see [JSCalendar conversion](#jscalendar-conversion)).
Both describe rules in words, identically, in English, German, Spanish, French,
Italian and Brazilian Portuguese (`describeRRule`; see the package READMEs).
Neither package contains time
zone data: rules are expanded on floating (wall-clock) times, and the
TypeScript package takes TZID conversions from an injected adapter (see
[Time zones](#time-zones)).

## What changes compared with rrule.js 2.8.0

Unless marked otherwise, each is fixed identically in both packages and pinned
by [`fixtures/regressions.json`](fixtures/regressions.json):

1. **Mixed plain and nth BYDAY** in MONTHLY/YEARLY rules (`BYDAY=2WE,SA`) produced
   no occurrences (rrule.js intersected the two sets). Now a day matches if it
   matches either, as RFC 5545 says.
2. **BYSETPOS**: a negative position beyond the size of the set returned the
   first element of the set, and equal results were emitted twice.
   `MONTHLY;BYDAY=MO;BYSETPOS=-1,-6,5;COUNT=4` from 2024-01-01 gave Jan 1, Jan 29,
   Jan 29, Feb 5. Now it gives Jan 29, Feb 26, Mar 25, Apr 29.
3. **Unsorted BYHOUR/BYMINUTE/BYSECOND** (`DAILY;BYHOUR=18,9`) emitted times out of
   order, which also made UNTIL/COUNT cut the series at the wrong place. Values
   are now sorted and de-duplicated.
4. **Runaway iteration**: rules that never match iterated to year 9999 (seconds
   per call; for example `DAILY;BYDAY=SA,MO;BYSETPOS=2`), and some sub-daily rules
   looped forever (`HOURLY;INTERVAL=6;BYHOUR=3` from 00:00). Iteration now stops:
   - past the query's upper bound or UNTIL;
   - when the BYSETPOS positions cannot exist;
   - when a sub-daily BYHOUR/BYMINUTE/BYSECOND is unreachable;
   - after 200,000 consecutive periods without any candidate (`maxPeriods`).

   Productive rules are not capped.
5. **MINUTELY/SECONDLY with BYHOUR/BYMINUTE**: the counter now advances like
   python-dateutil. rrule.js misaligned the INTERVAL grid when carrying into the
   next minute or hour (it gave 09:10:03 instead of 09:10:04), skipped days, or
   looped. This was found while verifying the corpus. Calendar events
   practically never use these frequencies.

These came out of the [correctness review of 16 November 2026](docs/REVIEW-2026-11-16.md):

6. **Invalid values are rejected** (RFC 5545 ranges). rrule.js looped forever
   on `INTERVAL=-1` or `INTERVAL=wat`, treated `COUNT=-1` as unbounded, rolled
   `BYHOUR=25` into the next day, and dropped `BYMONTHDAY=0`. Such rules now
   throw. `COUNT=0`/`INTERVAL=0` remain empty rules, and `BYSECOND=60` (a leap
   second) never matches.
7. **Week numbers at year boundaries** (BYWEEKNO, also wrong in python-dateutil):
   January 1–2, 2022 are in week 52 of 2021, and December 30, 2024 is in week
   1 = week −52 of 2025.
8. **WEEKLY + BYSETPOS**: the first week is the whole week containing DTSTART,
   so positions count the same as in every other week. rrule.js counted from
   DTSTART.
9. **SKIP** (RFC 7529 `RSCALE=GREGORIAN;SKIP=FORWARD|BACKWARD`, JSCalendar
   `skip`): February 31 can become March 1 or February 29 instead of being
   dropped. A date moved into the next month is ordered among that month's
   own dates, and its nth BYDAY is checked within the month it lands in.
10. **TS only**:
    - `DTSTART;VALUE=DATE` and DTSTART parameters in any order (rrule.js fell
      back to "now");
    - years 0–99 and milliseconds before 1970;
    - `rrulestr` sets honour `options.dtstart`/`tzid`;
    - set callbacks see dates in chronological order; rules are expanded in
      batches of at most 65,536 dates and EXRULEs seek to each candidate, so
      memory does not grow with how far or how densely a rule runs (CPU
      still does, as for any query);
    - caches are invalidated by set changes, by mutated query dates and by
      adapter changes;
    - clones keep their configuration;
    - weekday strings and UNTIL serialize correctly.

    With a time-zone adapter: UNTIL is compared as a UTC instant, and each
    RDATE/EXDATE value keeps its own time domain (UTC, its own TZID, or the
    set's) when it is converted, ordered, de-duplicated and serialized. An
    RDATE's TZID no longer becomes the zone of a UTC DTSTART.
11. **Dart only**:
    - `iterate(before:)` never yields past its bound;
    - `fromJsCalendar` adds RFC 8984's implicit properties (a yearly rule with
      `byMonthDay` means the start month only).

Performance work, with identical results (see the [benchmarks](#performance)):

- iteration on epoch milliseconds instead of `Date` objects;
- a compact, reused day set instead of a fresh year-long array per period;
- year masks cached per year (rrule.js rebuilt them every period);
- precomputed lookup tables for the BY* filters;
- numeric bounds in `IterResult`.

## Layout

```
fixtures/               shared conformance corpus (JSON, one case per line)
fixtures/conversion/    hand-written JSCalendar conversion cases
fixtures/describe/      hand-reviewed rule descriptions in six languages (describeRRule)
packages/ts/            @morgen-so/rrule: src/, test/ (rrule.js suite + conformance + API compat), bench/
packages/dart/          morgen_rrule: lib/, test/ (focused tests + conformance), bench/
tools/gen-fixtures.mjs  regenerates fixtures/ from the TypeScript package
tools/verify.mjs        checks every fixture against an independent RFC oracle (and python-dateutil)
tools/verify/oracle.mjs brute-force RRULE evaluator written from the RFCs, sharing no code with the packages
tools/fuzz.mjs          fresh random rules for TS-vs-Dart differential runs
tools/impact.mjs        which rules behave differently from an upstream rrule.js version
docs/IMPACT.md          what changes for real events after switching, and how to count them
docs/PERFORMANCE.md     benchmarks and where the time went
docs/REVIEW-2026-11-16.md  response to the correctness review: verdicts, fixes, tests
.github/workflows/ci.yml
```

## Running the tests

```bash
cd packages/ts && npm ci && npm run build && npm test
```

```bash
cd packages/dart && dart pub get && dart test
```

Current status:

- Both packages pass all **9,425** corpus cases. Dart also runs the 9,107
  cases that carry a JSCalendar rule through `fromJsCalendar`, with their
  RFC 8984 expectations.
- The TS package also passes rrule.js's own unit tests, the API compatibility
  checks against upstream, and the review regression tests: 483 tests in
  total.
- Differential fuzzing (seed 16112030, 50,000 fresh rules): TS and Dart
  agree on all of them, and the independent oracle agrees on all 44,475 in
  its scope.

## The fixture corpus

| file | cases | content |
|---|---|---|
| `regressions.json` | 47 | one or more per fixed bug, expected values verified by hand |
| `rfc5545.json` | 42 | the examples of RFC 5545 §3.8.5.3; the dates printed in the RFC are asserted |
| `rrulejs-suite.json` | 229 | rrule.js's own `testRecurring` cases (without TZID, BYEASTER, RRuleSet) |
| `random.json` | 4,000 | random DAILY to YEARLY rules biased to edge cases (month ends, leap days, nth weekdays, BYSETPOS, WKST) |
| `weekno.json` | 1,500 | BYWEEKNO/BYYEARDAY with every WKST |
| `subdaily.json` | 800 | HOURLY/MINUTELY/SECONDLY, including unreachable BYHOUR/BYMINUTE |
| `skip.json` | 1,200 | MONTHLY/YEARLY with SKIP=FORWARD/BACKWARD (RFC 7529 / JSCalendar `skip`) |
| `skip-overlap.json` | 1,000 | SKIP with several hours, BYSETPOS and nth BYDAY: moved dates inside the next period, all four queries |
| `historical.json` | 600 | DTSTART before 1970 (with milliseconds) and in years 1–999 |
| `jscalendar.json` | 7 | JSCalendar rules whose meaning differs from the plain RRULE mapping (RFC 8984), verified by hand |

Format of a case (see [`fixtures/README.md`](fixtures/README.md)):

```json
{"id":"regression-0003","bug":"bysetpos","dtstart":"2024-01-01T09:00:00",
 "rrule":"FREQ=MONTHLY;BYDAY=MO;BYSETPOS=-1,-6,5;COUNT=4",
 "query":{"method":"all"},
 "expected":["2024-01-29T09:00:00","2024-02-26T09:00:00","2024-03-25T09:00:00","2024-04-29T09:00:00"]}
```

### Regenerating

```bash
(cd packages/ts && npm run build)
node tools/gen-fixtures.mjs
```

Expected values come from the TypeScript package. The generator fails if any
hand-verified expectation does not hold (regressions, RFC dates, rrule.js's own
expected values). CI fails if the committed corpus differs from a fresh
generation. To add a case, append it to `tools/lib/handwritten.mjs` (with
`expected` checked by hand) or change a generator in `tools/lib/random.mjs`.

### Independent verification

Expected values come from the TypeScript package, so they are checked
against implementations that share none of its code:

```bash
node tools/verify.mjs fixtures/*.json   # the RFC oracle alone: seconds, no dependencies
pip install python-dateutil==4.0.0
python -I tools/verify/dateutil_eval.py /tmp/du.json fixtures/*.json   # ~6 min: dateutil spins on never-matching rules
node tools/verify.mjs --dateutil /tmp/du.json fixtures/*.json
```

**Primary check: `tools/verify/oracle.mjs`.** A brute-force evaluator written
from RFC 5545 (plus RFC 7529/8984 for SKIP). It walks every day of every
period and applies each BY* part as a plain predicate, then BYSETPOS. It
collects the candidates of all periods, sorts them, and only then applies
DTSTART, UNTIL, COUNT and the query. It uses its own calendar arithmetic, with week 1
defined as the week containing January 4. It covers DAILY to YEARLY rules
with every BY* part, BYSETPOS, SKIP and invalid values. Result: **8,421 of
8,421** in-scope corpus cases agree.

**Secondary check: python-dateutil 4.0.0,** for the 1,004 sub-daily and
leap-second cases outside the oracle's scope. Known differences are reported
separately:
- dateutil rejects rules whose BY* parts can never match (fixture: empty);
- it spins on never-matching rules (fixture: empty);
- it drops DTSTART milliseconds.

It also disagrees with the oracle where the oracle confirmed this package:
mixed BYDAY, week numbers, weekly BYSETPOS and SKIP. Those are bugs or gaps
in dateutil.

CI runs the oracle on the corpus and on every fresh fuzz batch, and the
dateutil check on every push.

### Differential fuzzing

```bash
node tools/fuzz.mjs /tmp/fuzz.json 12345 50000
node tools/verify.mjs /tmp/fuzz.json   # the oracle checks the TS expectations
(cd packages/dart && FIXTURES=/tmp/fuzz.json dart test test/conformance_test.dart)
```

## Time zones

Neither library contains time zone data or calls `Intl`. Rules are expanded
on floating times: `Date`/`DateTime` values whose UTC fields hold the wall
clock. Callers that pass `DTSTART;TZID=UTC:…` and convert the results with
their own time-zone library keep working unchanged.

The TypeScript package keeps rrule.js's TZID syntax. When a rule or set has a
TZID other than UTC, it asks an injected adapter to convert. Without an
adapter, the wall-clock time is returned as it is:

```ts
import moment from 'moment-timezone'
import { setTimeZoneAdapter } from '@morgen-so/rrule'

setTimeZoneAdapter({
  fromWallTime: (wall, tzid) => moment.tz(wall.toISOString().slice(0, 23), tzid).toDate(),
})
```

With an adapter, UNTIL is compared as the UTC instant RFC 5545 requires for
zoned rules. Each parsed RDATE/EXDATE value is converted once, according to
its own form: a UTC `…Z` value as is, a `;TZID=` value with its own zone, a
floating value with the set's zone. Changing the adapter discards cached
results.

DST gaps and folds are the adapter's business; the engine is floating by
design.

The Dart package has no TZID at all; callers convert the floating results.

## JSCalendar conversion

Both packages convert between iCalendar recurrence (RFC 5545, RFC 7529 SKIP)
and JSCalendar (RFC 8984), as
[draft-ietf-calext-jscalendar-icalendar-31](https://datatracker.ietf.org/doc/draft-ietf-calext-jscalendar-icalendar/)
defines it (sections 2.3.18 EXDATE, 2.3.30 RDATE, 2.3.33 RRULE, 3.2). The
conversion follows the RFCs, not any product's schema: what Morgen's apps need
on top is done by the caller (see [What the caller adapts](#what-the-caller-adapts)).
The TypeScript names take an options object; Dart has the same names with
named arguments.

| | function |
|---|---|
| a whole recurrence: RRULE/EXRULE/EXDATE/RDATE lines → `recurrenceRules`, `excludedRecurrenceRules`, `recurrenceOverrides` | `recurrenceFromICal(lines, { timeZone, zones, keepRRuleMeaning })` |
| and back | `recurrenceToICal({ recurrenceRules, excludedRecurrenceRules, recurrenceOverrides }, { form, timeZone, zones, isOccurrence, start, keepJsCalendarMeaning })` |
| one RRULE → RecurrenceRule | `rruleToJsCalendar(rrule, { timeZone, zones, keepRRuleMeaning })` |
| one RecurrenceRule → RRULE | `jsCalendarToRRule(rule, { untilForm, timeZone, zones, start, keepJsCalendarMeaning })` |
| EXDATE/RDATE ↔ `recurrenceOverrides` | `recurrenceOverridesFromICal(lines, { timeZone, zones })`, `recurrenceOverridesToICal(overrides, { form, timeZone, isOccurrence })` |

Every function also takes `strict` and `onWarning` (below).

- **Time zones.** The library has no time zone data and never uses the
  machine's zone. `timeZone` is the event's JSCalendar `timeZone` (none for a
  floating or all-day event), and `zones` has two functions from the
  caller's time zone library: `toInstant(wallClock, timeZone)` and
  `fromInstant(instant, timeZone)`. `toInstant` follows RFC 5545 section
  3.3.5: a local time that occurs twice is its first instant, and one that
  does not occur is read with the offset before the gap (moment-timezone
  does both). `UTC` and `Etc/UTC` need no `zones`. A value that needs
  `timeZone` or `zones` and does not get them is reported: strict mode
  throws, and lenient mode warns and keeps the value's fields.

- **Literal by default.** Each part maps to its property, as the draft says:
  values in lower case, BYDAY to NDay objects (with `@type`), BYMONTH to
  strings. Only the parts that are written are set: `interval` appears only
  when INTERVAL is written (RFC 8984's default is 1). INTERVAL=1 is left out
  on the way back. RRULE parameters before the colon
  (`RRULE;X-EVOLUTION-ENDDATE=…:FREQ=…`) are allowed, as RFC 5545 allows
  them. Non-Gregorian RSCALE rules (`RSCALE=HEBREW;BYMONTH=5L`) are
  converted, even though the engine only expands Gregorian rules.
- **COUNT and UNTIL together** are invalid in both RFCs. Strict mode throws;
  lenient mode keeps COUNT and leaves UNTIL out, with a warning.
- **UNTIL** is a LocalDateTime in the event's time zone. A date becomes
  midnight, a local time stays as written, and a UTC time becomes the wall
  clock of `timeZone`. Back, it takes the form of the event's DTSTART (`form`
  / `untilForm`: `date`, `local`, `utc`, or `zoned`, which converts to UTC as
  RFC 5545 requires).
  - The local time keeps the occurrences up to the UTC instant. In an hour
    that occurs twice, a local time names the first pass (RFC 8984 section
    1.4.5), so an UNTIL in the second pass becomes the last second of that
    hour: for Zurich, `UNTIL=20251026T013000Z` is the second 02:30 and
    becomes `2025-10-26T02:59:59`, which keeps an occurrence at 02:45
    (`00:45Z`). Written back it is `UNTIL=20251026T005959Z`, with the same
    occurrences.
  - A stored `until` at a local time that a time change skips is written as
    RFC 5545 section 3.3.5 and RFC 8984 read it, with the offset before the
    change: 02:30 on March 30, 2025 in Zurich is `UNTIL=20250330T013000Z`.
    That instant is 03:30, so it reads back as `2025-03-30T03:30:00`. An
    expander that compares local times, like this library's, then gives a
    rule between the two (at 03:15) one more occurrence. The same hour has a
    limit on reading: a UTC UNTIL just after it keeps a rule's occurrence at
    a skipped local time before it.
- **Implicit properties.** RFC 8984 section 4.3.3.1 (step 3) adds properties
  that RFC 5545 implementations such as rrule.js do not. So a literal mapping
  can change the occurrences of a few rules: `FREQ=YEARLY;BYMONTHDAY=15` is the
  15th of every month in rrule.js, but only of the start month as JSCalendar.
  - `keepRRuleMeaning` adds what keeps the rrule.js occurrences (here `byMonth`
    1–12; for "Friday the 13th" style rules, `byYearDay` 1–366). Two kinds of
    rule are reported to `onWarning` (in strict mode too): a non-Gregorian
    RSCALE where a month list would be needed (the library does not know the
    months of other calendars, so the rule stays literal), and yearly rules
    with BYMONTHDAY above 28, an nth BYDAY and SKIP forward or backward, where
    a skipped day can move into another month. That is 56 of the corpus's
    9,425 rules; 51 of them still give the rrule.js dates, which the tests
    check, and the other 5 are listed in the tests by id.
  - `keepJsCalendarMeaning` adds what RFC 8984 adds for the start, so that
    rrule.js gives the JSCalendar occurrences. With a non-Gregorian RSCALE, the
    start's month and day in that calendar are not computed: they are left out,
    with a warning (a weekday is still added).
  - **The start.** RFC 8984 and RFC 5545 both count the start as the first
    occurrence, and RFC 5545 calls the recurrence set undefined when the start
    does not match the rule. Example: an event starting on Monday 2024-01-01
    with "weekly on Friday, `count` 2". rrule.js gives Jan 5 and Jan 12 for
    `FREQ=WEEKLY;COUNT=2;BYDAY=FR`, and other clients may give Jan 1 and Jan 5.
    The library writes the rule as it is and, with `keepJsCalendarMeaning` and
    `start`, warns. It does not rewrite the rule (for example with an RDATE for
    the start), because the rewrite does not survive reading it back.
- **What RFC 5545 does not allow in a rule.** RFC 5545 section 3.3.10 allows
  BYMONTHDAY not with WEEKLY, BYYEARDAY not with DAILY, WEEKLY or MONTHLY,
  BYWEEKNO only with YEARLY, a numbered BYDAY only with MONTHLY or YEARLY
  (and not with BYWEEKNO), BYSETPOS only with another BY part, and no
  BYHOUR, BYMINUTE or BYSECOND when the start is a date. JSCalendar allows
  all of these, and so does rrule.js. `jsCalendarToRRule` writes such a rule
  as it is with a warning, since a calendar may reject it
  (`FREQ=WEEKLY;BYMONTHDAY=15;BYDAY=MO`, `FREQ=MONTHLY;BYSETPOS=2`, or
  `FREQ=DAILY;BYHOUR=9` with `untilForm: 'date'`); strict mode throws.
  Reading such an RRULE stays allowed, as providers send them.
- **Overrides.** An EXDATE is `{"excluded": true}`, an RDATE is `{}`, and an
  RDATE PERIOD is `{"duration": …}`. The values are compared as UTC instants
  first, and become keys last:
  - A UTC value has its instant, a value with a TZID gets it from `zones`,
    and a value without a zone is in the event's wall clock. An EXDATE
    removes the RDATEs of its instant, and the same instant twice is one
    RDATE, whatever zones the values are written in. When one of two equal
    RDATEs is a PERIOD, its duration is kept, in either order. Two PERIODs
    of one start with different ends are reported, and the first is kept;
    `PT1H`, `PT60M` and an explicit end an hour later are the same.
    Comparing days with hours (`P1D` and `PT24H`) needs `zones`; without it
    the pair is reported.
  - A key is a local time in the event's zone, and it names one instant: of
    a local time that occurs twice (when clocks go back), the first (RFC
    8984 section 1.4.5). The second one has no key. In Zurich on October 26,
    2025, `00:30Z` and `01:30Z` are both 02:30: the first is the key
    `2025-10-26T02:30:00`, and an RDATE or EXDATE at `01:30Z` cannot be
    written. It is left out with a warning (strict mode throws), so a round
    trip never moves or restores an occurrence. An EXDATE that only removes
    an RDATE of the same instant needs no key and is fine.
  - A local time that a time change skips is read with the offset before the
    change (RFC 5545 section 3.3.5): in Zurich on March 30, 2025, 02:30 is
    `01:30Z`, which is 03:30. An RDATE there gets the key of its instant,
    `2025-03-30T03:30:00`, however it is written. An EXDATE at that instant
    is excluded under both names, `…T02:30:00` and `…T03:30:00`, because the
    occurrence of a rule at 02:30 has the first as its id and the occurrence
    of a rule at 03:30 the second. The key that matches no occurrence
    excludes nothing. This needs `zones`; without it, a value in the event's
    own zone keeps its fields. The skipped name is found for a change of up
    to a day (Apia skipped December 30, 2011). A PERIOD that starts at a
    skipped local time counts its days from the start as written, so
    `TZID=Europe/Zurich:20250330T023000/P1D` is `PT23H` in every event zone.
  - A PERIOD's duration is kept as written when the period is in the event's
    own wall clock (`TZID=Europe/Zurich:20250329T090000/P1D` in a Zurich
    event stays `P1D`), or has no days or weeks. Otherwise its days are days
    of another zone (RFC 5545 section 3.3.6), and RFC 8984 would add them in
    the event's zone, so the duration becomes the time elapsed, in hours:
    for a Zurich event, `20250329T110000Z/P1D` is `PT24H` (12:00 Saturday to
    13:00 Sunday). An explicit end always becomes the time elapsed: in
    Europe/Zurich, `20250330T013000/20250330T033000` is `PT1H`. The start
    and the end are each read by their own form: for a Zurich event,
    `20250106T090000/20250106T100000Z` starts at `08:00Z` and is `PT2H`.
  - A PERIOD must end after its start (RFC 5545 section 3.3.9). A zero
    duration, or an end at or before the start, is reported; lenient mode
    then keeps the start as a plain RDATE.
  - Back, an excluded patch is an EXDATE and `{}` is an RDATE. A duration-only
    patch is an RDATE PERIOD only when `isOccurrence` says the rule does not
    generate that date. Without `isOccurrence`, it is a plain RDATE and an
    entry in `overrides`, which is right in both cases. Patches that change
    an occurrence are returned in `overrides`, for a recurrence override
    component.
  - A zero duration is never written as a PERIOD (RFC 5545 requires a
    positive one); it goes to `overrides`.
- **Lenient by default.** Data from providers and feeds is converted as well
  as it can be. Each problem is reported to `onWarning` and the rest is kept:
  - `X-` parts are ignored silently; unknown parts, malformed or out-of-range
    values and INTERVAL < 1 are left out;
  - names and values may be in any case, with spaces, trailing `;` and folded
    lines;
  - UNTIL and stored `until` values may be dates, have fractional seconds,
    `Z` or an offset;
  - impossible dates move forward within their own year, as rrule.js does
    (February 30, 2023 is March 2);
  - an EXDATE PERIOD counts by its start;
  - other lines in a recurrence are skipped.

  - year days and week numbers of non-Gregorian rules go up to 385 and 55
    (`RSCALE=HEBREW;BYYEARDAY=370` is valid); Gregorian rules keep RFC 5545's
    366 and 53.

  Only a rule without a readable frequency is null (left out of a whole
  recurrence). With `strict: true`, each of these throws instead (TS `Error`,
  Dart `FormatException`). Lenient output equals strict output for every
  rule strict accepts (checked on the corpus).
- **Not covered.** Microsoft Graph's recurrence pattern, and the rest of an
  event. Google's recurrence is RRULE lines, so it is covered.

Tests:
- [`fixtures/conversion/jscalendar.json`](fixtures/conversion/jscalendar.json)
  has hand-written cases: the draft's own examples, time zones as offsets
  (fixed, or with a change for daylight saving), strict errors, lenient
  repairs (with the expected number of warnings), and real-world quirks.
- The conformance tests also check every corpus case by its occurrences: the
  RRULE → JSCalendar → RRULE round trip, `keepRRuleMeaning` evaluated as
  JSCalendar (or a warning), and `keepJsCalendarMeaning` against
  `jscalExpected`. They also check that lenient equals strict.
- Round trips are stable for every corpus rule: RRULE → JSCalendar → RRULE →
  JSCalendar gives the same rule, and a whole series through
  `recurrenceToICal` → `recurrenceFromICal` → `recurrenceToICal` (with the
  start and `keepJsCalendarMeaning`) gives the same lines, so a sync loop
  never changes an event.
- Strict export throws on exactly the corpus rules that RFC 5545 does not
  allow, and lenient export warns only for those.
- Generated tests (`roundtrip.test.ts`, `roundtrip_test.dart`; seed in
  `ROUNDTRIP_SEED`) compare UTC instants, with the real 2025 time changes of
  Zurich and New York (checked against the platform's zone data in
  `zones.test.ts`):
  - 2,000 RDATE periods around the time changes, in UTC and two zones, with
    an end or a duration in days and hours, read into an event in another
    zone, keep their start and end instants;
  - a UTC UNTIL at every quarter hour of the four days with a time change
    keeps exactly the occurrences up to its instant, read and written back;
  - 1,000 sets of UTC RDATEs and EXDATEs around the repeated hour are read,
    written back and resolved to instants again: every added or excluded
    instant that has a key comes back, and no other;
  - 500 sets of overrides in each form come back from their lines and are
    written again unchanged;
  - 50,000 values are read in linear time.
- Both packages give the same output for every rule in the corpus.

### What the caller adapts

The library gives what the RFCs say. These cases need a few lines in the
project that uses it, because they come from Morgen's schemas or from how a
project writes to a provider.

**Morgen's rule type.** Desktop and Kai type a rule with
`frequency: 'yearly' | 'monthly' | 'weekly' | 'daily'`, a required
`interval: number`, and `NDay.day: string`; the backend has the same with
`interval` optional. The library's type allows HOURLY to SECONDLY, leaves
`interval` out when INTERVAL is not written, and types `day` as
`'mo' | … | 'su'`. So each direction needs a few lines:

```ts
const MORGEN_FREQUENCIES = ['yearly', 'monthly', 'weekly', 'daily'] as const

/** A library rule as Morgen stores it, or null for a rule Morgen cannot store. */
function toMorgenRule(rule: JSCalendarRecurrenceRule | null): MorgenRecurrenceRule | null {
  if (!rule || !(MORGEN_FREQUENCIES as readonly string[]).includes(rule.frequency)) return null
  return { ...rule, frequency: rule.frequency as MorgenRecurrenceRule['frequency'], interval: rule.interval ?? 1 }
}

const DAYS: readonly string[] = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su']
const isDay = (d: string): d is JSCalendarDay => DAYS.includes(d)

/** A stored rule: desktop's and Kai's, or the backend's and the integration service's (`interval` optional). */
type StoredRule = Omit<MorgenRecurrenceRule, 'interval'> & { interval?: number }

/** A stored Morgen rule as the library's rule: weekdays checked, unknown ones left out. */
function fromMorgenRule(rule: StoredRule, warn?: OnWarning): JSCalendarRecurrenceRule {
  const byDay = rule.byDay?.flatMap((d): JSCalendarNDay[] => {
    const day = d.day.toLowerCase()
    if (isDay(day)) return [{ ...d, day }]
    warn?.(`Unknown weekday ${d.day} left out`)
    return []
  })
  return { ...rule, byDay }
}
```

- `FREQ=HOURLY;INTERVAL=2` gives `{frequency: "hourly", interval: 2}`, which
  `toMorgenRule` turns into null. Whether to drop the event's recurrence or
  reject the event is the project's choice.
- `FREQ=WEEKLY;BYDAY=MO` gives no `interval`; `toMorgenRule` sets 1.
- A stored rule goes to `jsCalendarToRRule(fromMorgenRule(rule, onWarning))`.
- Mobile compares stored rules with presets by equality. If mobile adds
  `interval: 1` on read, it must add it to the presets too (or compare
  without it), or "Weekly" shows as "Custom".

**The integration service's `rscale`.** Its rule types `rscale` as a CLDR
calendar id and weekdays as the library does, so only `rscale` needs
narrowing on import (the other direction compiles as it is):

```ts
// The integration service has this list as CLDR_CALENDAR_IDS (src/cldr/calendars.ts).
const CLDR_CALENDARS: readonly string[] = [
  'buddhist', 'chinese', 'coptic', 'dangi', 'ethiopic', 'ethiopic-amete-alem', 'generic', 'gregorian',
  'hebrew', 'indian', 'islamic', 'islamic-civil', 'islamic-rgsa', 'islamic-tbla', 'islamic-umalqura',
  'japanese', 'persian', 'roc',
]
const isCldrCalendar = (c: string): c is CldrCalendar => CLDR_CALENDARS.includes(c)

/** A library rule for the integration service, or null for a calendar it does not know. */
function toIntegrationRule(rule: JSCalendarRecurrenceRule | null): IntegrationRecurrenceRule | null {
  if (!rule || !(MORGEN_FREQUENCIES as readonly string[]).includes(rule.frequency)) return null
  const { rscale, ...rest } = { ...rule, frequency: rule.frequency as MorgenRecurrenceRule['frequency'] }
  if (rscale === undefined) return rest
  return isCldrCalendar(rscale) ? { ...rest, rscale } : null
}
```

These adapters, and the time zone adapter and writer below, are compiled in
CI from
[`packages/ts/examples/caller-adapters.ts`](packages/ts/examples/caller-adapters.ts),
against copies of the shapes of the projects' rule types; a test checks that
the README's code is the same as that file, and runs the writer on an event
with overrides and no rules, and `ruleForWrite` on a rejected rule.

**No recurrence.** The library returns empty lists and maps
(`recurrenceFromICal([])` is `{recurrenceRules: [], excludedRecurrenceRules: [], recurrenceOverrides: {}}`),
which is valid JSCalendar. The apps use `null` for "does not repeat":

```ts
const r = recurrenceFromICal(lines, options)
const recurrenceRules = r.recurrenceRules.length ? r.recurrenceRules : null
```

**Warnings and saving.** In lenient mode, a warning means the result is
not all of the input. Three kinds matter before saving:

- a value was left out: an RDATE or EXDATE at the second of two equal local
  times, or a value that cannot be read;
- a value was kept without conversion: a UTC UNTIL, EXDATE or RDATE, when
  `timeZone` or `zones` is missing, keeps its UTC clock fields as if they
  were local;
- a part of a rule was left out or changed.

Desktop and Kai store an empty override map as `null`, which deletes the
stored overrides. If the only RDATE of an event was left out, saving that
result, or writing it back to the provider, removes the occurrence for
good.

A part can also be lost after the conversion, without a warning, because
the stored schema holds less than the library returns. Desktop, Kai and the
integration service keep `recurrenceRules` and `recurrenceOverrides` only,
so an EXRULE (`excludedRecurrenceRules`) is not stored: a daily rule with an
EXRULE for Sundays would be written back as `RRULE:FREQ=DAILY`, with every
Sunday. `toMorgenRule` drops an hourly rule in the same way. Stored rules
are expanded as JSCalendar, so read them with `keepRRuleMeaning`: without
it, `FREQ=YEARLY;BYMONTHDAY=15;COUNT=3` from January 15, 2024 would move
from three months of 2024 to January 15 of three years. So check what
is left after the conversion to the stored schema, and when a part is
missing, keep what is stored and skip the recurrence write:

```ts
/**
 * A recurrence as Morgen stores it, or null when what is stored would not be
 * all of the input: a warning says a part was left out or not converted,
 * there is an EXRULE (Morgen stores no `excludedRecurrenceRules`), or a rule
 * is one Morgen cannot store.
 */
function recurrenceToSave(lines: string[], options: RecurrenceFromICalOptions) {
  let warned = false
  const recurrence = recurrenceFromICal(lines, {
    ...options,
    // Stored rules are expanded as JSCalendar: keep the RRULE's occurrences.
    keepRRuleMeaning: true,
    onWarning: (message) => {
      warned = true
      onWarning(message)
    },
  })
  const rules = recurrence.recurrenceRules.flatMap((rule) => toMorgenRule(rule) ?? [])
  if (warned || recurrence.excludedRecurrenceRules.length || rules.length < recurrence.recurrenceRules.length) {
    return null
  }
  return { recurrenceRules: rules, recurrenceOverrides: recurrence.recurrenceOverrides }
}
```

The integration service does the same with `toIntegrationRule` and its
write validator (`ruleForWrite` below).

**The integration service's write validator.** It accepts less than RFC
8984 allows and the library gives: no `count: 0`, `nthOfPeriod` only 1 to 4
or -1 (not a fifth Monday), `byYearDay` only up to 366 (not Hebrew day 370),
and no `byHour`, `byMinute` or `bySecond`. `toIntegrationRule` only narrows
the types, so keep the validator at the write boundary, after it, and decide
there whether to drop the rule or reject the write:

```ts
/**
 * A rule for an integration-service write, or null when the service does not
 * take it: its write validator (passed in, it throws) accepts less than the
 * library writes, e.g. a fifth weekday or year day 370.
 */
function ruleForWrite(
  rule: JSCalendarRecurrenceRule | null,
  validate: (rule: IntegrationRecurrenceRule) => void
): IntegrationRecurrenceRule | null {
  const r = toIntegrationRule(rule)
  if (!r) return null
  try {
    validate(r)
    return r
  } catch (e) {
    onWarning(`Rule not written: ${(e as Error).message}`)
    return null
  }
}
```

**`ensureValidYearlyRecurrence`.** Desktop, Kai, the backend and the
integration service append `BYMONTH=<start month>` to a yearly RRULE with
BYMONTHDAY and no BYMONTH before expanding it. That imitates RFC 8984's
implicit month, but also where RFC 8984 adds none (with BYYEARDAY or
BYWEEKNO). On library output it changes the dates: from a January 15, 2024
start, `FREQ=YEARLY;COUNT=3;BYMONTHDAY=15;BYYEARDAY=15,106` is Jan 15 and
Apr 15, 2024 and Jan 15, 2025; with `BYMONTH=1` appended it loses April 15
and adds Jan 15, 2026. Expand the lines of
`jsCalendarToRRule(rule, { start, keepJsCalendarMeaning: true })` without the
helper, as the library already adds the start month exactly where RFC 8984
does. Keep it, if at all, only for stored RRULE strings that did not come
from the library. When checking the migration, compare the dates after the
project's last expansion step, not after the library call.

**Recurrence override components.** `recurrenceToICal(...).overrides` lists
the recurrence ids whose patch changes an occurrence (a new time, title,
duration…). The library does not write them: the project writes a VEVENT
with RECURRENCE-ID (CalDAV) or updates the instance (Google). Pass
`isOccurrence` (whether the rule generates a date) so that a changed duration
on an added date becomes an RDATE PERIOD; without it, the duration goes to
`overrides`. Example: weekly Monday 09:00, Jan 8 made two hours long,
`{"2024-01-08T09:00:00": {duration: "PT2H"}}`:

| `isOccurrence` | properties | overrides |
|---|---|---|
| true for Jan 8 | none | `2024-01-08T09:00:00` |
| not given | `RDATE:20240108T090000` | `2024-01-08T09:00:00` |
| false for Jan 8 (an added date) | `RDATE;VALUE=PERIOD:20240108T090000/PT2H` | none |

**Provider writes.** The conversion has no idea of what is already stored:

- Google partial updates take the all-day flag and time zone from the stored
  event when the update does not send them. Pass `form` and `timeZone` from
  the event as it will be after the update, not from the request alone.
- A CalDAV edit that changes only the rule must keep the existing EXDATE and
  RDATE lines. Convert the whole recurrence (rule and stored overrides) with
  `recurrenceToICal`, or replace only the RRULE line; writing the rule alone
  brings deleted occurrences back.
- Microsoft Graph needs its own pattern mapper.

**Time zones.** The caller passes the event's `timeZone` and a `zones`
object built on its time zone library, which also maps other zone names
(Windows names such as `Eastern Standard Time`). UTC has many names (`UTC`,
`Etc/UTC`, `GMT`, …), and the projects' zone libraries return different ones,
so compare against all of them (`isUtc` below) when choosing the `form`, or
it gives `zoned` and `EXDATE;TZID=UTC:…` instead of `EXDATE:…Z`. See the
adapter below.

**Mobile's time zone adapter.** `TZDateTime(location, …)` of Dart's
`timezone` package (checked with 0.11.2) gives the second of two equal
local times: 02:30 on October 26, 2025 in Zurich is `01:30Z`. Used directly
as `toInstant`, it makes the library leave out the first 02:30 and accept
the second. The Dart package's README has an adapter that gives the first,
and the values to test it with. The Dart package's `recurrenceFromICal`
also returns `excludedRecurrenceRules`, so the check above applies there
too.

**Mobile's product rules.** The Dart `jsCalendarToRRule` can replace Morgen
Assist's own serializer, and these checks stay where they are, run on the
converted rule: no rules more frequent than daily, no BYHOUR, BYMINUTE or
BYSECOND, no COUNT on tasks, the Outlook limits, and an end date shown as a
date.

**Rules with an unmatched start.** When an event's start is not an occurrence
of its rule (common in imported events, never in rules Morgen's UI creates),
clients disagree on whether the start is shown: RFC 5545 calls the set
undefined. With `start` and `keepJsCalendarMeaning`, the library warns and
writes the rule as it is. If a project wants every client to show the start,
it moves the start onto the rule, or adds the start as a separate RDATE in
its own write path. It then also has to recognise that RDATE when it reads
the event back, or the start counts twice against COUNT.

**Non-Gregorian calendars.** RSCALE rules (RFC 7529) are converted
literally, but the library computes no dates in other calendars. With
`keepRRuleMeaning` or `keepJsCalendarMeaning`, a value that needs the
calendar (a month list, or the start's month and day) is left out with a
warning. A project that supports these calendars computes those values with
its own calendar library.

### Replacing the `ical.ts` converters

The backend, the sync service and desktop each have a copy of
`ICalendarService/ical.ts` with ical.js-based converters. Their replacements,
with `zones` built from moment-timezone and morgen-tz-service (which also
maps Windows zone names):

```ts
const fmt = (d: Date) => d.toISOString().slice(0, 19)
const floating = (s: string) => new Date(`${s}Z`)
const iana = (tz: string) => new TimezoneService.Timezone(tz === 'Etc/UTC' ? 'UTC' : tz).ianaName
const UTC_ZONES = ['UTC', 'Etc/UTC', 'Etc/UCT', 'UCT', 'Etc/Universal', 'Universal', 'Etc/Zulu', 'Zulu',
  'GMT', 'Etc/GMT', 'Etc/GMT0', 'GMT0', 'Etc/GMT+0', 'Etc/GMT-0', 'Etc/Greenwich', 'Greenwich']
const isUtc = (tz: string) => UTC_ZONES.includes(iana(tz))
const zones: TimeZones = {
  toInstant: (wall, tz) => floating(moment.tz(fmt(wall), iana(tz)).utc().format('YYYY-MM-DDTHH:mm:ss')),
  fromInstant: (instant, tz) => floating(moment.utc(fmt(instant)).tz(iana(tz)).format('YYYY-MM-DDTHH:mm:ss')),
}
const form = (allDay: boolean, tz?: string | null): ICalDateForm =>
  allDay ? 'date' : !tz ? 'local' : isUtc(tz) ? 'utc' : 'zoned'
```

Desktop and Kai write an event's recurrence when it has rules, overrides or
both, so the writer takes either as absent. It takes each project's stored
rules: with `interval` (desktop, Kai) or without (the backend, the
integration service):

```ts
/** The iCalendar lines of an event's recurrence: rules, overrides or both may be absent. */
function recurrenceLines(
  rules: StoredRule[] | null | undefined,
  overrides: Record<string, unknown> | null | undefined,
  allDay: boolean,
  tz: string | null | undefined,
  isOccurrence?: (recurrenceId: Date) => boolean
) {
  return recurrenceToICal(
    { recurrenceRules: (rules ?? []).map((r) => fromMorgenRule(r, onWarning)), recurrenceOverrides: overrides },
    { form: form(allDay, tz), timeZone: tz, zones, isOccurrence, onWarning }
  )
}
```

| old | new |
|---|---|
| `iCalendarRecurrencesToJSCalendar(lines, tz)` | `recurrenceFromICal(lines, { timeZone: tz, zones, onWarning })`, then `toMorgenRule` on each rule |
| `jsCalendarToICalendarRecurrences(rules, overrides, allDay, tz)` | `recurrenceLines(rules, overrides, allDay, tz, isOccurrence)`; `.properties` are the lines, `.overrides` the instances to write separately |
| `iCalRecurrenceRuleToJSCalendarRecurrenceRule(rrule, tz)` | `toMorgenRule(rruleToJsCalendar(rrule, { timeZone: tz, zones, onWarning }))` |
| `jsCalendarRecurrenceRuleToICalRecurrenceRule(rule, allDay, tz)` | `'RRULE:' + jsCalendarToRRule(fromMorgenRule(rule, onWarning), { untilForm: form(allDay, tz), timeZone: tz, zones })` |

Differences from the `ical.ts` converters. A comparison on the corpus and on
real-world quirks found these bugs there, fixed here:

- SKIP and RSCALE were dropped when reading, so SKIP rules changed their
  occurrences (642 corpus rules).
- A single BYHOUR, BYMINUTE or BYSECOND of 0 was dropped (`FREQ=DAILY;BYHOUR=0`
  moved to the start's hour; 55 corpus rules).
- `RDATE;VALUE=PERIOD` gave the key `"Invalid date"`.
- Without an event time zone, UTC values and floating times on DST changes
  used the machine's zone (`moment.tz.guess()`).
- COUNT=0 was dropped, which made an empty rule endless.
- HOURLY, MINUTELY and SECONDLY rules gave null, and lower-case names and
  folded or lower-case `exdate` lines were rejected or lost.

Also different, by design:

- `@type` is set on RecurrenceRule and NDay (Morgen's schema requires it).
- `interval` is left out when INTERVAL is not written (`toMorgenRule` sets 1).
- WKST=MO is kept as `firstDayOfWeek: "mo"`.
- SKIP is written with RSCALE.
- `Etc/UTC` is written with `Z`, like `UTC`.
- COUNT and UNTIL together keep COUNT only.
- Sub-daily rules are returned (`toMorgenRule` drops them).
- An RDATE PERIOD from UTC or another zone has its duration in hours
  (`PT24H`), which keeps the end in the event's zone.
- A value at the second of two equal local times (when clocks go back) is
  left out with a warning, as no recurrence id names it.
- A UTC UNTIL in the second pass of such an hour becomes the hour's last
  second, and an EXDATE at a skipped local time is excluded under both of
  its names.

## Performance

Median of several rounds on an Apple Silicon Mac: Node 22 for TS, Dart 3.13
AOT (as in the app) for Dart. Full table and analysis:
[docs/PERFORMANCE.md](docs/PERFORMANCE.md).

| workload | rrule.js 2.8.0 | @morgen-so/rrule | morgen_rrule (Dart) |
|---|---:|---:|---:|
| weekly MO,WE,FR, 6 years: 1,000 expansions | 1,045 ms | 155 ms (6.7×) | 165 ms |
| daily, 6 years: 1,000 expansions | 3,963 ms | 314 ms (13×) | 365 ms |
| monthly 2nd Tuesday, 6 years: 1,000 expansions | 235 ms | 25 ms (9.4×) | 58 ms |
| 3,722 random corpus rules, 1-year window | 12,931 ms | 79 ms (165×) | 71 ms |
| `DAILY;BYDAY=SA,MO;BYSETPOS=2`, 2 years | ~4 s | < 1 ms | < 1 ms |
| `HOURLY;INTERVAL=6;BYHOUR=3` from 00:00 | never returns | < 1 ms | < 1 ms |

### Why it is faster

The algorithm is still rrule.js's (itself python-dateutil's): iterate period
by period (a year, month, week, day…), work out which days of the period pass
the BY* filters, combine them with the times of day, and emit the results in
order. The output is the same. What changed is how much work each step does.
I profiled with `node --cpu-prof` on real call shapes, removed the largest
cost, and repeated. After every change, both packages had to pass the full
corpus and a 100,000-rule TS-vs-Dart fuzz run unchanged.

1. **Stop when the answer is known.**
   - *Past the requested window.* rrule.js's `between(a, b)` only stopped
     after it *accepted* an occurrence later than `b`. For a rule whose next
     occurrence is years away, or that never occurs again, it kept iterating
     up to year 9999. Now each period first checks its earliest possible
     instant against the upper bound (and UNTIL), and the loop ends as soon as
     no later period can contribute. This alone accounts for most of the
     ~150× on the random corpus, which contains many such rules.
   - *Impossible BYSETPOS.* If every position is larger than the most
     candidates a period can hold (`DAILY;BYDAY=SA,MO;BYSETPOS=2`: at most one
     per day), the rule is empty, which is known before iterating.
   - *Unreachable sub-daily rules* (`HOURLY;INTERVAL=6;BYHOUR=3` from 00:00).
     The counter's state space is finite, so the search stops after one full
     cycle. rrule.js looped forever here.
   - *Runaway safety net.* After 200,000 consecutive periods without a single
     candidate, iteration stops. Periods that produce candidates reset the
     count, so productive rules are never cut short.

2. **Don't rebuild what didn't change.**
   - *Year masks.* rrule.js recomputes per-year tables (month, weekday and
     month-day of each day) when the year changes. But it tracked "the last
     year" through the nth-weekday month info, which only exists for rules
     like `BYDAY=2TU`. So for every other rule it re-sliced several
     366-entry arrays on *every* period: once per day for DAILY. They are now
     cached by year.
   - *nth-weekday mask.* For "2nd Tuesday"-style rules, rrule.js allocated a
     fresh year-long array every month. One buffer is now reused, and only
     the few entries set the previous month are cleared. This made that case
     about 6× faster, mostly by removing garbage-collection time.

3. **Allocate less on the hot path.**
   - *Day set.* rrule.js built a year-long array (366 entries, mostly
     `null`) for every period, even for DAILY, where a period is one day. Now
     a single typed buffer holds just the day indexes that passed the
     filters, and it is reused for every period.
   - *Dates.* rrule.js created several `Date` objects per *candidate*:
     `fromOrdinal` for the day, `Date.UTC` in `combine` for day plus time, and
     a `DateWithZone` wrapper per result. Candidates are now plain epoch
     milliseconds: `yearStart + day × 86,400,000 + timeOfDay`. Comparisons
     with DTSTART, UNTIL and the window are integer comparisons, and a single
     `Date` (`DateTime` in Dart) is created only for each occurrence actually
     returned.

4. **Make the inner checks cheap.**
   - *Filters.* Each candidate day is checked against BYMONTH, BYDAY,
     BYMONTHDAY, BYYEARDAY and so on. rrule.js destructured the options and
     ran `Array.indexOf` per day and per filter. Each filter is now a small
     precomputed lookup table (`Uint8Array` / `Uint8List`), so a check is one
     indexed read.
   - *Bounds in `IterResult.accept`.* rrule.js compared `Date` objects with
     `<` and `>`, which converts both through `valueOf()` on every call. In
     the profile of a weekly expansion this was about 60% of the remaining
     time. The bounds are now precomputed numbers compared with `getTime()`:
     2× on its own.
   - *Sub-daily rules.* When stepping by seconds or minutes, an hour (or
     minute) that BYHOUR (or BYMINUTE) excludes is skipped in one jump to its
     last step. The skipped steps all share the excluded hour or minute, so
     the output is identical.

The Dart package uses the same structure (lookup tables, reused buffers,
epoch-ms candidates). That made it about 1.3–2.7× faster than the Dart port
it started from, which already cached year masks but built two `DateTime`s per
candidate.

## Migrating from rrule.js

`@morgen-so/rrule` keeps rrule.js's API, so an npm alias is enough:
`"rrule": "npm:@morgen-so/rrule@<version>"`. Rules with values outside
RFC 5545's ranges now throw from `rrulestr`/`new RRule` instead of hanging or
producing odd dates, so catch errors per rule when expanding untrusted input.
See [docs/IMPACT.md](docs/IMPACT.md) for every behaviour change.

## Licence

BSD 3-Clause, inherited from rrule.js (Copyright 2010 Jakub Roztocil and Lars
Schöning) and python-dateutil. See `packages/*/LICENCE`.
