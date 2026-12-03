// Runs the shared table ../../fixtures/describe/describe.json (the TypeScript
// package runs it in packages/ts/test/describe.test.ts, which also checks the
// built-in weekday and month names against Intl).
import 'dart:convert';
import 'dart:io';

import 'package:morgen_rrule/morgen_rrule.dart';
import 'package:test/test.dart';

void main() {
  final table = jsonDecode(File('../../fixtures/describe/describe.json').readAsStringSync())
      as Map<String, dynamic>;

  // Fixed offsets such as "+09:00".
  final offsets = (table['zones'] as Map).cast<String, String>();
  Duration offset(String zone) {
    final o = offsets[zone] ?? (throw StateError('No offset for $zone'));
    final d = Duration(hours: int.parse(o.substring(1, 3)), minutes: int.parse(o.substring(4, 6)));
    return o.startsWith('-') ? -d : d;
  }

  final zones = TimeZones(
    fromInstant: (instant, zone) => instant.add(offset(zone)),
    toInstant: (wall, zone) => wall.subtract(offset(zone)),
  );

  group('describe fixtures', () {
    for (final c in (table['cases'] as List).cast<Map<String, dynamic>>()) {
      test(c['id'], () {
        final dtstart = DateTime.parse('${c['dtstart']}Z');
        final rules = [
          for (final r in (c['rrules'] as List).cast<String>())
            RRuleOptions.parse(r, dtstart: dtstart)
        ];
        final text = (c['text'] as Map).cast<String, String>();
        final hour12 = c['hour12'] == true;
        final timeZone = c['timeZone'] as String?;
        expect(describeLanguages.where((l) => !text.containsKey(l)), isEmpty);
        for (final MapEntry(key: locale, value: expected) in text.entries) {
          final got = describeRRules(rules,
              locale: locale, hour12: hour12, timeZone: timeZone, timeZones: zones);
          expect([locale, got], [locale, expected]);
        }
        if (rules.length == 1) {
          expect(
              describeRRule(rules.first,
                  locale: 'de', hour12: hour12, timeZone: timeZone, timeZones: zones),
              text['de']);
        }
      });
    }

    test('maps locales to languages', () {
      for (final MapEntry(:key, :value)
          in (table['locales'] as Map).cast<String, String>().entries) {
        expect([key, describeLanguage(key)], [key, value]);
      }
    });
  });

  test('describes a rule parsed from an iCalendar string', () {
    final rule =
        RRuleOptions.parseString('DTSTART:20250106T093000\nRRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3');
    expect(describeRRule(rule, locale: 'de-CH'), 'Monatlich am letzten Freitag, 3-mal');
    expect(describeRRule(rule), 'Every month on the last Friday, 3 times');
  });

  test('describes JSCalendar rules', () {
    final rule = RRuleOptions.fromJsCalendar({
      '@type': 'RecurrenceRule',
      'frequency': 'weekly',
      'interval': 2,
      'byDay': [
        {'@type': 'NDay', 'day': 'tu'},
        {'@type': 'NDay', 'day': 'th'},
      ],
    }, DateTime.utc(2025, 1, 7, 9))!;
    expect(
        describeRRule(rule, locale: 'pt-BR'), 'A cada 2 semanas na terça-feira e na quinta-feira');
  });
}
