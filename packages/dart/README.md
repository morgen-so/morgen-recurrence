# morgen_rrule

RFC 5545 recurrence rule expansion for Dart and Flutter. It is a port of the
rrule.js 2.8.0 expansion core with the same fixes as the TypeScript package
`@morgen-so/rrule`, and both pass the shared conformance corpus in
[`../../fixtures`](../../fixtures).

```dart
import 'package:morgen_rrule/morgen_rrule.dart';

final rule = RRule(RRuleOptions.parse('FREQ=MONTHLY;BYDAY=2WE,SA;COUNT=6',
    dtstart: DateTime.utc(2024, 1, 1, 9)));
rule.all();                                   // List<DateTime>
rule.between(from, to);                       // lazy Iterable, inclusive by default
rule.after(dt); rule.before(dt);
RRule.fromString('DTSTART:20240101T090000\nRRULE:FREQ=DAILY;COUNT=3');
RRuleOptions.parseString('RRULE:FREQ=WEEKLY', dtstart: start); // rrule.js parseString
RRuleOptions.fromJsCalendar(jsCalendarRule, dtstart);   // JSCalendar (RFC 8984)
rruleToJsCalendar('FREQ=WEEKLY;BYDAY=MO');               // RRULE -> RecurrenceRule
jsCalendarToRRule({'frequency': 'weekly'});              // RecurrenceRule -> RRULE
recurrenceOverridesFromICal(['EXDATE:20240102T090000']);  // EXDATE/RDATE <-> overrides
recurrenceFromICal(googleEvent.recurrence, timeZone: tz, zones: zones); // a whole recurrence
```

The JSCalendar conversion follows draft-ietf-calext-jscalendar-icalendar. It is
lenient by default: problems go to `onWarning`, or throw a `FormatException`
with `strict: true`. See
[JSCalendar conversion](../../README.md#jscalendar-conversion). It follows the RFCs, not Morgen's
schemas: what a project adapts (the frequency limit, a default `interval`,
`null` for no recurrence, override components, provider writes) is in
[What the caller adapts](../../README.md#what-the-caller-adapts).

`zones` comes from the app's time zone library. Its `toInstant` must give
the first of two equal local times (RFC 5545 section 3.3.5).
`TZDateTime(location, …)` of the `timezone` package (checked with 0.11.2)
gives the second, so an adapter on that package looks for the first:

```dart
DateTime fromInstant(DateTime instant, String zone) {
  final t = tz.TZDateTime.from(instant, tz.getLocation(zone));
  return DateTime.utc(t.year, t.month, t.day, t.hour, t.minute, t.second);
}

DateTime toInstant(DateTime wall, String zone) {
  // The first instant with this wall clock, among the zone's offsets.
  final instants = [
    for (final z in tz.getLocation(zone).zones) wall.subtract(z.offset)
  ].where((i) => fromInstant(i, zone) == wall).toList()
    ..sort();
  if (instants.isNotEmpty) return instants.first;
  // A wall clock that a time change skips: TZDateTime reads it with the offset before.
  final t = tz.TZDateTime(tz.getLocation(zone), wall.year, wall.month, wall.day, wall.hour,
      wall.minute, wall.second);
  return DateTime.fromMillisecondsSinceEpoch(t.millisecondsSinceEpoch, isUtc: true);
}

const zones = TimeZones(toInstant: toInstant, fromInstant: fromInstant);
```

This package does not depend on `timezone`, so the adapter is not part of
its tests: test it in the app. In Europe/Zurich, `toInstant` of
`2025-10-26T02:30:00` is `00:30Z` (not `01:30Z`), and of the skipped
`2025-03-30T02:30:00` it is `01:30Z`. In Pacific/Kwajalein, where a
change in 1969 set the clocks back 23 hours, the first `1969-09-30T15:00:00`
is `04:00Z`.

In lenient mode a warning means a value was left out or kept without
conversion, so do not save or write back a recurrence that was read with
warnings, or one with `excludedRecurrenceRules` or a rule your schema does
not store; see
[Warnings and saving](../../README.md#what-the-caller-adapts).

Times are **floating**: `DateTime`s with `isUtc: true` whose fields hold the
wall clock. Non-UTC inputs are read by their fields. There is no time zone
support by design: convert the results with your own time zone data.

`RRuleOptions.parseString` and `RRule.fromString` read a rule line, a DTSTART
line (parameters in any order, quoted or not; `VALUE` is `DATE` or
`DATE-TIME`) or both, like rrule.js
`parseString`. Every line is checked; only the first two are used. DTSTART is
floating and TZID is ignored. The start is the DTSTART inside the rule line,
else `dtstart:`, else the DTSTART line (rrule.js `rrulestr`). Unlike rrule.js:
folded lines are unfolded and CRLF works; a DTSTART line must be a whole
DTSTART (`DTSTART:20240101 090000` throws instead of meaning midnight);
parameter names may contain digits; an impossible DTSTART date (`20240230`)
throws, and second 60 is read as 59; a string without any DTSTART throws
instead of starting "now". Malformed values throw `FormatException`.

Supported beyond rrule.js:
- SKIP (RFC 7529 `RSCALE=GREGORIAN;SKIP=…` in `RRuleOptions.parse`; JSCalendar
  `skip`; `RRuleOptions(skip: RRuleSkip.backward)`).
- `fromJsCalendar` adds RFC 8984's implicit properties (section 4.3.3.1, step
  3). For example, a yearly rule with `byMonthDay: [15]` means January 15 when
  the rule starts in January. As an RRULE, `FREQ=YEARLY;BYMONTHDAY=15` means
  every 15th.
- Invalid values (outside RFC 5545's ranges) throw `ArgumentError` /
  `FormatException`.

Not included: TZID, RRuleSet (expanding RDATE/EXDATE), BYEASTER, parsing text (rrule.js `fromText`). The RFC 8984
rule that the start is always the first occurrence (and counts towards
`count`) is left to the caller.

## Describing rules in words

`describeRRule(options, locale:, hour12:, timeZone:, timeZones:)` describes a
rule in English, German, Spanish, French, Italian or Brazilian Portuguese.
`describeRRules(rules, …)` joins several rules of one event (a JSCalendar
`recurrenceRules` list) with semicolons:

```dart
import 'package:morgen_rrule/morgen_rrule.dart';

final rule = RRuleOptions.parseString(
    'DTSTART:20250106T093000\nRRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1');
describeRRule(rule, locale: 'de'); // "Monatlich am letzten Werktag"
describeRRule(rule, locale: 'it'); // "Ogni mese l'ultimo giorno feriale"

final js = RRuleOptions.fromJsCalendar(
    {'frequency': 'weekly', 'interval': 2, 'byDay': [{'day': 'tu'}, {'day': 'th'}], 'count': 6},
    DateTime.utc(2025, 1, 7, 9))!;
describeRRule(js, locale: 'en'); // "Every 2 weeks on Tuesday and Thursday, 6 times"

final utc = RRuleOptions.parseString(
    'DTSTART:20250103T083000\nRRULE:FREQ=DAILY;BYHOUR=8;UNTIL=20270130T233000Z');
describeRRule(utc, locale: 'en-GB', hour12: true, timeZone: 'Asia/Tokyo', timeZones: zones);
// "Every day at 8:30 am, until 31 January 2027"
```

- **`locale`**: any locale (`'pt-BR'`, `'de_CH'`); other languages get
  English. In English the region decides, as Intl does: "January 31, 2027"
  and "9:30 AM" for `en`/`en-US`, "9:30 a.m." for `en-CA`, "31 January 2027"
  and "9:30 am" for `en-GB`, `en-AU`, `en-IN` and the rest.
- **`hour12`**: 12-hour times ("9:30 AM", Spanish "9:30 a. m."). The default
  is 24-hour ("9:30", French "9 h 30"). Pass the user's app setting.
- **`timeZone`** and **`timeZones`**: the event's time zone, and the
  `TimeZones` conversions used by the JSCalendar functions. UNTIL is then read
  as a UTC instant, as RFC 5545 requires for an event with a time zone, and its
  date is shown in that zone. Without them, a UTC UNTIL shows its UTC date,
  which can be a day early (Tokyo) or late (Los Angeles). Leave both out for
  all-day and floating events, and for rules from `fromJsCalendar`, whose
  `until` is already local.

Every rule part is described: frequency and interval, weekdays ("every
weekday" for Monday to Friday), nth weekdays, month days, months, year days,
week numbers, BYSETPOS, times of day, COUNT and UNTIL. A rule is first
rewritten into the simplest frequency with the same occurrences
(`DAILY;BYDAY=MO` reads "Every week on Monday"). Only what the rule states is
described: a weekly rule without BYDAY is "Every week", whatever its DTSTART.
WKST and SKIP are not described.

BYSETPOS reads "on the second Monday" when it picks among the days of BYDAY.
When it picks among several times a day, among month days, or among the one
day per period that DTSTART gives, the rule is described without it and
then ", only the second occurrence of each month". More than 10 times of day
are described by their hours, minutes and seconds, with ranges: "Every day
during hours 9–17 at minutes 0 and 30".
Weekday and month names are built in, so the package needs no `intl` data.

The TypeScript package gives the same text for the same rule: both run the
table in [`fixtures/describe/describe.json`](../../fixtures/describe/describe.json).

## Development

```bash
dart pub get
dart test                                      # focused tests + conformance corpus
FIXTURES=/tmp/fuzz.json dart test test/conformance_test.dart   # other fixture files
dart compile exe bench/bench.dart -o /tmp/bench && /tmp/bench
```

BSD 3-Clause; see [LICENCE](LICENCE).
