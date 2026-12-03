// Localized descriptions of recurrence rules ("Every 2 weeks on Monday and
// Thursday", "Monatlich am letzten Werktag", "Tous les ans le 15 mars").
//
// A port of packages/ts/src/describe.ts with the same output, line for line:
// both run the shared table fixtures/describe/describe.json. Change both
// together.
//
// Weekday and month names are built in rather than read from package:intl, so
// that the output never depends on locale data and stays identical to
// TypeScript, whose tests check the names against Intl.DateTimeFormat.
import 'jscalendar.dart' show TimeZones;
import 'options.dart';

/// The languages [describeRRule] writes. Any other locale gets English.
const describeLanguages = ['en', 'de', 'es', 'fr', 'it', 'pt'];

/// Describes a recurrence rule: "Every 2 weeks on Monday and Thursday, 6
/// times". Every part of the rule is described: frequency and interval,
/// weekdays, nth weekdays, month days, months, year days, week numbers,
/// BYSETPOS, times of day, COUNT and UNTIL. The text starts with a capital
/// letter and has no final period.
///
/// [locale] is any locale: "en", "de", "pt-BR", "fr_CH"… Other languages get
/// English. Portuguese is Brazilian. In English, the region picks the date
/// order and how AM/PM are written, as Intl does: "January 31, 2027" and
/// "9:30 AM" for the US and the Philippines (and plain "en"), "January 31,
/// 2027" and "9:30 a.m." for Canada, "31 January 2027" and "9:30 am"
/// elsewhere (en-GB, en-AU, en-IN…).
///
/// [hour12] writes 12-hour times ("9:30 AM") instead of 24-hour ones ("9:30").
///
/// [timeZone] is the event's time zone (IANA name). UNTIL is then read as a
/// UTC instant, as RFC 5545 requires for an event with a time zone, and shown
/// with its date in this zone: UNTIL=20270130T230000Z is January 31 in
/// Asia/Tokyo. It needs [timeZones] unless the zone is UTC. Leave it out for
/// all-day and floating events, and for rules from JSCalendar, whose UNTIL is
/// already a date of their own.
///
/// Only what the rule states is described: a weekly rule without BYDAY is
/// "Every week", not "Every week on <DTSTART's weekday>". DTSTART is only
/// read for the parts of a time of day the rule leaves out (the minute of a
/// BYHOUR time). Not described: WKST and SKIP.
///
/// BYSETPOS reads "on the second Monday" when it picks among BYDAY days; otherwise the
/// rule is described without it, followed by ", only the second occurrence
/// of each month". More than 10 times of day are described by their hours,
/// minutes and seconds ("during hours 9–17 at minutes 0 and 30").
String describeRRule(RRuleOptions rule,
        {String locale = 'en', bool hour12 = false, String? timeZone, TimeZones? timeZones}) =>
    describeRRules([rule],
        locale: locale, hour12: hour12, timeZone: timeZone, timeZones: timeZones);

/// Describes several rules of one event (e.g. the `recurrenceRules` of a
/// JSCalendar object), separated by semicolons: "Every week on Monday; every
/// month on the 1st". The options are those of [describeRRule].
String describeRRules(List<RRuleOptions> rules,
    {String locale = 'en', bool hour12 = false, String? timeZone, TimeZones? timeZones}) {
  final lang = _languageOf(locale);
  return _capitalize(
      rules.map((r) => _describe(_Model.of(r, timeZone, timeZones), lang, hour12)).join('; '));
}

/// The language [describeRRule] uses for [locale].
String describeLanguage(String locale) {
  final base = locale.toLowerCase().split(RegExp('[-_]')).first;
  return describeLanguages.contains(base) ? base : 'en';
}

// =============================================================================
// Rule model
// =============================================================================

// Indexes of RRuleFrequency, the same numbers as rrule.js Frequency.
const _yearly = 0, _monthly = 1, _weekly = 2, _daily = 3, _hourly = 4, _minutely = 5, _secondly = 6;

/// Plain weekdays are 0 (Monday) … 6 (Sunday); nth weekdays are (n, weekday).
class _Model {
  int freq;
  int interval;
  final int? count;
  final (int, int, int)? until;
  List<int> setpos, months, monthdays, yeardays, weeknos, days;
  List<(int, int)> nth;
  List<int> hours, minutes, seconds;
  final int startHour, startMinute, startSecond;

  _Model({
    required this.freq,
    required this.interval,
    required this.count,
    required this.until,
    required this.setpos,
    required this.months,
    required this.monthdays,
    required this.yeardays,
    required this.weeknos,
    required this.days,
    required this.nth,
    required this.hours,
    required this.minutes,
    required this.seconds,
    required this.startHour,
    required this.startMinute,
    required this.startSecond,
  });

  factory _Model.of(RRuleOptions o, String? timeZone, TimeZones? zones) {
    final freq = o.freq.index;
    final days = <int>[];
    final nth = <(int, int)>[];
    for (final w in o.byweekday ?? const <RRuleWeekday>[]) {
      // Like rrule.js, an nth weekday only counts in MONTHLY and YEARLY rules.
      if (w.n != null && w.n != 0 && freq <= _monthly) {
        nth.add((w.n!, w.weekday));
      } else {
        days.add(w.weekday);
      }
    }
    var until = o.until;
    if (until != null && timeZone != null && !_isUtcName(timeZone) && zones != null) {
      until = zones.fromInstant(
          DateTime.utc(until.year, until.month, until.day, until.hour, until.minute, until.second,
              until.millisecond),
          timeZone);
    }
    return _Model(
      freq: freq,
      interval: o.interval,
      count: o.count,
      until: until == null ? null : (until.year, until.month, until.day),
      setpos: [...?o.bysetpos],
      months: [...?o.bymonth],
      monthdays: [...?o.bymonthday],
      yeardays: [...?o.byyearday],
      weeknos: [...?o.byweekno],
      days: days,
      nth: nth,
      hours: [...?o.byhour],
      minutes: [...?o.byminute],
      seconds: [...?o.bysecond],
      startHour: o.dtstart.hour,
      startMinute: o.dtstart.minute,
      startSecond: o.dtstart.second,
    )._normalize();
  }

  bool _onlyDays() =>
      days.isNotEmpty && nth.isEmpty && monthdays.isEmpty && yeardays.isEmpty && weeknos.isEmpty;

  /// Sorts the parts and rewrites the rule into the simplest frequency with
  /// the same occurrences, so that DAILY;BYDAY=MO reads "every week on Monday"
  /// and MONTHLY;BYMONTH=3;BYMONTHDAY=15 "every year on March 15".
  _Model _normalize() {
    if (interval < 1) interval = 1;
    setpos = _ordered(setpos);
    months = _ordered(months);
    monthdays = _ordered(monthdays);
    yeardays = _ordered(yeardays);
    weeknos = _ordered(weeknos);
    days = _ordered0(days);
    final unique = <(int, int)>[];
    for (final e in nth) {
      if (!unique.contains(e)) unique.add(e);
    }
    unique.sort((a, b) {
      if ((a.$1 > 0) != (b.$1 > 0)) return a.$1 > 0 ? -1 : 1;
      final c = a.$1.compareTo(b.$1);
      return c != 0 ? c : a.$2.compareTo(b.$2);
    });
    nth = unique;
    hours = _ordered0(hours);
    minutes = _ordered0(minutes);
    seconds = _ordered0(seconds);
    if (setpos.isNotEmpty) return this;

    // All seven weekdays select nothing out: "every day".
    if (days.length == 7 && nth.isEmpty) {
      final otherDays = monthdays.isNotEmpty || yeardays.isNotEmpty || weeknos.isNotEmpty;
      if (freq >= _daily || otherDays) {
        days = [];
      } else if (interval == 1) {
        days = [];
        freq = _daily;
      }
    }

    for (var changed = interval == 1; changed;) {
      final f = freq;
      switch (f) {
        case _secondly:
          if (seconds.isNotEmpty) freq = _minutely;
        case _minutely:
          if (minutes.isNotEmpty) freq = _hourly;
        case _hourly:
          if (hours.isNotEmpty) freq = _daily;
        case _daily:
        case _weekly:
          if (yeardays.isNotEmpty || weeknos.isNotEmpty) {
            freq = _yearly;
          } else if (monthdays.isNotEmpty) {
            freq = months.isNotEmpty ? _yearly : _monthly;
          } else if (f == _daily && days.isNotEmpty) {
            freq = _weekly;
          }
        case _monthly:
          if (months.isNotEmpty) {
            freq = _yearly;
          } else if (_onlyDays()) {
            freq = _weekly;
          }
        case _yearly:
          if (_onlyDays()) {
            freq = _weekly;
          } else if (monthdays.isNotEmpty &&
              months.isEmpty &&
              nth.isEmpty &&
              yeardays.isEmpty &&
              weeknos.isEmpty) {
            freq = _monthly;
          }
      }
      changed = freq != f;
    }
    return this;
  }
}

bool _isUtcName(String zone) => RegExp(r'^(etc/)?utc$', caseSensitive: false).hasMatch(zone);

/// Unique values, positive ones first, each group in ascending order.
List<int> _ordered(List<int> values) {
  final unique = values.toSet();
  final pos = unique.where((v) => v > 0).toList()..sort();
  final neg = unique.where((v) => v < 0).toList()..sort();
  return [...pos, ...neg];
}

/// Unique values from 0 up, in ascending order.
List<int> _ordered0(List<int> values) => (values.toSet().where((v) => v >= 0).toList()..sort());

bool _sameList(List<int> a, List<int> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

const _monFri = [0, 1, 2, 3, 4];
bool _isMonFri(List<int> days) => _sameList(days, _monFri);

// =============================================================================
// Composition
// =============================================================================

/// What an ordinal counts: a day, a weekday (Mon–Fri), one weekday, any of
/// several weekdays, a week.
enum _K { day, weekday, wd, days, week, occurrence }

class _Noun {
  final _K k;
  final int wd;
  final List<int> wds;
  const _Noun(this.k, {this.wd = 0, this.wds = const []});

  bool same(_Noun o) =>
      k == o.k && (k != _K.wd || wd == o.wd) && (k != _K.days || _sameList(wds, o.wds));
}

class _Item {
  final int n;
  final _Noun noun;
  const _Item(this.n, this.noun);
}

bool _allSameNoun(List<_Item> items) => items.every((i) => i.noun.same(items.first.noun));

/// "a, b and c"
String _join(List<String> items, String conj) {
  if (items.length <= 1) return items.join();
  return '${items.sublist(0, items.length - 1).join(', ')} $conj ${items.last}';
}

String _capitalize(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
String _pad(int n) => n.toString().padLeft(2, '0');

typedef _Time = (int, int, int?);

String _describe(_Model m, _Lang l, bool hour12) {
  final f = m.freq;
  final monFri = _isMonFri(m.days);
  // BYSETPOS picks among all occurrences of a period. It picks days ("the
  // second Monday") only when each day has one time, and the period's days
  // are all of its days that match BYDAY (and BYMONTH). Without BYDAY the day
  // comes from DTSTART (the 15th of each month), and there is one per period.
  final daySetpos = m.setpos.isNotEmpty &&
      m.days.isNotEmpty &&
      f <= _weekly &&
      m.nth.isEmpty &&
      m.monthdays.isEmpty &&
      m.yeardays.isEmpty &&
      m.weeknos.isEmpty &&
      m.hours.length <= 1 &&
      m.minutes.length <= 1 &&
      m.seconds.length <= 1 &&
      !(f == _yearly && m.months.length > 1);
  // Weekdays restricting month days or year days: ", if it's a Friday".
  final filterDays = m.monthdays.isNotEmpty || m.yeardays.isNotEmpty;
  String andJoin(String a, String b) =>
      a.isNotEmpty && b.isNotEmpty ? '$a ${l.and} $b' : (a.isNotEmpty ? a : b);
  String head;
  final parts = <String>[];
  var daysUsed = false;
  var monthsUsed = false;
  // ", if it's a Friday" comes after the other parts that pick days.
  var filter = '';

  if (f == _weekly && !daySetpos) {
    daysUsed = true;
    if (m.days.isEmpty) {
      head = l.frame(f, m.interval);
    } else if (monFri) {
      head = m.interval == 1 ? l.everyWeekday : '${l.frame(f, m.interval)} ${l.onWeekdays}';
    } else {
      head = l.weeklyOn(m.days, m.interval);
    }
  } else {
    head = l.frame(f, m.interval);
  }

  void scope() {
    if (f != _yearly) return;
    if (m.months.isNotEmpty) {
      parts.add(l.ofMonths(m.months));
      monthsUsed = true;
    } else {
      parts.add(l.ofYear);
    }
  }

  if (daySetpos) {
    final noun = m.days.length == 7
        ? const _Noun(_K.day)
        : monFri
            ? const _Noun(_K.weekday)
            : m.days.length == 1
                ? _Noun(_K.wd, wd: m.days.first)
                : _Noun(_K.days, wds: m.days);
    parts.add(l.ordinals([for (final n in m.setpos) _Item(n, noun)]));
    daysUsed = true;
    scope();
  } else if (m.monthdays.isNotEmpty) {
    final pos = m.monthdays.where((d) => d > 0).toList();
    final neg = m.monthdays.where((d) => d < 0).toList();
    if (f == _yearly && m.months.length == 1 && neg.isEmpty) {
      parts.add(l.date(m.months.first, pos));
      monthsUsed = true;
    } else {
      parts.add(andJoin(pos.isNotEmpty ? l.monthdays(pos) : '',
          neg.isNotEmpty ? l.ordinals([for (final n in neg) _Item(n, const _Noun(_K.day))]) : ''));
      if (f == _yearly && m.months.isNotEmpty) {
        parts.add(l.ofMonths(m.months));
        monthsUsed = true;
      }
    }
  } else if (m.nth.isNotEmpty && !filterDays) {
    final nth = l.ordinals([for (final (n, wd) in m.nth) _Item(n, _Noun(_K.wd, wd: wd))]);
    parts.add(m.days.isNotEmpty && !daysUsed ? andJoin(l.onDays(m.days), nth) : nth);
    daysUsed = true;
    scope();
  }
  if (m.days.isNotEmpty && !daysUsed && !filterDays) {
    parts.add(monFri ? l.onWeekdays : l.onDays(m.days));
  }
  if (filterDays && ((m.days.isNotEmpty && !daysUsed) || m.nth.isNotEmpty)) {
    final nth = m.nth.isEmpty
        ? ''
        : l.nominal([for (final (n, wd) in m.nth) _Item(n, _Noun(_K.wd, wd: wd))], l.or) +
            (f == _yearly && m.months.isEmpty ? ' ${l.ofYear}' : '');
    filter = l.ifDays(daysUsed ? const [] : m.days, nth);
  }

  if (m.yeardays.isNotEmpty) {
    parts.add(l.ordinals([for (final n in m.yeardays) _Item(n, const _Noun(_K.day))]));
    parts.add(l.ofYear);
  }
  if (m.weeknos.isNotEmpty) {
    final pos = m.weeknos.where((w) => w > 0).toList();
    final neg = m.weeknos.where((w) => w < 0).toList();
    parts.add(andJoin(
        pos.isNotEmpty ? l.weeks(pos) : '',
        neg.isNotEmpty
            ? '${l.ordinals([for (final n in neg) _Item(n, const _Noun(_K.week))])} ${l.ofYear}'
            : ''));
  }
  if (m.months.isNotEmpty && !monthsUsed) parts.add(l.inMonths(m.months));
  if (filter.isNotEmpty) parts.add(filter);

  final showSeconds = m.seconds.any((s) => s != 0);
  if (f <= _daily
      ? m.hours.isNotEmpty || m.minutes.isNotEmpty || m.seconds.isNotEmpty
      : f == _hourly && m.hours.isNotEmpty) {
    // Times of day: what the rule leaves out comes from DTSTART.
    final hours = m.hours.isNotEmpty ? m.hours : [m.startHour];
    final minutes = m.minutes.isNotEmpty ? m.minutes : [m.startMinute];
    final seconds =
        showSeconds ? m.seconds : [m.seconds.isNotEmpty ? m.seconds.first : m.startSecond];
    if (hours.length * minutes.length * seconds.length <= _maxClocks) {
      parts.add(_clocks(
          l,
          [
            for (final h in hours)
              for (final mi in minutes)
                for (final s in seconds) (h, mi, showSeconds ? s : null)
          ],
          hour12));
    } else {
      parts.add(l.hours(hours));
      parts.add(l.minutes(minutes));
      if (showSeconds) parts.add(l.seconds(seconds));
    }
  } else {
    if (m.hours.isNotEmpty) parts.add(l.hours(m.hours));
    if (m.minutes.isNotEmpty) parts.add(l.minutes(m.minutes));
    if (m.seconds.isNotEmpty) parts.add(l.seconds(m.seconds));
  }

  if (m.setpos.isNotEmpty && !daySetpos) {
    parts.add(', ${l.only} '
        '${l.nominal([for (final n in m.setpos) _Item(n, const _Noun(_K.occurrence))], l.and)} '
        '${l.each[f]}');
  }

  if (m.count != null) parts.add(l.count(m.count!));
  final until = m.until;
  if (until != null) parts.add(l.until(until.$1, until.$2, until.$3));

  final text = StringBuffer(head);
  for (final p in parts) {
    if (p.isEmpty) continue;
    text.write(p.startsWith(',') ? p : ' $p');
  }
  return text.toString();
}

/// More times of day than this are described by their hours, minutes and seconds.
const _maxClocks = 10;

/// Runs of three or more consecutive numbers become ranges: 0–59.
List<String> _ranges(List<int> ns) {
  final out = <String>[];
  for (var i = 0; i < ns.length;) {
    var j = i;
    while (j + 1 < ns.length && ns[j + 1] == ns[j] + 1) {
      j++;
    }
    if (j - i >= 2) {
      out.add('${ns[i]}–${ns[j]}');
    } else {
      for (var k = i; k <= j; k++) {
        out.add('${ns[k]}');
      }
    }
    i = j + 1;
  }
  return out;
}

/// "a Monday or the first Friday": the parts of an ", if it's …" filter.
String _either(String a, String b, String conj) =>
    a.isNotEmpty && b.isNotEmpty ? '$a $conj $b' : (a.isNotEmpty ? a : b);

/// "at 9:30 and 17:00": 12-hour clocks are "9:30 AM", with the language's AM and PM.
String _clocks(_Lang l, List<_Time> times, bool hour12) {
  int hour(int h) => hour12 ? (h % 12 == 0 ? 12 : h % 12) : h;
  final text = [
    for (final t in times)
      if (!hour12)
        l.clock(t)
      else
        '${hour(t.$1)}:${_pad(t.$2)}${t.$3 == null ? '' : ':${_pad(t.$3!)}'} '
            '${t.$1 < 12 ? l.ampm.$1 : l.ampm.$2}'
  ];
  return l.times(text, hour(times.first.$1) == 1);
}

// =============================================================================
// Languages
// =============================================================================

abstract class _Lang {
  String get and;
  String get or;

  /// "every 2 weeks"
  String frame(int freq, int n);

  /// "every weekday" (Monday to Friday), as a whole rule.
  String get everyWeekday;

  /// "every week on Monday and Thursday"
  String weeklyOn(List<int> days, int n) => '${frame(_weekly, n)} ${onDays(days)}';

  /// Monday to Friday after a frequency: "every 2 weeks on weekdays"
  String get onWeekdays;

  /// "on Monday and Thursday"
  String onDays(List<int> days);

  /// "on the first and last weekday", "on the first Monday and the last Friday"
  String ordinals(List<_Item> items);

  /// Positive month days: "on the 1st and 15th"
  String monthdays(List<int> days);

  /// Positive days of one month: "on March 1 and 15"
  String date(int month, List<int> days);

  /// After an ordinal: "of January and July"
  String ofMonths(List<int> months);

  /// "in January and July"
  String inMonths(List<int> months);
  String get ofYear;

  /// As a subject, joined by [conj]: "the first Monday or the last Friday",
  /// "the first and last occurrence"
  String nominal(List<_Item> items, String conj);

  /// Weekdays and nth weekdays ("the first Monday") filtering month days:
  /// ", if it's a Friday"
  String ifDays(List<int> days, String nth);

  /// BYSETPOS that doesn't pick days: ", only the first occurrence of each month"
  String get only;

  /// "of each month", by frequency
  List<String> get each;

  /// Positive week numbers: "in week 20"
  String weeks(List<int> weeks);

  /// "9:30" on the 24-hour clock
  String clock(_Time time) => _hm(time);

  /// The 12-hour clock's AM and PM
  (String, String) get ampm => ('AM', 'PM');

  /// "at 9:30 and 17:00"; [one]: the first hour is 1 o'clock ("a la 1:00").
  String times(List<String> clocks, bool one);

  /// Minutes of each hour: "at minute 30"
  String minutes(List<int> minutes);

  /// Seconds of each minute: "at second 30"
  String seconds(List<int> seconds);

  /// Hours of each day: "during hour 9"
  String hours(List<int> hours);
  String count(int n);
  String until(int year, int month, int day);
}

String _hm(_Time t) => '${t.$1}:${_pad(t.$2)}${t.$3 == null ? '' : ':${_pad(t.$3!)}'}';
String _numbers(List<int> ns, String conj) => _join([for (final n in ns) '$n'], conj);

/// "0 and 30", "0–59": a number list with ranges.
String _numberRanges(List<int> ns, String conj) => _join(_ranges(ns), conj);

// ----------------------------------------------------------------------------- en

const _enDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const _enMonths = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December'
];
const _enOrd = ['first', 'second', 'third', 'fourth', 'fifth'];
const _enUnits = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second'];

String _enNumber(int n) {
  final t = n % 100;
  if (t >= 11 && t <= 13) return '${n}th';
  return '$n${const ['th', 'st', 'nd', 'rd'].elementAtOrNull(n % 10) ?? 'th'}';
}

String _enOrdinal(int n) {
  if (n > 0) return n <= 5 ? _enOrd[n - 1] : _enNumber(n);
  if (n == -1) return 'last';
  if (n == -2) return 'second-to-last';
  return '${-n <= 5 ? _enOrd[-n - 1] : _enNumber(-n)}-to-last';
}

String _enNoun(_Noun noun) => switch (noun.k) {
      _K.day => 'day',
      _K.weekday => 'weekday',
      _K.wd => _enDays[noun.wd],
      _K.days => _join([for (final d in noun.wds) _enDays[d]], 'or'),
      _K.week => 'week',
      _K.occurrence => 'occurrence',
    };

String _enMonthList(List<int> months) => _join([for (final m in months) _enMonths[m - 1]], 'and');

class _En extends _Lang {
  @override
  final and = 'and';
  @override
  final or = 'or';
  @override
  String frame(int f, int n) => n == 1 ? 'every ${_enUnits[f]}' : 'every $n ${_enUnits[f]}s';
  @override
  final everyWeekday = 'every weekday';
  @override
  final onWeekdays = 'on weekdays';
  @override
  String onDays(List<int> days) => 'on ${_join([for (final d in days) _enDays[d]], 'and')}';
  @override
  String ordinals(List<_Item> items) {
    final prep = items.first.noun.k == _K.week ? 'in' : 'on';
    if (_allSameNoun(items)) {
      return '$prep the ${_join([
            for (final i in items) _enOrdinal(i.n)
          ], 'and')} ${_enNoun(items.first.noun)}';
    }
    return '$prep ${_join([
          for (final i in items) 'the ${_enOrdinal(i.n)} ${_enNoun(i.noun)}'
        ], 'and')}';
  }

  @override
  String monthdays(List<int> days) =>
      'on the ${_join([for (final d in days) _enNumber(d)], 'and')}';
  @override
  String date(int month, List<int> days) => 'on ${_enMonths[month - 1]} ${_numbers(days, 'and')}';
  @override
  String ofMonths(List<int> months) => 'of ${_enMonthList(months)}';
  @override
  String inMonths(List<int> months) => 'in ${_enMonthList(months)}';
  @override
  final ofYear = 'of the year';
  @override
  String nominal(List<_Item> items, String conj) => _allSameNoun(items)
      ? 'the ${_join([for (final i in items) _enOrdinal(i.n)], conj)} ${_enNoun(items.first.noun)}'
      : _join([for (final i in items) 'the ${_enOrdinal(i.n)} ${_enNoun(i.noun)}'], conj);
  @override
  String ifDays(List<int> days, String nth) =>
      ", if it's ${_either(days.isEmpty ? '' : 'a ${_isMonFri(days) ? 'weekday' : _join([
              for (final d in days) _enDays[d]
            ], 'or')}', nth, 'or')}";
  @override
  final only = 'only';
  @override
  final each = [for (final u in _enUnits) 'of each $u'];
  @override
  String weeks(List<int> weeks) =>
      weeks.length == 1 ? 'in week ${weeks.first}' : 'in weeks ${_numbers(weeks, 'and')}';
  @override
  String times(List<String> clocks, bool one) => 'at ${_join(clocks, 'and')}';
  @override
  String minutes(List<int> ms) =>
      ms.length == 1 ? 'at minute ${ms.first}' : 'at minutes ${_numberRanges(ms, 'and')}';
  @override
  String seconds(List<int> ss) =>
      ss.length == 1 ? 'at second ${ss.first}' : 'at seconds ${_numberRanges(ss, 'and')}';
  @override
  String hours(List<int> hs) =>
      hs.length == 1 ? 'during hour ${hs.first}' : 'during hours ${_numberRanges(hs, 'and')}';
  @override
  String count(int n) => n == 1 ? ', once' : ', $n times';
  @override
  String until(int y, int m, int d) => ', until ${_enMonths[m - 1]} $d, $y';
}

/// Canadian English: "January 31, 2027", "9:30 a.m."
class _EnCanada extends _En {
  @override
  (String, String) get ampm => ('a.m.', 'p.m.');
}

/// English outside the US: "on 15 March", "until 31 January 2027", "9:30 am".
class _EnDayFirst extends _En {
  @override
  (String, String) get ampm => ('am', 'pm');
  @override
  String date(int month, List<int> days) => 'on ${_numbers(days, 'and')} ${_enMonths[month - 1]}';
  @override
  String until(int y, int m, int d) => ', until $d ${_enMonths[m - 1]} $y';
}

/// Regions whose English writes the month first, as the US does: "January 31, 2027".
const _enUsStyle = ['US', 'PH', 'AS', 'GU', 'MP', 'PR', 'UM', 'VI'];

// ----------------------------------------------------------------------------- de

const _deDays = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const _deMonths = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', //
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'
];
const _deOrd = ['ersten', 'zweiten', 'dritten', 'vierten', 'fünften'];
const _deFromEnd = ['letzten', 'vorletzten', 'drittletzten', 'viertletzten', 'fünftletzten'];
const _deEvery = [
  'jährlich',
  'monatlich',
  'wöchentlich',
  'täglich',
  'stündlich',
  'jede Minute',
  'jede Sekunde'
];
const _deUnits = ['Jahre', 'Monate', 'Wochen', 'Tage', 'Stunden', 'Minuten', 'Sekunden'];

/// Dative after "am" / "in der": the ending is -en for every gender.
String _deOrdinal(int n) {
  if (n > 0) return n <= 5 ? _deOrd[n - 1] : '$n.';
  return -n <= 5 ? _deFromEnd[-n - 1] : '${-n}.-letzten';
}

String _deNoun(_Noun noun) => switch (noun.k) {
      _K.day => 'Tag',
      _K.weekday => 'Werktag',
      _K.wd => _deDays[noun.wd],
      _K.days => _join([for (final d in noun.wds) _deDays[d]], 'oder'),
      _K.week => 'Kalenderwoche',
      _K.occurrence => 'Termin',
    };

/// Nominative after "der": erste, letzte, 6.
String _deNominative(int n) => _deOrdinal(n).replaceFirst(RegExp(r'en$'), 'e');

String _deMonthList(List<int> months) => _join([for (final m in months) _deMonths[m - 1]], 'und');
String _deDots(List<int> days) => _join([for (final d in days) '$d.'], 'und');

class _De extends _Lang {
  @override
  final and = 'und';
  @override
  final or = 'oder';
  @override
  String frame(int f, int n) => n == 1 ? _deEvery[f] : 'alle $n ${_deUnits[f]}';
  @override
  final everyWeekday = 'werktags (Mo–Fr)';
  @override
  final onWeekdays = 'von Montag bis Freitag';
  @override
  String onDays(List<int> days) => 'am ${_join([for (final d in days) _deDays[d]], 'und')}';
  @override
  String ordinals(List<_Item> items) {
    String prep(_Noun noun) => noun.k == _K.week ? 'in der' : 'am';
    if (_allSameNoun(items)) {
      return '${prep(items.first.noun)} ${_join([for (final i in items) _deOrdinal(i.n)], 'und')} '
          '${_deNoun(items.first.noun)}';
    }
    return _join(
        [for (final i in items) '${prep(i.noun)} ${_deOrdinal(i.n)} ${_deNoun(i.noun)}'], 'und');
  }

  @override
  String monthdays(List<int> days) => 'am ${_deDots(days)}';
  @override
  String date(int month, List<int> days) => 'am ${_deDots(days)} ${_deMonths[month - 1]}';
  @override
  String ofMonths(List<int> months) => 'im ${_deMonthList(months)}';
  @override
  String inMonths(List<int> months) => 'im ${_deMonthList(months)}';
  @override
  final ofYear = 'des Jahres';
  @override
  String nominal(List<_Item> items, String conj) {
    String art(_Noun noun) => noun.k == _K.week ? 'die' : 'der';
    if (_allSameNoun(items)) {
      return '${art(items.first.noun)} ${_join([
            for (final i in items) _deNominative(i.n)
          ], conj)} ${_deNoun(items.first.noun)}';
    }
    return _join(
        [for (final i in items) '${art(i.noun)} ${_deNominative(i.n)} ${_deNoun(i.noun)}'], conj);
  }

  @override
  String ifDays(List<int> days, String nth) =>
      ', wenn es ${_either(days.isEmpty ? '' : 'ein ${_isMonFri(days) ? 'Werktag' : _join([
              for (final d in days) _deDays[d]
            ], 'oder')}', nth, 'oder')} ist';
  @override
  final only = 'nur';
  @override
  final each = const [
    'jedes Jahres',
    'jedes Monats',
    'jeder Woche',
    'jedes Tages',
    'jeder Stunde',
    'jeder Minute',
    'jeder Sekunde'
  ];
  @override
  String weeks(List<int> weeks) => weeks.length == 1
      ? 'in Kalenderwoche ${weeks.first}'
      : 'in den Kalenderwochen ${_numbers(weeks, 'und')}';
  @override
  String times(List<String> clocks, bool one) => 'um ${_join(clocks, 'und')}';
  @override
  String minutes(List<int> ms) =>
      ms.length == 1 ? 'zur Minute ${ms.first}' : 'zu den Minuten ${_numberRanges(ms, 'und')}';
  @override
  String seconds(List<int> ss) =>
      ss.length == 1 ? 'zur Sekunde ${ss.first}' : 'zu den Sekunden ${_numberRanges(ss, 'und')}';
  @override
  String hours(List<int> hs) =>
      hs.length == 1 ? 'in der Stunde ${hs.first}' : 'in den Stunden ${_numberRanges(hs, 'und')}';
  @override
  String count(int n) => n == 1 ? ', einmal' : ', $n-mal';
  @override
  String until(int y, int m, int d) => ', bis zum $d. ${_deMonths[m - 1]} $y';
}

// ----------------------------------------------------------------------------- Romance languages

/// An ordinal word with what follows the noun ("en partant de la fin").
typedef _Ord = (String, String);

/// French, Spanish, Italian and Portuguese: ordinals agree with the noun's
/// gender and carry their own article.
abstract class _Romance extends _Lang {
  /// [name, feminine]
  (String, bool) noun(_Noun noun);
  _Ord ordinal(int n, bool fem);

  /// The article (with its preposition, if they contract) before [word]:
  /// "le ", "l'", "nella ", "na "…
  String article(_Noun noun, String word, bool fem);

  /// A preposition that comes once before grouped ordinals: "en la primera y
  /// la última semana".
  String prep(_Noun noun) => '';

  /// The article of a subject before [word]: "le ", "l'", "la ", "o "…
  String subjectArticle(String word, bool fem);

  @override
  String nominal(List<_Item> items, String conj) {
    final ords = [for (final i in items) ordinal(i.n, noun(i.noun).$2)];
    if (_allSameNoun(items) && ords.every((o) => o.$2.isEmpty)) {
      final (name, fem) = noun(items.first.noun);
      return '${_join([for (final o in ords) subjectArticle(o.$1, fem) + o.$1], conj)} $name';
    }
    final described = <String>[];
    for (var x = 0; x < items.length; x++) {
      final (name, fem) = noun(items[x].noun);
      final (w, suffix) = ords[x];
      described.add('${subjectArticle(w, fem)}$w $name$suffix');
    }
    return _join(described, conj);
  }

  @override
  String ordinals(List<_Item> items) {
    final ords = [for (final i in items) ordinal(i.n, noun(i.noun).$2)];
    if (_allSameNoun(items) && ords.every((o) => o.$2.isEmpty)) {
      final first = items.first.noun;
      final (name, fem) = noun(first);
      return '${prep(first)}${_join([
            for (final o in ords) article(first, o.$1, fem) + o.$1
          ], and)} $name';
    }
    final described = <String>[];
    for (var x = 0; x < items.length; x++) {
      final (name, fem) = noun(items[x].noun);
      final (w, suffix) = ords[x];
      described.add('${prep(items[x].noun)}${article(items[x].noun, w, fem)}$w $name$suffix');
    }
    return _join(described, and);
  }
}

// ----------------------------------------------------------------------------- fr

const _frDays = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const _frMonths = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin', //
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'
];
const _frOrd = ['premier', 'deuxième', 'troisième', 'quatrième', 'cinquième'];
const _frEvery = [
  'tous les ans', 'tous les mois', 'toutes les semaines', 'tous les jours', //
  'toutes les heures', 'toutes les minutes', 'toutes les secondes'
];
const _frUnits = [
  'tous les # ans', 'tous les # mois', 'toutes les # semaines', 'tous les # jours', //
  'toutes les # heures', 'toutes les # minutes', 'toutes les # secondes'
];
final _frVowel = RegExp('^[aeiouéè]');

String _frDay(int d) => d == 1 ? '1er' : '$d';
String _frMonthList(List<int> months) => _join([for (final m in months) _frMonths[m - 1]], 'et');
String _frTime(_Time t) {
  final (h, m, s) = t;
  if (s != null) return '$h:${_pad(m)}:${_pad(s)}';
  return m == 0 ? '$h h' : '$h h ${_pad(m)}';
}

class _Fr extends _Romance {
  @override
  final and = 'et';
  @override
  final or = 'ou';
  @override
  String frame(int f, int n) => n == 1 ? _frEvery[f] : _frUnits[f].replaceFirst('#', '$n');
  @override
  final everyWeekday = 'tous les jours ouvrés';
  @override
  final onWeekdays = 'du lundi au vendredi';
  @override
  String onDays(List<int> days) => _join([for (final d in days) 'le ${_frDays[d]}'], 'et');

  /// Positions from the end beyond the second say "en partant de la fin".
  @override
  _Ord ordinal(int n, bool fem) {
    final k = n.abs();
    String fromStart(int k) => k == 1
        ? (fem ? 'première' : 'premier')
        : k <= 5
            ? _frOrd[k - 1]
            : '${k}e';
    if (n > 0) return (fromStart(n), '');
    if (k == 1) return (fem ? 'dernière' : 'dernier', '');
    if (k == 2) return (fem ? 'avant-dernière' : 'avant-dernier', '');
    return (fromStart(k), ' en partant de la fin');
  }

  /// A digit never elides (le 8e, le 11e).
  @override
  String article(_Noun noun, String word, bool fem) => _frVowel.hasMatch(word)
      ? "l'"
      : fem
          ? 'la '
          : 'le ';
  @override
  (String, bool) noun(_Noun noun) => switch (noun.k) {
        _K.day => ('jour', false),
        _K.weekday => ('jour ouvré', false),
        _K.wd => (_frDays[noun.wd], false),
        _K.days => (_join([for (final d in noun.wds) _frDays[d]], 'ou'), false),
        _K.week => ('semaine', true),
        _K.occurrence => ('occurrence', true),
      };
  @override
  String subjectArticle(String word, bool fem) => article(const _Noun(_K.day), word, fem);
  @override
  String monthdays(List<int> days) => _join([for (final d in days) 'le ${_frDay(d)}'], 'et');
  @override
  String date(int month, List<int> days) =>
      '${_join([for (final d in days) 'le ${_frDay(d)}'], 'et')} ${_frMonths[month - 1]}';
  @override
  String ofMonths(List<int> months) =>
      (_frVowel.hasMatch(_frMonths[months.first - 1]) ? "d'" : 'de ') + _frMonthList(months);
  @override
  String inMonths(List<int> months) => 'en ${_frMonthList(months)}';
  @override
  final ofYear = "de l'année";
  @override
  String ifDays(List<int> days, String nth) =>
      ", si c'est ${_either(days.isEmpty ? '' : 'un ${_isMonFri(days) ? 'jour ouvré' : _join([
              for (final d in days) _frDays[d]
            ], 'ou')}', nth, 'ou')}";
  @override
  final only = 'uniquement';
  @override
  final each = const [
    'de chaque année',
    'de chaque mois',
    'de chaque semaine',
    'de chaque jour',
    'de chaque heure',
    'de chaque minute',
    'de chaque seconde'
  ];
  @override
  String weeks(List<int> weeks) =>
      weeks.length == 1 ? 'en semaine ${weeks.first}' : 'en semaines ${_numbers(weeks, 'et')}';
  @override
  String clock(_Time time) => _frTime(time);
  @override
  String times(List<String> clocks, bool one) => 'à ${_join(clocks, 'et')}';
  @override
  String minutes(List<int> ms) =>
      ms.length == 1 ? 'à la minute ${ms.first}' : 'aux minutes ${_numberRanges(ms, 'et')}';
  @override
  String seconds(List<int> ss) =>
      ss.length == 1 ? 'à la seconde ${ss.first}' : 'aux secondes ${_numberRanges(ss, 'et')}';
  @override
  String hours(List<int> hs) => hs.length == 1
      ? "pendant l'heure ${hs.first}"
      : 'pendant les heures ${_numberRanges(hs, 'et')}';
  @override
  String count(int n) => ', $n fois';
  @override
  String until(int y, int m, int d) => ", jusqu'au ${_frDay(d)} ${_frMonths[m - 1]} $y";
}

// ----------------------------------------------------------------------------- es

const _esDays = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const _esMonths = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', //
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];
// Before a noun: primer, tercer.
const _esOrdM = ['primer', 'segundo', 'tercer', 'cuarto', 'quinto'];
const _esOrdF = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta'];
const _esEvery = [
  'cada año',
  'cada mes',
  'cada semana',
  'cada día',
  'cada hora',
  'cada minuto',
  'cada segundo'
];
const _esUnits = ['años', 'meses', 'semanas', 'días', 'horas', 'minutos', 'segundos'];

String _esMonthList(List<int> months) => _join([for (final m in months) _esMonths[m - 1]], 'y');

class _Es extends _Romance {
  @override
  final and = 'y';
  @override
  final or = 'o';
  @override
  String frame(int f, int n) => n == 1 ? _esEvery[f] : 'cada $n ${_esUnits[f]}';
  @override
  final everyWeekday = 'todos los días laborables';
  @override
  final onWeekdays = 'de lunes a viernes';
  @override
  String onDays(List<int> days) => _join([for (final d in days) 'el ${_esDays[d]}'], 'y');
  @override
  _Ord ordinal(int n, bool fem) {
    final k = n.abs();
    String fromStart(int k) => k <= 5 ? (fem ? _esOrdF : _esOrdM)[k - 1] : '$k.${fem ? 'ª' : 'º'}';
    if (n > 0) return (fromStart(n), '');
    if (k == 1) return (fem ? 'última' : 'último', '');
    if (k == 2) return (fem ? 'penúltima' : 'penúltimo', '');
    return (fromStart(k), ' contando desde el final');
  }

  @override
  String prep(_Noun noun) => noun.k == _K.week ? 'en ' : '';
  @override
  String article(_Noun noun, String word, bool fem) => fem ? 'la ' : 'el ';

  @override
  (String, bool) noun(_Noun noun) => switch (noun.k) {
        _K.day => ('día', false),
        _K.weekday => ('día laborable', false),
        _K.wd => (_esDays[noun.wd], false),
        _K.days => (_join([for (final d in noun.wds) _esDays[d]], 'o'), false),
        _K.week => ('semana', true),
        _K.occurrence => ('repetición', true),
      };
  @override
  String subjectArticle(String word, bool fem) => fem ? 'la ' : 'el ';
  @override
  String monthdays(List<int> days) =>
      days.length == 1 ? 'el día ${days.first}' : 'los días ${_numbers(days, 'y')}';
  @override
  String date(int month, List<int> days) =>
      '${days.length == 1 ? 'el ${days.first}' : 'los días ${_numbers(days, 'y')}'} de ${_esMonths[month - 1]}';
  @override
  String ofMonths(List<int> months) => 'de ${_esMonthList(months)}';
  @override
  String inMonths(List<int> months) => 'en ${_esMonthList(months)}';
  @override
  final ofYear = 'del año';
  @override
  String ifDays(List<int> days, String nth) =>
      ', si es ${_either(days.isEmpty ? '' : _isMonFri(days) ? 'un día laborable' : _join([
              for (final d in days) _esDays[d]
            ], 'o'), nth, 'o')}';
  @override
  final only = 'solo';
  @override
  final each = const [
    'de cada año',
    'de cada mes',
    'de cada semana',
    'de cada día',
    'de cada hora',
    'de cada minuto',
    'de cada segundo'
  ];
  @override
  String weeks(List<int> weeks) =>
      weeks.length == 1 ? 'en la semana ${weeks.first}' : 'en las semanas ${_numbers(weeks, 'y')}';
  @override
  (String, String) get ampm => ('a. m.', 'p. m.');
  @override
  String times(List<String> clocks, bool one) => '${one ? 'a la' : 'a las'} ${_join(clocks, 'y')}';
  @override
  String minutes(List<int> ms) =>
      ms.length == 1 ? 'en el minuto ${ms.first}' : 'en los minutos ${_numberRanges(ms, 'y')}';
  @override
  String seconds(List<int> ss) =>
      ss.length == 1 ? 'en el segundo ${ss.first}' : 'en los segundos ${_numberRanges(ss, 'y')}';
  @override
  String hours(List<int> hs) => hs.length == 1
      ? 'durante la hora ${hs.first}'
      : 'durante las horas ${_numberRanges(hs, 'y')}';
  @override
  String count(int n) => n == 1 ? ', 1 vez' : ', $n veces';
  @override
  String until(int y, int m, int d) => ', hasta el $d de ${_esMonths[m - 1]} de $y';
}

// ----------------------------------------------------------------------------- it

const _itDays = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
const _itMonths = [
  'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', //
  'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'
];
const _itOrd = ['primo', 'secondo', 'terzo', 'quarto', 'quinto'];
const _itEvery = [
  'ogni anno',
  'ogni mese',
  'ogni settimana',
  'ogni giorno',
  'ogni ora',
  'ogni minuto',
  'ogni secondo'
];
const _itUnits = ['anni', 'mesi', 'settimane', 'giorni', 'ore', 'minuti', 'secondi'];

/// Numbers read with a leading vowel: otto, undici, ottanta…
bool _itVowelNumber(int n) => n == 8 || n == 11 || (n >= 80 && n < 90) || (n >= 800 && n < 900);
bool _itElides(String word) {
  if (RegExp('^[aeiou]').hasMatch(word)) return true;
  final digits = RegExp(r'^\d+').firstMatch(word);
  return digits != null && _itVowelNumber(int.parse(digits[0]!));
}

/// "il 15", "l'8", "il 1°"
String _itDay(int d) => d == 1
    ? 'il 1°'
    : _itVowelNumber(d)
        ? "l'$d"
        : 'il $d';
String _itMonthList(List<int> months) => _join([for (final m in months) _itMonths[m - 1]], 'e');
String _itDayName(int d) => '${d == 6 ? 'la' : 'il'} ${_itDays[d]}';

class _It extends _Romance {
  @override
  final and = 'e';
  @override
  final or = 'o';
  @override
  String frame(int f, int n) => n == 1 ? _itEvery[f] : 'ogni $n ${_itUnits[f]}';
  @override
  final everyWeekday = 'ogni giorno feriale';
  @override
  String weeklyOn(List<int> days, int n) =>
      n == 1 ? 'ogni ${_join([for (final d in days) _itDays[d]], 'e')}' : super.weeklyOn(days, n);
  @override
  final onWeekdays = 'dal lunedì al venerdì';
  @override
  String onDays(List<int> days) => _join([for (final d in days) _itDayName(d)], 'e');
  @override
  _Ord ordinal(int n, bool fem) {
    final k = n.abs();
    String fromStart(int k) {
      if (k > 5) return '$k${fem ? 'ª' : '°'}';
      final w = _itOrd[k - 1];
      return w.substring(0, w.length - 1) + (fem ? 'a' : 'o');
    }

    if (n > 0) return (fromStart(n), '');
    if (k == 1) return (fem ? 'ultima' : 'ultimo', '');
    if (k == 2) return (fem ? 'penultima' : 'penultimo', '');
    return (fromStart(k), ' dalla fine');
  }

  /// "nella", "nell'" for weeks.
  @override
  String article(_Noun noun, String word, bool fem) {
    final a = _itElides(word)
        ? "l'"
        : fem
            ? 'la '
            : 'il ';
    if (noun.k != _K.week) return a;
    return a == "l'" ? "nell'" : 'nella ';
  }

  @override
  (String, bool) noun(_Noun noun) => switch (noun.k) {
        _K.day => ('giorno', false),
        _K.weekday => ('giorno feriale', false),
        _K.wd => (_itDays[noun.wd], noun.wd == 6),
        _K.days => (_join([for (final d in noun.wds) _itDays[d]], 'o'), noun.wds.first == 6),
        _K.week => ('settimana', true),
        _K.occurrence => ('occorrenza', true),
      };
  @override
  String subjectArticle(String word, bool fem) => _itElides(word)
      ? "l'"
      : fem
          ? 'la '
          : 'il ';
  @override
  String monthdays(List<int> days) =>
      days.length == 1 ? 'il giorno ${days.first}' : 'i giorni ${_numbers(days, 'e')}';
  @override
  String date(int month, List<int> days) =>
      '${_join([for (final d in days) _itDay(d)], 'e')} ${_itMonths[month - 1]}';
  @override
  String ofMonths(List<int> months) => 'di ${_itMonthList(months)}';
  @override
  String inMonths(List<int> months) => 'a ${_itMonthList(months)}';
  @override
  final ofYear = "dell'anno";
  @override
  String ifDays(List<int> days, String nth) =>
      ', se è ${_either(days.isEmpty ? '' : _isMonFri(days) ? 'un giorno feriale' : _join([
              for (final d in days) _itDays[d]
            ], 'o'), nth, 'o')}';
  @override
  final only = 'solo';
  @override
  final each = const [
    'di ogni anno',
    'di ogni mese',
    'di ogni settimana',
    'di ogni giorno',
    'di ogni ora',
    'di ogni minuto',
    'di ogni secondo'
  ];
  @override
  String weeks(List<int> weeks) => weeks.length == 1
      ? 'nella settimana ${weeks.first}'
      : 'nelle settimane ${_numbers(weeks, 'e')}';
  @override
  String times(List<String> clocks, bool one) => '${one ? "all'" : 'alle '}${_join(clocks, 'e')}';
  @override
  String minutes(List<int> ms) =>
      ms.length == 1 ? 'al minuto ${ms.first}' : 'ai minuti ${_numberRanges(ms, 'e')}';
  @override
  String seconds(List<int> ss) =>
      ss.length == 1 ? 'al secondo ${ss.first}' : 'ai secondi ${_numberRanges(ss, 'e')}';
  @override
  String hours(List<int> hs) =>
      hs.length == 1 ? "durante l'ora ${hs.first}" : 'durante le ore ${_numberRanges(hs, 'e')}';
  @override
  String count(int n) => n == 1 ? ', 1 volta' : ', $n volte';
  @override
  String until(int y, int m, int d) =>
      ', fino ${d == 1 ? 'al 1°' : _itVowelNumber(d) ? "all'$d" : 'al $d'} ${_itMonths[m - 1]} $y';
}

// ----------------------------------------------------------------------------- pt (Brazil)

const _ptDays = [
  'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado',
  'domingo' //
];
const _ptMonths = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', //
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
];
const _ptOrd = ['primeiro', 'segundo', 'terceiro', 'quarto', 'quinto'];
const _ptEvery = [
  'todo ano',
  'todo mês',
  'toda semana',
  'todos os dias',
  'a cada hora',
  'a cada minuto',
  'a cada segundo'
];
const _ptUnits = ['anos', 'meses', 'semanas', 'dias', 'horas', 'minutos', 'segundos'];

/// Monday to Friday (segunda-feira…) are feminine, Saturday and Sunday masculine.
bool _ptFem(int d) => d < 5;
String _ptDay(int d) => d == 1 ? '1º' : '$d';
String _ptMonthList(List<int> months) => _join([for (final m in months) _ptMonths[m - 1]], 'e');

class _Pt extends _Romance {
  @override
  final and = 'e';
  @override
  final or = 'ou';
  @override
  String frame(int f, int n) => n == 1 ? _ptEvery[f] : 'a cada $n ${_ptUnits[f]}';
  @override
  final everyWeekday = 'todos os dias úteis';
  @override
  final onWeekdays = 'de segunda a sexta-feira';
  @override
  String onDays(List<int> days) =>
      _join([for (final d in days) '${_ptFem(d) ? 'na' : 'no'} ${_ptDays[d]}'], 'e');
  @override
  _Ord ordinal(int n, bool fem) {
    final k = n.abs();
    String fromStart(int k) {
      if (k > 5) return '$k${fem ? 'ª' : 'º'}';
      final w = _ptOrd[k - 1];
      return w.substring(0, w.length - 1) + (fem ? 'a' : 'o');
    }

    if (n > 0) return (fromStart(n), '');
    if (k == 1) return (fem ? 'última' : 'último', '');
    if (k == 2) return (fem ? 'penúltima' : 'penúltimo', '');
    return (fromStart(k), ' contando do fim');
  }

  @override
  String article(_Noun noun, String word, bool fem) => fem ? 'na ' : 'no ';
  @override
  (String, bool) noun(_Noun noun) => switch (noun.k) {
        _K.day => ('dia', false),
        _K.weekday => ('dia útil', false),
        _K.wd => (_ptDays[noun.wd], _ptFem(noun.wd)),
        _K.days => (_join([for (final d in noun.wds) _ptDays[d]], 'ou'), _ptFem(noun.wds.first)),
        _K.week => ('semana', true),
        _K.occurrence => ('ocorrência', true),
      };
  @override
  String subjectArticle(String word, bool fem) => fem ? 'a ' : 'o ';
  @override
  String monthdays(List<int> days) => days.length == 1
      ? 'no dia ${_ptDay(days.first)}'
      : 'nos dias ${_join([for (final d in days) _ptDay(d)], 'e')}';
  @override
  String date(int month, List<int> days) =>
      '${days.length == 1 ? 'em ${_ptDay(days.first)}' : 'nos dias ${_join([
              for (final d in days) _ptDay(d)
            ], 'e')}'}'
      ' de ${_ptMonths[month - 1]}';
  @override
  String ofMonths(List<int> months) => 'de ${_ptMonthList(months)}';
  @override
  String inMonths(List<int> months) => 'em ${_ptMonthList(months)}';
  @override
  final ofYear = 'do ano';
  @override
  String ifDays(List<int> days, String nth) =>
      ', se for ${_either(days.isEmpty ? '' : _isMonFri(days) ? 'um dia útil' : _join([
              for (final d in days) _ptDays[d]
            ], 'ou'), nth, 'ou')}';
  @override
  final only = 'somente';
  @override
  final each = const [
    'de cada ano',
    'de cada mês',
    'de cada semana',
    'de cada dia',
    'de cada hora',
    'de cada minuto',
    'de cada segundo'
  ];
  @override
  String weeks(List<int> weeks) =>
      weeks.length == 1 ? 'na semana ${weeks.first}' : 'nas semanas ${_numbers(weeks, 'e')}';
  @override
  String times(List<String> clocks, bool one) => '${one ? 'à' : 'às'} ${_join(clocks, 'e')}';
  @override
  String minutes(List<int> ms) =>
      ms.length == 1 ? 'no minuto ${ms.first}' : 'nos minutos ${_numberRanges(ms, 'e')}';
  @override
  String seconds(List<int> ss) =>
      ss.length == 1 ? 'no segundo ${ss.first}' : 'nos segundos ${_numberRanges(ss, 'e')}';
  @override
  String hours(List<int> hs) =>
      hs.length == 1 ? 'durante a hora ${hs.first}' : 'durante as horas ${_numberRanges(hs, 'e')}';
  @override
  String count(int n) => n == 1 ? ', 1 vez' : ', $n vezes';
  @override
  String until(int y, int m, int d) => ', até ${_ptDay(d)} de ${_ptMonths[m - 1]} de $y';
}

final Map<String, _Lang> _languages = {
  'en': _En(),
  'de': _De(),
  'es': _Es(),
  'fr': _Fr(),
  'it': _It(),
  'pt': _Pt(),
};

final _enCanada = _EnCanada();
final _enDayFirst = _EnDayFirst();

_Lang _languageOf(String locale) {
  final lang = describeLanguage(locale);
  if (lang != 'en') return _languages[lang]!;
  // The region is the first later part of two letters or three digits: en-GB, en_Latn_AU, en-001.
  final region = locale
      .split(RegExp('[-_]'))
      .skip(1)
      .where((p) => RegExp(r'^([a-zA-Z]{2}|\d{3})$').hasMatch(p))
      .firstOrNull
      ?.toUpperCase();
  if (region == null || _enUsStyle.contains(region)) return _languages['en']!;
  return region == 'CA' ? _enCanada : _enDayFirst;
}
