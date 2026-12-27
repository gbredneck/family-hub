"""Turning calendar files into something the page can show, and back again."""
import uuid
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo

import recurring_ical_events
from icalendar import Alarm, Calendar, Event, Timezone, vRecur

TZ = ZoneInfo("Europe/London")
LONDON = "\r\n".join("""BEGIN:VTIMEZONE
TZID:Europe/London
BEGIN:DAYLIGHT
DTSTART:19810329T010000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
TZNAME:BST
TZOFFSETFROM:+0000
TZOFFSETTO:+0100
END:DAYLIGHT
BEGIN:STANDARD
DTSTART:19961027T020000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZNAME:GMT
TZOFFSETFROM:+0100
TZOFFSETTO:+0000
END:STANDARD
END:VTIMEZONE
""".split("\n"))
REPEATS = {"daily": ("DAILY", 1), "weekly": ("WEEKLY", 1), "fortnightly": ("WEEKLY", 2),
           "monthly": ("MONTHLY", 1), "yearly": ("YEARLY", 1)}


@lru_cache(maxsize=4000)
def parse(text):
    return Calendar.from_ical(text)


def is_day(v):
    return not isinstance(v, datetime)


def local(v):
    """A time as it reads on the kitchen clock."""
    if is_day(v):
        return v
    return (v.astimezone(TZ) if v.tzinfo else v).replace(tzinfo=None)


def span(ev):
    s = ev["DTSTART"].dt
    if "DTEND" in ev:
        e = ev["DTEND"].dt
    elif "DURATION" in ev:
        e = s + ev["DURATION"].dt
    else:
        e = s + timedelta(days=1) if is_day(s) else s
    allday = is_day(s)
    s, e = local(s), local(e)
    if allday:
        e = max(s, (e.date() if isinstance(e, datetime) else e) - timedelta(days=1))
    return s, e, allday


def fmt(v):
    return v.isoformat() if is_day(v) else v.strftime("%Y-%m-%dT%H:%M")


def expand(text, start, end):
    """Every occurrence between two dates (end not included)."""
    cal = parse(text)
    out = []
    for ev in recurring_ical_events.of(cal, skip_bad_series=True).between(start, end):
        try:
            s, e, allday = span(ev)
        except Exception:
            continue
        if str(ev.get("STATUS", "")).upper() == "CANCELLED":
            continue
        rid = ev.get("RECURRENCE-ID")
        out.append({"title": str(ev.get("SUMMARY", "")) or "(no title)", "start": fmt(s),
                    "end": fmt(e), "allday": allday, "where": str(ev.get("LOCATION", "")),
                    "notes": str(ev.get("DESCRIPTION", "")), "uid": str(ev.get("UID", "")),
                    "rid": fmt(local(rid.dt)) if rid else fmt(s)})
    return out


def master(cal):
    evs = [e for e in cal.walk("VEVENT")]
    return next((e for e in evs if "RECURRENCE-ID" not in e), evs[0])


def alert_of(ev):
    al = ev.walk("VALARM")
    if not al:
        return ""
    if len(al) > 1 or "TRIGGER" not in al[0]:
        return "custom"
    t = al[0]["TRIGGER"].dt
    if not isinstance(t, timedelta):
        return "custom"
    m = str(int(-t.total_seconds() // 60))
    return m if m in ("0", "15", "60", "120", "1440", "10080") else "custom"


def repeat_of(ev):
    r = ev.get("RRULE")
    if not r:
        return "", ""
    if isinstance(r, list):
        return "custom", ""
    if set(r) - {"FREQ", "INTERVAL", "UNTIL", "WKST"}:
        return "custom", ""
    f, i = r["FREQ"][0], int((r.get("INTERVAL") or [1])[0])
    name = next((k for k, v in REPEATS.items() if v == (f, i)), "custom")
    u = r.get("UNTIL")
    return name, (fmt(local(u[0]))[:10] if u else "")


def describe(text):
    cal = parse(text)
    ev = master(cal)
    s, e, allday = span(ev)
    rep, until = repeat_of(ev)
    return {"title": str(ev.get("SUMMARY", "")), "start": fmt(s), "end": fmt(e), "allday": allday,
            "where": str(ev.get("LOCATION", "")), "notes": str(ev.get("DESCRIPTION", "")),
            "repeat": rep, "until": until, "alert": alert_of(ev),
            "invite": "ATTENDEE" in ev, "exceptions": has_exceptions(cal)}


def has_exceptions(cal):
    return any("RECURRENCE-ID" in e or "EXDATE" in e for e in cal.walk("VEVENT"))


def _set(ev, key, val):
    ev.pop(key, None)
    if val not in (None, ""):
        ev.add(key, val)


def _times(f):
    if f["allday"]:
        s, e = date.fromisoformat(f["start"][:10]), date.fromisoformat(f["end"][:10])
        if e < s:
            raise ValueError("The end is before the start.")
        return s, e + timedelta(days=1)
    s, e = (datetime.fromisoformat(f[k]).replace(tzinfo=TZ) for k in ("start", "end"))
    if e < s:
        raise ValueError("The end is before the start.")
    return s, e


def _alarm(ev, minutes):
    ev.subcomponents = [c for c in ev.subcomponents if c.name != "VALARM"]
    if minutes != "":
        a = Alarm()
        a.add("ACTION", "DISPLAY")
        a.add("DESCRIPTION", str(ev.get("SUMMARY", "Reminder")))
        a.add("TRIGGER", timedelta(minutes=-int(minutes)))
        ev.add_component(a)


def _rule(f):
    if not f["repeat"]:
        return None
    freq, n = REPEATS[f["repeat"]]
    r = vRecur({"FREQ": [freq], "INTERVAL": [n]})
    if f.get("until"):
        d = date.fromisoformat(f["until"])
        r["UNTIL"] = [d if f["allday"] else
                      datetime.combine(d, time(23, 59, 59), TZ).astimezone(timezone.utc)]
    return r


def blank():
    cal = Calendar()
    cal.add("VERSION", "2.0")
    cal.add("PRODID", "-//Family Hub//EN")
    cal.add("CALSCALE", "GREGORIAN")
    return cal


def write(f, old=None):
    """Make a new event, or apply the form to an existing one and leave the rest alone."""
    s, e = _times(f)
    now = datetime.now(timezone.utc)
    if old:
        cal = Calendar.from_ical(old)
        ev, was = master(cal), describe(old)
    else:
        cal, ev, was = blank(), Event(), {}
        ev.add("UID", str(uuid.uuid4()).upper())
        ev.add("CREATED", now)
        cal.add_component(ev)
    moved = not old or any(was[k] != f[k] for k in ("start", "end", "allday"))
    rep = not old or (was["repeat"], was["until"]) != (f["repeat"], f.get("until", ""))
    if old and (moved or rep) and has_exceptions(cal):
        raise ValueError("Some of these repeats were changed or removed one by one, so the date, "
                         "time and repeat can only be changed in your phone's Calendar app.")
    _set(ev, "SUMMARY", f["title"])
    _set(ev, "LOCATION", f["where"])
    _set(ev, "DESCRIPTION", f["notes"])
    if moved:
        ev.pop("DURATION", None)
        _set(ev, "DTSTART", s)
        _set(ev, "DTEND", e)
    if rep and f["repeat"] != "custom":
        _set(ev, "RRULE", _rule(f))
    if f["alert"] != "custom" and f["alert"] != was.get("alert", ""):
        _alarm(ev, f["alert"])
    seq = int(ev.get("SEQUENCE", 0)) + (1 if old else 0)
    _set(ev, "SEQUENCE", seq)
    _set(ev, "DTSTAMP", now)
    _set(ev, "LAST-MODIFIED", now)
    if not f["allday"] and not any(str(t.get("TZID")) == "Europe/London" for t in cal.walk("VTIMEZONE")):
        cal.subcomponents.insert(0, Timezone.from_ical(LONDON))
    return cal.to_ical().decode(), str(ev["UID"])


def drop_one(old, rid):
    """Remove a single occurrence from a repeating event."""
    cal = Calendar.from_ical(old)
    ev = master(cal)
    cal.subcomponents = [c for c in cal.subcomponents if not (
        c.name == "VEVENT" and "RECURRENCE-ID" in c and fmt(local(c["RECURRENCE-ID"].dt)) == rid)]
    st = ev["DTSTART"].dt
    if is_day(st):
        when = date.fromisoformat(rid[:10])
    else:
        when = datetime.fromisoformat(rid).replace(tzinfo=TZ)
        when = when.astimezone(st.tzinfo) if st.tzinfo else when.replace(tzinfo=None)
    ev.add("EXDATE", when)
    _set(ev, "SEQUENCE", int(ev.get("SEQUENCE", 0)) + 1)
    _set(ev, "DTSTAMP", datetime.now(timezone.utc))
    return cal.to_ical().decode()


def day_event(uid, title, day, notes="", yearly=False, alerts=()):
    """An all-day entry the app looks after itself (birthdays and renewals)."""
    cal, ev = blank(), Event()
    now = datetime.now(timezone.utc)
    ev.add("UID", uid)
    ev.add("DTSTAMP", now)
    ev.add("SUMMARY", title)
    ev.add("DTSTART", day)
    ev.add("DTEND", day + timedelta(days=1))
    ev.add("TRANSP", "TRANSPARENT")
    if notes:
        ev.add("DESCRIPTION", notes)
    if yearly:
        r = {"FREQ": ["YEARLY"]}
        if (day.month, day.day) == (2, 29):
            r.update({"BYMONTH": [2], "BYMONTHDAY": [-1]})
        ev.add("RRULE", vRecur(r))
    for days in alerts:
        a = Alarm()
        a.add("ACTION", "DISPLAY")
        a.add("DESCRIPTION", title)
        a.add("TRIGGER", timedelta(hours=9) - timedelta(days=days))   # 9am
        ev.add_component(a)
    cal.add_component(ev)
    return cal.to_ical().decode()
