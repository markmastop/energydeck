#pragma once

#include <cstdint>

namespace energydeck {

struct CatFeeding {
  enum Person : uint8_t { UNSET, LIEKE, SAAR };
  enum Status : uint8_t { NEUTRAL, DUE, OVERDUE, FED };

  int32_t anchor_day{0};
  int32_t fed_day{0};
  uint16_t fed_minute{0};
  Person anchor_person{UNSET};

  static int32_t calendar_day(int year, int day_of_year) {
    // Count local calendar days, independent of 23- or 25-hour DST days.
    const int previous = year - 1;
    return previous * 365 + previous / 4 - previous / 100 + previous / 400 + day_of_year;
  }

  Person person(int32_t day) const {
    if (anchor_person != LIEKE && anchor_person != SAAR) return UNSET;
    return (day - anchor_day) % 2 == 0 ? anchor_person : other(anchor_person);
  }

  static Person other(Person person) { return person == LIEKE ? SAAR : LIEKE; }

  void assign(int32_t day, Person person) {
    anchor_day = day;
    anchor_person = person;
  }

  Status status(int32_t day, uint16_t minute) const {
    if (person(day) == UNSET) return NEUTRAL;
    if (fed_day == day) return FED;
    if (minute >= 19 * 60) return OVERDUE;
    if (minute >= 17 * 60) return DUE;
    return NEUTRAL;
  }

  bool feed(int32_t day, uint16_t minute) {
    const auto current = status(day, minute);
    if (current != DUE && current != OVERDUE) return false;
    fed_day = day;
    fed_minute = minute;
    return true;
  }
};

}  // namespace energydeck
