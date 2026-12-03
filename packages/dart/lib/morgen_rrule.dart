/// RFC 5545 recurrence rule expansion on floating (wall-clock) times,
/// conversion to and from JSCalendar (RFC 8984), and localized descriptions of
/// rules ([describeRRule]).
///
/// A port of the rrule.js 2.8.0 expansion core with Morgen's fixes; see
/// `src/rrule.dart` for the differences from rrule.js.
library;

export 'src/describe.dart' show describeLanguage, describeLanguages, describeRRule, describeRRules;
export 'src/jscalendar.dart'
    show
        ICalDateForm,
        ICalRecurrenceDates,
        JsCalendarRecurrence,
        OnWarning,
        TimeZones,
        jsCalendarToRRule,
        recurrenceFromICal,
        recurrenceOverridesFromICal,
        recurrenceOverridesToICal,
        recurrenceToICal,
        rruleMeaningInJsCalendar,
        rruleToJsCalendar;
export 'src/rrule.dart';
