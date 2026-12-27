"""Family Hub: shared calendar, meals, birthdays and insurance renewals."""
import html
import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path

import requests
from flask import Flask, abort, g, jsonify, request, send_file, session
from werkzeug.security import check_password_hash, generate_password_hash

import dav
import ics
from paprika import Paprika, PaprikaError, Unreachable, pause

DATA = Path(os.environ.get("DATA_DIR", "/data"))
CALDAV = os.environ.get("CALDAV_URL", "https://caldav.icloud.com/")
PAPRIKA = os.environ.get("PAPRIKA_URL", "https://www.paprikaapp.com/api")
BIN_SENSOR = "sensor.bins_schedule"
VERSION = "14"
POLICY_KINDS = ["Car", "Home", "Pet", "Travel", "Other"]
MEALS = {0: "Breakfast", 1: "Lunch", 2: "Dinner", 3: "Snacks"}
for d in ("docs", "photos"):
    (DATA / d).mkdir(parents=True, exist_ok=True)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
log = logging.getLogger("hub")

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config.update(MAX_CONTENT_LENGTH=25 * 1024 * 1024, SESSION_COOKIE_SAMESITE="Lax",
                  SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_NAME="familyhub",
                  PERMANENT_SESSION_LIFETIME=timedelta(days=180))
keyfile = DATA / "secret.key"
if not keyfile.exists():
    keyfile.write_text(secrets.token_hex(32))
    keyfile.chmod(0o600)
app.secret_key = keyfile.read_text().strip()

SCHEMA = """
CREATE TABLE IF NOT EXISTS person(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE,
  pw TEXT, ver INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS setting(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS calobj(url TEXT PRIMARY KEY, cal TEXT, etag TEXT, ics TEXT);
CREATE TABLE IF NOT EXISTS feed(id INTEGER PRIMARY KEY, name TEXT, url TEXT, colour TEXT,
  ics TEXT DEFAULT '', error TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS special(id INTEGER PRIMARY KEY, kind TEXT, name TEXT, month INTEGER,
  day INTEGER, year INTEGER, note TEXT DEFAULT '', remind INTEGER DEFAULT 7, sig TEXT DEFAULT '',
  card INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS policy(id INTEGER PRIMARY KEY, chain INTEGER, closed INTEGER DEFAULT 0,
  kind TEXT, name TEXT, insurer TEXT, number TEXT, cover TEXT, starts TEXT, renews TEXT,
  pence INTEGER, monthly INTEGER DEFAULT 0, auto INTEGER DEFAULT 0, excess TEXT, phone TEXT,
  web TEXT, people TEXT, notes TEXT, remind INTEGER DEFAULT 28, sig TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS doc(id INTEGER PRIMARY KEY, policy INTEGER, name TEXT, file TEXT);
CREATE TABLE IF NOT EXISTS written(uid TEXT PRIMARY KEY, url TEXT);
CREATE TABLE IF NOT EXISTS recipe(uid TEXT PRIMARY KEY, hash TEXT, name TEXT, data TEXT,
  photo TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS meal(uid TEXT PRIMARY KEY, day TEXT, type INTEGER, name TEXT,
  recipe TEXT, pos INTEGER, slot TEXT);
CREATE TABLE IF NOT EXISTS shop(uid TEXT PRIMARY KEY, name TEXT, src TEXT, aisle TEXT,
  done INTEGER DEFAULT 0, gone INTEGER DEFAULT 0, by TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS bin(day TEXT, name TEXT, PRIMARY KEY(day, name));
CREATE TABLE IF NOT EXISTS plan(id INTEGER PRIMARY KEY, day TEXT, type INTEGER, name TEXT, recipe TEXT);
"""


@contextmanager
def db():
    c = sqlite3.connect(DATA / "family.db", timeout=20)
    c.row_factory = sqlite3.Row
    try:
        with c:
            yield c
    finally:
        c.close()


with db() as c:
    c.execute("PRAGMA journal_mode=WAL")
    c.executescript(SCHEMA)
    if "card" not in {r[1] for r in c.execute("PRAGMA table_info(special)")}:
        c.execute("ALTER TABLE special ADD COLUMN card INTEGER DEFAULT 0")
    if "tries" not in {r["name"] for r in c.execute("PRAGMA table_info(recipe)")}:     # from v1
        c.execute("ALTER TABLE recipe ADD COLUMN tries INTEGER DEFAULT 0")
        c.execute("ALTER TABLE recipe ADD COLUMN pkey TEXT DEFAULT ''")
(DATA / "family.db").chmod(0o600)


def get(k, default=None):
    with db() as c:
        r = c.execute("SELECT v FROM setting WHERE k=?", (k,)).fetchone()
    return json.loads(r["v"]) if r else default


def put(k, v):
    with db() as c:
        c.execute("INSERT INTO setting VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
                  (k, json.dumps(v)))


def rows(sql, *a):
    with db() as c:
        return [dict(r) for r in c.execute(sql, a)]


class Bad(Exception):
    def __init__(self, msg, code=400):
        self.msg, self.code = msg, code


@app.errorhandler(Bad)
def _bad(e):
    return jsonify(error=e.msg), e.code


@app.errorhandler(413)
def _big(e):
    return jsonify(error="That file is over 25 MB."), 413


@app.errorhandler(Exception)
def _boom(e):
    if hasattr(e, "code") and isinstance(e.code, int):
        return jsonify(error="Not found." if e.code == 404 else "That didn't work."), e.code
    if isinstance(e, (dav.DavError, PaprikaError)):
        return jsonify(error=str(e)), 502
    log.exception("Unexpected error")
    return jsonify(error="Something went wrong. The log on the server has the details."), 500


# ---------- signing in ----------
OPEN = {"home", "worker_js", "static", "manifest", "state", "login", "setup", "health"}
fails = {}


@app.before_request
def guard():
    g.me = None
    if session.get("id"):
        r = rows("SELECT * FROM person WHERE id=? AND ver=?", session["id"], session.get("ver"))
        g.me = r[0] if r else None
    if request.method not in ("GET", "HEAD") and request.headers.get("X-Hub") != "1":
        abort(403)                  # stops other websites posting here
    if not g.me and request.endpoint not in OPEN:
        raise Bad("Please sign in.", 401)


@app.after_request
def headers(r):
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["X-Frame-Options"] = "SAMEORIGIN"
    r.headers["Referrer-Policy"] = "no-referrer"
    r.headers.setdefault("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                         "script-src 'self'; object-src 'none'; base-uri 'none'")
    if request.path.startswith("/api") or request.path == "/":
        r.headers["Cache-Control"] = "no-store"
    return r


def body():
    b = request.get_json(silent=True)
    if not isinstance(b, dict):
        raise Bad("That didn't come through properly.")
    return b


def text(b, k, label=None, most=4000):
    v = str(b.get(k) or "").strip()[:most]
    if label and not v:
        raise Bad(f"{label} is needed.")
    return v


def whole(b, k, lo, hi, default):
    try:
        return min(hi, max(lo, int(b.get(k, default))))
    except (TypeError, ValueError):
        return default


def day(b, k, label=None):
    v = text(b, k, label)
    try:
        return date.fromisoformat(v).isoformat() if v else ""
    except ValueError:
        raise Bad("That date isn't valid.")


def sign_in(p):
    session.clear()
    session.permanent = True
    session.update(id=p["id"], ver=p["ver"])


@app.get("/")
def home():
    page = (Path(app.static_folder) / "index.html").read_text()
    return page.replace("{{HUB}}", html.escape(hub_name()))


def hub_name():
    return get("hub_name") or os.environ.get("HUB_NAME") or "Family Hub"


@app.get("/sw.js")
def worker_js():
    res = send_file("static/sw.js", mimetype="text/javascript")
    res.headers["Cache-Control"] = "no-cache"
    return res


@app.get("/manifest.json")
def manifest():
    return jsonify(name=hub_name(), short_name="Our Hub", start_url="/", display="standalone",
                   background_color="#0d2a48", theme_color="#0d2a48",
                   icons=[{"src": "/static/icon.png", "sizes": "512x512", "type": "image/png"}])


@app.get("/health")
def health():
    return "ok"


@app.get("/api/state")
def state():
    people = rows("SELECT name FROM person ORDER BY id")
    if not g.me:
        return jsonify(me=None, setup=not people, hub=hub_name())
    return jsonify(me=g.me["name"], setup=False, hub=hub_name(), macros=bool(EXTRA["macros"]), people=[p["name"] for p in people],
                   icloud=bool(get("icloud")), paprika=bool(get("paprika")), kinds=POLICY_KINDS)


@app.post("/api/setup")
def setup():
    b = body()
    ppl = [(text(p, "name", "A name", 40), str(p.get("password") or "")) for p in b["people"]
           if isinstance(p, dict) and (p.get("name") or "").strip()]
    if not ppl:
        raise Bad("Add at least one person.")
    if len({n.lower() for n, _ in ppl}) != len(ppl):
        raise Bad("Those names are the same.")
    if any(len(pw) < 8 for _, pw in ppl):
        raise Bad("Each password needs at least 8 characters.")
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        if c.execute("SELECT 1 FROM person").fetchone():
            raise Bad("This has already been set up.", 403)
        for n, pw in ppl:
            c.execute("INSERT INTO person(name,pw) VALUES(?,?)", (n, generate_password_hash(pw)))
    if text(b, "hub"):
        put("hub_name", text(b, "hub", most=40))
    sign_in(rows("SELECT * FROM person ORDER BY id LIMIT 1")[0])
    return jsonify(ok=True)


@app.post("/api/login")
def login():
    b = body()
    name = text(b, "name").lower()
    n, until = fails.get(name, (0, 0))
    if until > time.time():
        raise Bad("Too many tries. Wait a minute and try again.", 429)
    r = rows("SELECT * FROM person WHERE name=?", name)
    if not r or not check_password_hash(r[0]["pw"], str(b.get("password") or "")):
        if len(fails) > 500:
            fails.clear()
        fails[name] = (n + 1, time.time() + 60 if (n + 1) % 5 == 0 else 0)
        raise Bad("That name and password don't match.", 401)
    fails.pop(name, None)
    sign_in(r[0])
    return jsonify(ok=True)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.post("/api/password")
def password():
    b = body()
    if not check_password_hash(g.me["pw"], str(b.get("old") or "")):
        raise Bad("Your current password isn't right.")
    new = str(b.get("new") or "")
    if len(new) < 8:
        raise Bad("Use at least 8 characters.")
    with db() as c:
        c.execute("UPDATE person SET pw=?, ver=ver+1 WHERE id=?",
                  (generate_password_hash(new), g.me["id"]))
    sign_in(rows("SELECT * FROM person WHERE id=?", g.me["id"])[0])
    return jsonify(ok=True)


# ---------- calendar ----------
cal_lock, pap_lock = threading.RLock(), threading.Lock()


def client():
    s = get("icloud")
    return dav.Dav(CALDAV, s["user"], s["password"]) if s else None


def chosen():
    s = get("icloud") or {}
    return [c for c in s.get("calendars", []) if c["url"] in s.get("use", [])]


def main_cal():
    return (get("icloud") or {}).get("main") or ""


def sync_calendars():
    cl = client()
    if not cl:
        return
    with cal_lock:
        try:
            a, z = dav.window()
            cals = chosen()
            for cal in cals:
                tags = cl.etags(cal["url"], a, z)
                have = {r["url"]: r["etag"] for r in
                        rows("SELECT url,etag FROM calobj WHERE cal=?", cal["url"])}
                need = [u for u, e in tags.items() if have.get(u) != e]
                got = list(cl.fetch(cal["url"], need)) if need else []
                with db() as c:
                    for u in set(have) - set(tags):
                        c.execute("DELETE FROM calobj WHERE url=?", (u,))
                    for u, e, t in got:
                        c.execute("INSERT OR REPLACE INTO calobj VALUES(?,?,?,?)",
                                  (u, cal["url"], e, t))
            keep = [c["url"] for c in cals]
            with db() as c:
                c.execute(f"DELETE FROM calobj WHERE cal NOT IN ({','.join('?' * len(keep))})", keep)
            put("cal_status", {"ok": True, "at": int(time.time())})
        except dav.DavError as e:
            log.info("Calendar sync: %s", e)
            put("cal_status", {"ok": False, "at": int(time.time()), "error": str(e)})
            return
        write_own(cl)


def own_entries():
    """What birthdays and renewals should look like in the family calendar."""
    out = {}
    for s in rows("SELECT * FROM special"):
        d = date(s["year"] or 2024, s["month"], s["day"])
        out[f"familyhub-date-{s['id']}"] = dict(
            title=special_title(s), day=d, notes=s["note"], yearly=True,
            alerts=sorted({0, s["remind"]}))
    for p in rows("SELECT * FROM policy WHERE closed=0 AND renews<>''"):
        d = date.fromisoformat(p["renews"])
        who = f"{p['name']} ({p['insurer']})" if p["insurer"] else p["name"]
        out[f"familyhub-renewal-{p['id']}"] = dict(
            title=f"{p['kind']} insurance renews: {who}", day=d, alerts=[0])
        if p["remind"]:
            out[f"familyhub-quotes-{p['id']}"] = dict(
                title=f"Get {p['kind'].lower()} insurance quotes: {who}",
                day=d - timedelta(days=p["remind"]), alerts=[0],
                notes=f"Renews on {d.day} {d:%B %Y}.")
    return out


def write_own(cl=None):
    """Add, change or remove our own entries so the calendar matches."""
    cl = cl or client()
    main = main_cal()
    if not cl or not main:
        return
    with cal_lock:
        want = own_entries()
        done = {r["uid"]: r["url"] for r in rows("SELECT * FROM written")}
        sigs = get("sigs", {})
        try:
            for uid, e in want.items():
                url = f"{main}{uid}.ics"
                sig = hashlib.sha1((url + repr(sorted(e.items(), key=str))).encode()).hexdigest()
                if sigs.get(uid) == sig:
                    continue
                if done.get(uid) and done[uid] != url:
                    cl.delete(done[uid])
                cl.put(url, ics.day_event(uid, **e))
                with db() as c:
                    c.execute("INSERT OR REPLACE INTO written VALUES(?,?)", (uid, url))
                sigs[uid] = sig
            for uid, url in done.items():
                if uid not in want:
                    cl.delete(url)
                    sigs.pop(uid, None)
                    with db() as c:
                        c.execute("DELETE FROM written WHERE uid=?", (uid,))
        except dav.DavError as e:
            log.info("Couldn't write birthdays or renewals yet, will retry: %s", e)
        finally:
            put("sigs", sigs)


def sync_feeds():
    for f in rows("SELECT * FROM feed"):
        try:
            r = requests.get(f["url"], timeout=40)
            r.raise_for_status()
            if b"BEGIN:VCALENDAR" not in r.content[:2000]:
                raise ValueError
            t, err = r.content.decode("utf-8", "replace"), ""
            ics.parse(t)
        except Exception:
            t, err = f["ics"], "Couldn't read this calendar last time."
        with db() as c:
            c.execute("UPDATE feed SET ics=?, error=? WHERE id=?", (t, err, f["id"]))


def read_bins(url, token, entity):
    """Collection dates from a Home Assistant calendar, or a sensor with a list called items."""
    cal, t = entity.startswith("calendar."), date.today()
    path = f"calendars/{entity}" if cal else f"states/{entity}"
    when = {"start": f"{t}T00:00:00Z", "end": f"{t + timedelta(days=120)}T00:00:00Z"} if cal else None
    try:
        r = requests.get(f"{url}/api/{path}", params=when, timeout=20, allow_redirects=False,
                         headers={"Authorization": f"Bearer {token}"})
    except (requests.RequestException, UnicodeError):
        raise Bad("Couldn't reach Home Assistant at that address.")
    if r.status_code in (401, 403):
        raise Bad("Home Assistant didn't accept that token.")
    if r.status_code in (400, 404):
        raise Bad(f"Home Assistant answered, but it has no {entity}.")
    try:
        r.raise_for_status()
        if cal:
            items = [((i["start"].get("date") or i["start"]["dateTime"])[:10], i["summary"]) for i in r.json()]
        else:
            items = [(i["date"][:10], i["name"]) for i in r.json()["attributes"]["items"]]
        out = [(date.fromisoformat(d).isoformat(), str(n)[:80]) for d, n in items if n]
    except Exception:
        out = []
    if not out:
        raise Bad("Home Assistant has no bin dates at the moment.")
    return out


def save_bins(items):
    t = date.today()
    with db() as c:
        c.execute("DELETE FROM bin WHERE day>=? OR day<?",
                  (t.isoformat(), (t - timedelta(days=400)).isoformat()))
        c.executemany("INSERT OR IGNORE INTO bin VALUES(?,?)", items)
    put("bin_status", {"ok": True, "at": int(time.time())})


def sync_bins():
    s = get("ha")
    if not s:
        return
    try:
        save_bins(read_bins(s["url"], s["token"], s.get("entity") or BIN_SENSOR))
    except Bad as e:
        log.info("Bins: %s", e.msg)
        put("bin_status", {"ok": False, "at": int(time.time()), "error": e.msg})


def later(fn):
    threading.Thread(target=fn, daemon=True).start()


def special_title(s):
    return f"{s['name']}'s birthday" if s["kind"] == "birthday" else (
        s["name"] if "anniversary" in s["name"].lower() else f"{s['name']} anniversary")


def on_year(s, y):
    try:
        return date(y, s["month"], s["day"])
    except ValueError:
        return date(y, 2, 28)


def upcoming(s, today=None):
    today = today or date.today()
    d = on_year(s, today.year)
    return d if d >= today else on_year(s, today.year + 1)


def events_between(a, z):
    """a and z are dates; z is not included."""
    out = []
    for cal in chosen():
        for o in rows("SELECT url,ics FROM calobj WHERE cal=?", cal["url"]):
            try:
                evs = ics.expand(o["ics"], a, z)
            except Exception:
                log.info("Skipped an event that couldn't be read")
                continue
            for e in evs:
                if not e["uid"].startswith("familyhub-"):
                    out.append(dict(e, url=o["url"], cal=cal["name"], colour=cal["colour"],
                                    edit=cal["write"]))
    for f in rows("SELECT * FROM feed WHERE ics<>''"):
        try:
            evs = ics.expand(f["ics"], a, z)
        except Exception:
            continue
        out += [dict(e, cal=f["name"], colour=f["colour"], edit=False) for e in evs]
    for s in rows("SELECT * FROM special"):
        for y in range(a.year, z.year + 1):
            d = on_year(s, y)
            if a <= d < z and not (s["year"] and y < s["year"]):
                n = y - s["year"] if s["year"] else 0
                extra = f" ({n})" if n > 0 else ""
                out.append(dict(title=special_title(s) + extra, start=d.isoformat(),
                                end=d.isoformat(), allday=True, kind="special", id=s["id"],
                                where="", notes=s["note"], cal="Birthdays and anniversaries"))
    for p in rows("SELECT * FROM policy WHERE closed=0 AND renews<>''"):
        d = date.fromisoformat(p["renews"])
        for when, t in ((d, f"{p['kind']} insurance renews: {p['name']}"),
                        (d - timedelta(days=p["remind"]) if p["remind"] else None,
                         f"Get {p['kind'].lower()} insurance quotes: {p['name']}")):
            if when and a <= when < z:
                out.append(dict(title=t, start=when.isoformat(), end=when.isoformat(), allday=True,
                                kind="policy", id=p["id"], where="", notes="", cal="Insurance"))
    bins = {}
    for b in rows("SELECT * FROM bin WHERE day>=? AND day<? ORDER BY day, rowid", a.isoformat(), z.isoformat()):
        bins.setdefault(b["day"], []).append(b["name"])
    for d, names in bins.items():
        out.append(dict(title="Bins: " + ", ".join(n[:1].lower() + n[1:] for n in names), start=d, end=d,
                        allday=True, kind="bins", where="", notes="", cal="Bin collections"))
    return sorted(out, key=lambda e: (e["start"][:10], not e["allday"], e["start"], e["title"]))


@app.get("/api/events")
def events():
    try:
        a = date.fromisoformat(request.args["from"])
        z = date.fromisoformat(request.args["to"])
    except (KeyError, ValueError):
        raise Bad("Those dates aren't valid.")
    if not 0 < (z - a).days <= 400:
        raise Bad("Those dates are too far apart.")
    return jsonify(events=events_between(a, z), status=get("cal_status"))


def find_event(url):
    r = rows("SELECT * FROM calobj WHERE url=?", str(url or ""))
    if not r:
        raise Bad("That event is no longer there. Refresh and try again.", 404)
    cal = next((c for c in chosen() if c["url"] == r[0]["cal"]), None)
    if not cal or not cal["write"]:
        raise Bad("That calendar can't be changed from here.")
    return r[0]


def event_form(b):
    f = {k: text(b, k) for k in ("start", "end", "where", "notes", "repeat", "until", "alert")}
    f["title"], f["allday"] = text(b, "title", "A title", 300), bool(b.get("allday"))
    if f["repeat"] and f["repeat"] not in ics.REPEATS and f["repeat"] != "custom":
        raise Bad("Pick how often it repeats.")
    if f["alert"] not in ("", "custom", "0", "15", "60", "120", "1440", "10080"):
        raise Bad("Pick when to be reminded.")
    return f


def save_event(f, old=None):
    try:
        return ics.write(f, old)
    except ValueError as e:
        raise Bad(str(e) if "." in str(e) else "Check the dates and times.")


@app.get("/api/event")
def event_get():
    o = find_event(request.args.get("url"))
    return jsonify(ics.describe(o["ics"]))


@app.post("/api/events")
def event_add():
    b = body()
    f = event_form(b)
    if f["repeat"] == "custom" or f["alert"] == "custom":
        raise Bad("Pick a repeat and a reminder.")
    cl = client()
    cal = next((c for c in chosen() if c["url"] == (b.get("cal") or main_cal())), None)
    if not cl or not cal or not cal["write"]:
        raise Bad("Connect the family calendar in Settings first.")
    t, uid = save_event(f)
    url = f"{cal['url']}{uid}.ics"
    with cal_lock:
        tag = cl.put(url, t, new=True)
        with db() as c:
            c.execute("INSERT OR REPLACE INTO calobj VALUES(?,?,?,?)", (url, cal["url"], tag, t))
    return jsonify(ok=True)


@app.put("/api/events")
def event_edit():
    b = body()
    change(b, lambda o: save_event(event_form(b), o["ics"])[0])
    return jsonify(ok=True)


@app.delete("/api/events")
def event_delete():
    b = body()
    if b.get("only"):
        change(b, lambda o: ics.drop_one(o["ics"], text(b, "only")))
    else:
        change(b, None)
    return jsonify(ok=True)


def change(b, make):
    with cal_lock:
        o = find_event(b.get("url"))
        if ics.describe(o["ics"])["invite"]:
            raise Bad("This one has invited guests, so change it in your phone's Calendar app.")
        t = make(o) if make else None
        cl = client()
        try:
            tag = cl.put(o["url"], t, o["etag"]) if t else cl.delete(o["url"], o["etag"])
        except dav.Conflict:
            sync_calendars()
            raise Bad("That event was changed on another device. It's been refreshed, so open it "
                      "again.", 409)
        with db() as c:
            if t:
                c.execute("UPDATE calobj SET ics=?, etag=? WHERE url=?", (t, tag, o["url"]))
            else:
                c.execute("DELETE FROM calobj WHERE url=?", (o["url"],))


# ---------- birthdays and anniversaries ----------
def special_out(s):
    d = upcoming(s)
    return dict({k: s[k] for k in ("id", "kind", "name", "month", "day", "year", "note", "remind")},
                title=special_title(s), next=d.isoformat(), days=(d - date.today()).days,
                card=s["card"] == d.year,
                turning=d.year - s["year"] if s["year"] else None)


@app.get("/api/specials")
def specials():
    return jsonify(sorted(map(special_out, rows("SELECT * FROM special")), key=lambda s: s["days"]))


@app.post("/api/specials")
@app.put("/api/specials/<int:i>")
def special_save(i=None):
    b = body()
    kind = "anniversary" if b.get("kind") == "anniversary" else "birthday"
    m, d = whole(b, "month", 1, 12, 1), whole(b, "day", 1, 31, 1)
    y = whole(b, "year", 0, date.today().year, 0) or None
    if y and y < 1800:
        raise Bad("Check the year.")
    try:
        date(y or 2024, m, d)
    except ValueError:
        raise Bad("That date doesn't exist.")
    v = (kind, text(b, "name", "A name", 120), m, d, y, text(b, "note"), whole(b, "remind", 0, 60, 7))
    with db() as c:
        if i:
            c.execute("UPDATE special SET kind=?,name=?,month=?,day=?,year=?,note=?,remind=? WHERE id=?",
                      v + (i,))
        else:
            c.execute("INSERT INTO special(kind,name,month,day,year,note,remind) VALUES(?,?,?,?,?,?,?)", v)
    later(write_own)
    return jsonify(ok=True)


@app.post("/api/specials/<int:i>/card")
def special_card(i):
    """Remembered against the coming date's year, so it clears itself for next year."""
    s = rows("SELECT * FROM special WHERE id=?", i)
    if not s:
        raise Bad("That date has been deleted.")
    with db() as c:
        c.execute("UPDATE special SET card=? WHERE id=?",
                  (upcoming(s[0]).year if body().get("on") else 0, i))
    return jsonify(ok=True)


@app.delete("/api/specials/<int:i>")
def special_delete(i):
    with db() as c:
        c.execute("DELETE FROM special WHERE id=?", (i,))
    later(write_own)
    return jsonify(ok=True)


# ---------- insurance ----------
FIELDS = ("kind", "name", "insurer", "number", "cover", "starts", "renews", "pence", "monthly",
          "auto", "excess", "phone", "web", "people", "notes", "remind")


def policy_out(p, docs, past):
    left = (date.fromisoformat(p["renews"]) - date.today()).days if p["renews"] else None
    return dict({k: p[k] for k in FIELDS}, id=p["id"], days=left,
                docs=[{"id": d["id"], "name": d["name"]} for d in docs if d["policy"] == p["id"]],
                past=[dict({k: q[k] for k in ("id", "insurer", "number", "starts", "renews", "pence")},
                           docs=[{"id": d["id"], "name": d["name"]} for d in docs
                                 if d["policy"] == q["id"]])
                      for q in past if q["chain"] == p["chain"]])


@app.get("/api/policies")
def policies():
    docs = rows("SELECT * FROM doc ORDER BY id")
    past = rows("SELECT * FROM policy WHERE closed=1 ORDER BY renews DESC, id DESC")
    live = rows("SELECT * FROM policy WHERE closed=0 ORDER BY renews='', renews, id")
    return jsonify([policy_out(p, docs, past) for p in live])


def policy_form(b):
    v = {k: text(b, k) for k in ("insurer", "number", "cover", "excess", "phone", "web",
                                 "people", "notes")}
    v["kind"] = b.get("kind") if b.get("kind") in POLICY_KINDS else "Other"
    v["name"] = text(b, "name", "What it covers", 120)
    v["starts"], v["renews"] = day(b, "starts"), day(b, "renews", "A renewal date")
    if v["starts"] and v["starts"] > v["renews"]:
        raise Bad("The start date is after the renewal date.")
    if v["web"] and not re.match(r"https?://", v["web"], re.I):
        v["web"] = "https://" + v["web"]
    raw = re.sub(r"[£,\s]", "", str(b.get("price") or ""))
    if raw and not re.fullmatch(r"\d{1,7}(\.\d{1,2})?", raw):
        raise Bad("The price should look like 412.50.")
    v["pence"] = round(float(raw) * 100) if raw else None
    v["monthly"], v["auto"] = int(bool(b.get("monthly"))), int(bool(b.get("auto")))
    v["remind"] = whole(b, "remind", 0, 120, 28)
    return v


def insert(c, v):
    cur = c.execute(f"INSERT INTO policy({','.join(v)}) VALUES({','.join('?' * len(v))})",
                    list(v.values()))
    return cur.lastrowid


@app.post("/api/policies")
def policy_add():
    v = policy_form(body())
    with db() as c:
        i = insert(c, v)
        c.execute("UPDATE policy SET chain=id WHERE id=?", (i,))
    later(write_own)
    return jsonify(id=i)


def live_policy(i):
    r = rows("SELECT * FROM policy WHERE id=? AND closed=0", i)
    if not r:
        raise Bad("That policy is no longer there.", 404)
    return r[0]


@app.put("/api/policies/<int:i>")
def policy_edit(i):
    live_policy(i)
    v = policy_form(body())
    with db() as c:
        c.execute(f"UPDATE policy SET {','.join(k + '=?' for k in v)} WHERE id=?", [*v.values(), i])
    later(write_own)
    return jsonify(id=i)


@app.post("/api/policies/<int:i>/renew")
def policy_renew(i):
    """Keep last year's details and start a new year."""
    old, v = live_policy(i), policy_form(body())
    if v["renews"] <= old["renews"]:
        raise Bad("The new renewal date should be later than the old one.")
    with db() as c:
        n = insert(c, dict(v, chain=old["chain"]))
        c.execute("UPDATE policy SET closed=1 WHERE id=?", (i,))
    later(write_own)
    return jsonify(id=n)


@app.delete("/api/policies/<int:i>")
def policy_delete(i):
    p = live_policy(i)
    files = rows("SELECT file FROM doc WHERE policy IN (SELECT id FROM policy WHERE chain=?)", p["chain"])
    with db() as c:
        c.execute("DELETE FROM doc WHERE policy IN (SELECT id FROM policy WHERE chain=?)", (p["chain"],))
        c.execute("DELETE FROM policy WHERE chain=?", (p["chain"],))
    for f in files:
        (DATA / "docs" / f["file"]).unlink(missing_ok=True)
    later(write_own)
    return jsonify(ok=True)


TYPES = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
         ".heic": "image/heic", ".docx": "application/octet-stream"}


@app.post("/api/policies/<int:i>/docs")
def doc_add(i):
    live_policy(i)
    f = request.files.get("file")
    name = re.sub(r'[\x00-\x1f/\\"]', "", (f.filename if f else "") or "")[-120:]
    ext = Path(name).suffix.lower()
    if ext not in TYPES:
        raise Bad("Use a PDF, a photo or a Word document.")
    stored = secrets.token_hex(12) + ext
    f.save(DATA / "docs" / stored)
    with db() as c:
        c.execute("INSERT INTO doc(policy,name,file) VALUES(?,?,?)", (i, name, stored))
    return jsonify(ok=True)


@app.get("/api/docs/<int:i>")
def doc_get(i):
    r = rows("SELECT * FROM doc WHERE id=?", i)
    if not r:
        abort(404)
    ext = Path(r[0]["file"]).suffix
    res = send_file(DATA / "docs" / r[0]["file"], mimetype=TYPES[ext], download_name=r[0]["name"],
                    as_attachment=ext in (".heic", ".docx"))
    res.headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'"
    return res


@app.delete("/api/docs/<int:i>")
def doc_delete(i):
    r = rows("SELECT * FROM doc WHERE id=?", i)
    if r:
        with db() as c:
            c.execute("DELETE FROM doc WHERE id=?", (i,))
        (DATA / "docs" / r[0]["file"]).unlink(missing_ok=True)
    return jsonify(ok=True)


# ---------- meals (from Paprika) ----------
def progress(**k):
    put("pap_status", dict(k, at=int(time.time())))


def sync_paprika(force=False):
    s = get("paprika")
    if not s or not pap_lock.acquire(blocking=False):
        return
    try:
        p = Paprika(PAPRIKA, s["email"], s["password"], s.get("token", ""))
        counts = p.get("status")
        waiting = rows("SELECT count(*) n FROM recipe WHERE hash LIKE 'export:%'")[0]["n"]
        if not force and counts == get("pap_counts") and not waiting:
            prev = get("pap_status") or {}
            if prev.get("ok"):
                recipe_photos(p)
                progress(ok=True)
                return
        try:
            slots = {t["uid"]: t["name"] for t in p.get("mealtypes") if t.get("uid") and t.get("name")}
        except Unreachable:
            raise
        except (PaprikaError, TypeError, AttributeError):
            slots = {}
        plan = [m for m in p.get("meals") if m.get("date") and not m.get("deleted")]
        with db() as c:
            c.execute("DELETE FROM meal")
            for m in plan:
                t = m.get("type") or 0
                c.execute("INSERT OR REPLACE INTO meal VALUES(?,?,?,?,?,?,?)",
                          (m["uid"], m["date"][:10], t, m.get("name") or "", m.get("recipe_uid"),
                           m.get("order_flag") or 0, slots.get(m.get("type_uid")) or MEALS.get(t, "Meal")))
        put("categories", {c["uid"]: c["name"] for c in p.get("categories") if not c.get("deleted")})
        index = {r["uid"]: r.get("hash", "") for r in p.get("recipes")}
        have = {r["uid"]: r["hash"] for r in rows("SELECT uid,hash FROM recipe")}
        # Recipes loaded from an export are complete bar small things like favourites,
        # so those are topped up a few at a time rather than all at once.
        from_file = [u for u in index if have.get(u, "").startswith("export:")]
        need = [u for u, h in index.items() if (have.get(u) != h or not h) and u not in set(from_file)]
        top_up = set(from_file[:40])
        need += [u for u in from_file if u in top_up]
        if index:       # an empty answer never wipes the copy we hold
            with db() as c:
                c.executemany("DELETE FROM recipe WHERE uid=?", [(u,) for u in set(have) - set(index)])
        missed = 0
        for n, u in enumerate(need):
            if n % 10 == 0:
                progress(busy=True, done=n, total=len(need))
            now = rows("SELECT hash FROM recipe WHERE uid=?", u)
            if now and now[0]["hash"].startswith("export:") and u not in top_up:
                continue            # an export was loaded while we were working
            try:
                one_recipe(p, u, index[u])
            except Unreachable:
                raise               # stop here, and carry on from this point next time
            except PaprikaError:
                missed += 1
                if missed > 5:
                    raise
            pause()
        recipe_photos(p, retry=force)
        if get("paprika"):
            put("paprika", dict(s, token=p.token))
        put("pap_counts", counts if not missed else None)
        progress(ok=True)
        log.info("Paprika: %d recipes, %d updated, %d meals", len(index), len(need) - missed, len(plan))
    except PaprikaError as e:
        log.info("Paprika sync: %s %s", e, getattr(e, "why", ""))
        progress(ok=False, error=str(e))
    except Exception:
        log.exception("Paprika sync")
        progress(ok=False, error="Paprika sent something this app didn't understand.")
    finally:
        pap_lock.release()


def one_recipe(p, uid, h):
    r = p.get(f"recipe/{uid}")
    with db() as c:
        c.execute("""INSERT INTO recipe(uid,hash,name,data) VALUES(?,?,?,?) ON CONFLICT(uid) DO UPDATE
                     SET hash=excluded.hash, name=excluded.name, data=excluded.data, tries=0""",
                  (uid, h, r.get("name") or "Untitled", json.dumps(r)))


def photo_marks(d):
    return [d.get(k) or "" for k in ("photo", "photo_hash", "photo_large", "image_url")]


def photo_key(uid, d):
    """Changes whenever the recipe is given a different photo in Paprika."""
    return hashlib.sha1("|".join([uid, *photo_marks(d)]).encode()).hexdigest()


def recipe_photos(p, retry=False):
    """Fetch any recipe picture we don't have yet, best version first."""
    todo = []
    for r in rows("SELECT * FROM recipe"):
        d = json.loads(r["data"])
        if not any(photo_marks(d)) and not d.get("photo_url") or d.get("in_trash"):
            continue
        key = photo_key(r["uid"], d)
        if r["pkey"] != key and (retry or r["tries"] < 3):
            todo.append((r, d, key))
    if not todo:
        return
    gallery = {}
    try:
        for g_ in sorted(p.get("photos"), key=lambda x: x.get("order_flag") or 0):
            if not g_.get("deleted"):
                gallery.setdefault(g_.get("recipe_uid"), g_["uid"])
    except Unreachable:
        raise
    except (PaprikaError, TypeError, KeyError, AttributeError):
        log.info("Paprika photos: no gallery list, using recipe photos")
    good, why = 0, {}
    for n, (r, d, key) in enumerate(todo):
        if n % 5 == 0:
            progress(busy=True, photos=True, done=n, total=len(todo))
        jpeg, reasons = None, []
        for kind in ("gallery", "recipe", "web"):
            try:
                if kind == "gallery":
                    if r["uid"] not in gallery:
                        continue
                    url = p.get(f"photo/{gallery[r['uid']]}").get("photo_url")
                elif kind == "recipe":      # these links expire, so always ask for a new one
                    url = p.get(f"recipe/{r['uid']}").get("photo_url")
                else:
                    url = d.get("image_url")
            except Unreachable:
                log.info("Paprika photos: %d saved before Paprika stopped answering", good)
                raise
            except (PaprikaError, AttributeError) as e:
                reasons.append(f"{kind}, {e}")
                continue
            if not url:
                reasons.append(f"{kind}, no link")
                continue
            jpeg, bad = p.download(url)
            if jpeg:
                break
            reasons.append(f"{kind}, {bad}")
            pause()
        with db() as c:
            if jpeg:
                (DATA / "photos" / f"{key}.jpg").write_bytes(jpeg)
                c.execute("UPDATE recipe SET photo=?, pkey=?, tries=0 WHERE uid=?",
                          (f"{key}.jpg", key, r["uid"]))
                good += 1
            else:
                c.execute("UPDATE recipe SET tries=tries+1 WHERE uid=?", (r["uid"],))
                w = "; ".join(reasons)
                why[w] = why.get(w, 0) + 1
        if jpeg and r["photo"] and r["photo"] != f"{key}.jpg":
            (DATA / "photos" / r["photo"]).unlink(missing_ok=True)
        pause(1)
    log.info("Paprika photos: %d saved, %d not found", good, len(todo) - good)
    for w, n in sorted(why.items(), key=lambda x: -x[1])[:5]:
        log.info("Paprika photos: %d x %s", n, w)


def cat_names(d, cats):
    """Category names for a recipe. Exports hold names, and Paprika's sync holds IDs."""
    return [cats.get(c, c) for c in d.get("categories") or []
            if c in cats or not re.fullmatch(r"[0-9A-Fa-f-]{32,}", c)]


def load_extras():
    """Macros, hidden duplicates and corrected names, worked out from the Paprika export."""
    try:
        x = json.loads((Path(__file__).parent / "extras.json").read_text())
    except (OSError, ValueError):
        x = {}
    return {k: x.get(k) or {} for k in ("macros", "hide", "names")}


EXTRA = load_extras()


def recipe_name(uid, name):
    """The corrected name, unless it has since been put right in Paprika."""
    return EXTRA["names"].get(uid, name) if name.strip().lower() == "next" else name


def hidden(uid, there):
    """A duplicate only stays hidden while the copy we kept still exists."""
    keep = EXTRA["hide"].get(uid)
    return keep is not None and (keep == "" or keep in there)


def recipe_brief(r, cats):
    d = json.loads(r["data"])
    name = recipe_name(r["uid"], r["name"])
    return {"uid": r["uid"], "name": name, "photo": bool(r["photo"]),
            "macros": EXTRA["macros"].get(r["uid"]), "cats": cat_names(d, cats), "rating": d.get("rating") or 0,
            "fav": bool(d.get("on_favorites")), "time": d.get("total_time") or d.get("cook_time") or "",
            "find": f"{name} {d.get('ingredients') or ''} {d.get('source') or ''}".lower()}


@app.get("/api/recipes")
def recipes():
    rs = [r for r in rows("SELECT * FROM recipe ORDER BY name COLLATE NOCASE")
          if not json.loads(r["data"]).get("in_trash")]
    there, cats = {r["uid"] for r in rs}, get("categories", {})
    rs = [r for r in rs if not hidden(r["uid"], there)]
    return jsonify(recipes=sorted((recipe_brief(r, cats) for r in rs), key=lambda r: r["name"].lower()), status=get("pap_status"))


@app.get("/api/recipes/<uid>")
def recipe(uid):
    r = rows("SELECT * FROM recipe WHERE uid=?", uid)
    if not r:
        raise Bad("That recipe hasn't been copied from Paprika yet.", 404)
    d, cats = json.loads(r[0]["data"]), get("categories", {})
    out = {k: d.get(k) or "" for k in ("name", "ingredients", "directions", "description", "notes",
           "servings", "prep_time", "cook_time", "total_time", "difficulty", "source", "source_url",
           "nutritional_info", "rating")}
    out["name"] = recipe_name(uid, r[0]["name"])
    return jsonify(dict(out, uid=uid, macros=EXTRA["macros"].get(uid), photo=bool(r[0]["photo"]),
                        categories=cat_names(d, cats)))


@app.get("/api/recipes/<uid>/photo")
def recipe_photo(uid):
    r = rows("SELECT photo FROM recipe WHERE uid=?", uid)
    if not r or not r[0]["photo"]:
        abort(404)
    res = send_file(DATA / "photos" / r[0]["photo"], mimetype="image/jpeg")
    res.headers["Cache-Control"] = "private, max-age=86400"
    return res


def meals_between(a, z):
    """Paprika's meal plan, plus meals planned here (which stay here)."""
    ms = rows("""SELECT m.*, r.photo<>'' AS pic, r.uid IS NOT NULL AS known, r.name AS rname FROM (
                   SELECT day,type,name,recipe,pos,slot,NULL AS own FROM meal UNION ALL
                   SELECT day,type,name,recipe,1000+id,NULL,id FROM plan) m
                 LEFT JOIN recipe r ON r.uid=m.recipe WHERE day>=? AND day<? ORDER BY day,type,pos""",
              a, z)
    return [{"day": m["day"], "slot": m["slot"] or MEALS.get(m["type"], "Meal"), "own": m["own"],
             "name": recipe_name(m["recipe"] or "", (m["own"] and m["rname"]) or m["name"]),
             "recipe": m["recipe"] if m["known"] else None, "photo": bool(m["pic"])} for m in ms]


@app.post("/api/plan")
def plan_add():
    b = body()
    d, uid, name = day(b, "day", "A day"), text(b, "recipe"), text(b, "name", None, 200)
    if uid:
        r = rows("SELECT name FROM recipe WHERE uid=?", uid)
        if not r:
            raise Bad("That recipe is no longer there.", 404)
        name = recipe_name(uid, r[0]["name"])
    if not name:
        raise Bad("Choose a recipe or type a meal.")
    with db() as c:
        c.execute("INSERT INTO plan(day,type,name,recipe) VALUES(?,?,?,?)",
                  (d, whole(b, "type", 0, 3, 2), name, uid or None))
    return jsonify(ok=True)


@app.delete("/api/plan/<int:i>")
def plan_delete(i):
    with db() as c:
        c.execute("DELETE FROM plan WHERE id=?", (i,))
    return jsonify(ok=True)


@app.get("/api/meals")
def meals():
    b = dict(request.args)
    return jsonify(meals_between(day(b, "from", "A date"), day(b, "to", "A date")))


# ---------- shopping list ----------
def shop_list():
    return rows("SELECT uid,name,src,aisle,done,by FROM shop WHERE gone=0 ORDER BY at, rowid")


@app.get("/api/shopping")
def shopping():
    return jsonify(shop_list())


@app.post("/api/shopping")
def shopping_sync():
    """Phones send what they changed, perhaps hours later, and get the whole list back.
    Every change can safely arrive twice."""
    ops = body().get("ops")
    if not isinstance(ops, list) or len(ops) > 1000:
        raise Bad("That didn't come through properly.")
    now = int(time.time())
    with db() as c:
        for o in ops:
            if not isinstance(o, dict) or not re.fullmatch(r"[0-9a-f-]{16,40}", str(o.get("uid"))):
                continue
            if o.get("do") == "add" and text(o, "name"):
                c.execute("INSERT OR IGNORE INTO shop(uid,name,src,aisle,by,at) VALUES(?,?,?,?,?,?)",
                          (o["uid"], text(o, "name", None, 200), text(o, "src", None, 200),
                           text(o, "aisle", None, 40), g.me["name"], now))
            elif o.get("do") == "tick":
                c.execute("UPDATE shop SET done=? WHERE uid=?", (int(bool(o.get("done"))), o["uid"]))
            elif o.get("do") == "remove":
                c.execute("UPDATE shop SET gone=1, at=? WHERE uid=?", (now, o["uid"]))
        c.execute("DELETE FROM shop WHERE gone=1 AND at<?", (now - 90 * 86400,))
    return jsonify(shop_list())


@app.post("/api/ingredients")
def ingredients():
    """Ingredient lines for one or more recipes, ready to choose from."""
    uids = [str(u) for u in (body().get("uids") or [])][:40]
    out = []
    for u in uids:
        r = rows("SELECT name,data FROM recipe WHERE uid=?", u)
        if r:
            out.append({"uid": u, "name": recipe_name(u, r[0]["name"]),
                        "lines": (json.loads(r[0]["data"]).get("ingredients") or "").split("\n")})
    return jsonify(out)


@app.get("/api/today")
def today():
    t = date.today()
    soon = [s for s in map(special_out, rows("SELECT * FROM special")) if s["days"] <= 45]
    docs, renew = [], []
    for p in rows("SELECT * FROM policy WHERE closed=0 AND renews<>''"):
        o = policy_out(p, docs, [])
        if o["days"] <= max(45, p["remind"]):
            renew.append({k: o[k] for k in ("id", "kind", "name", "insurer", "renews", "days")})
    return jsonify(today=t.isoformat(), events=events_between(t, t + timedelta(days=8)),
                   meals=meals_between(t.isoformat(), (t + timedelta(days=2)).isoformat()),
                   specials=sorted(soon, key=lambda s: s["days"]),
                   policies=sorted(renew, key=lambda p: p["days"]), status=get("cal_status"),
                   paprika=get("pap_status"))


# ---------- settings ----------
@app.put("/api/settings/name")
def rename_hub():
    put("hub_name", text(body(), "hub", "A name", 40))
    return jsonify(ok=True)


@app.post("/api/people")
def person_add():
    b = body()
    name, pw = text(b, "name", "A name", 40), str(b.get("password") or "")
    if len(pw) < 8:
        raise Bad("The password needs at least 8 characters.")
    try:
        with db() as c:             # a random start, so an old sign-in can never match a new person
            c.execute("INSERT INTO person(name,pw,ver) VALUES(?,?,?)",
                      (name, generate_password_hash(pw), secrets.randbelow(2 ** 40) + 2))
    except sqlite3.IntegrityError:
        raise Bad("Someone already has that name.")
    return jsonify(ok=True)


@app.delete("/api/people/<int:i>")
def person_delete(i):
    if i == g.me["id"]:
        raise Bad("You can't remove yourself.")
    with db() as c:
        c.execute("DELETE FROM person WHERE id=?", (i,))
    return jsonify(ok=True)


@app.get("/api/settings")
def settings():
    s, p = get("icloud") or {}, get("paprika") or {}
    return jsonify(icloud={k: s.get(k) for k in ("user", "calendars", "use", "main")} if s else None,
                   paprika=p.get("email"), cal_status=get("cal_status"), pap_status=get("pap_status"),
                   feeds=rows("SELECT id,name,colour,error FROM feed"),
                   people=rows("SELECT id,name FROM person ORDER BY id"), me=g.me["id"], hub=hub_name(),
                   version=VERSION, ha=(get("ha") or {}).get("url"), bin_status=get("bin_status"),
                   counts={"recipes": rows("SELECT count(*) n FROM recipe")[0]["n"],
                           "hidden": len([1 for r in rows("SELECT uid FROM recipe") if r["uid"] in EXTRA["hide"]])})


@app.post("/api/settings/icloud")
def set_icloud():
    b = body()
    user = text(b, "user", "Your Apple Account email")
    pw = re.sub(r"\s", "", str(b.get("password") or "")) or raise_(Bad("The app-specific password is needed."))
    cals = dav.Dav(CALDAV, user, pw).calendars()
    if not cals:
        raise Bad("Signed in, but there are no calendars on that account.")
    old = get("icloud") or {}
    urls = [c["url"] for c in cals]
    use = [u for u in old.get("use", []) if u in urls]
    put("icloud", {"user": user, "password": pw, "calendars": cals, "use": use,
                   "main": old.get("main") if old.get("main") in use else ""})
    later(sync_calendars)
    return jsonify(ok=True)


def raise_(e):
    raise e


@app.put("/api/settings/icloud")
def pick_calendars():
    b, s = body(), get("icloud")
    if not s:
        raise Bad("Connect iCloud first.")
    can = {c["url"]: c for c in s["calendars"]}
    main = b.get("main") if b.get("main") in can else ""
    if not main or not can[main]["write"]:
        raise Bad("Pick the family calendar that new events should go in.")
    use = [u for u in b.get("use") or [] if u in can]
    put("icloud", dict(s, use=use if main in use else use + [main], main=main))
    sync_calendars()
    return jsonify(status=get("cal_status"))


@app.delete("/api/settings/icloud")
def drop_icloud():
    with cal_lock, db() as c:
        c.execute("DELETE FROM setting WHERE k IN ('icloud','cal_status','sigs')")
        c.execute("DELETE FROM calobj")
        c.execute("DELETE FROM written")
    return jsonify(ok=True)


@app.post("/api/settings/paprika")
def set_paprika():
    b = body()
    email, pw = text(b, "email", "Your Paprika email"), str(b.get("password") or "")
    token = Paprika(PAPRIKA, email, pw).login()
    put("paprika", {"email": email, "password": pw, "token": token})
    progress(busy=True, done=0, total=0)
    later(lambda: sync_paprika(True))
    return jsonify(ok=True)


@app.delete("/api/settings/paprika")
def drop_paprika():
    with db() as c:
        c.execute("DELETE FROM setting WHERE k IN ('paprika','pap_status','pap_counts')")
    return jsonify(ok=True)


@app.post("/api/settings/ha")
def set_ha():
    b = body()
    url = text(b, "url", "The Home Assistant address").rstrip("/")
    if not re.fullmatch(r"https?://[^/\s?#@]+", url, re.I):
        raise Bad("The address should look like http://192.168.1.20:8123")
    token = re.sub(r"\s", "", text(b, "token", "The access token"))
    entity = text(b, "entity", "The calendar or sensor").lower()
    if not re.fullmatch(r"(calendar|sensor)\.[a-z0-9_]+", entity):
        raise Bad("That should start with calendar. or sensor.")
    save_bins(read_bins(url, token, entity))
    put("ha", {"url": url, "token": token, "entity": entity})
    return jsonify(ok=True)


@app.delete("/api/settings/ha")
def drop_ha():
    with db() as c:
        c.execute("DELETE FROM setting WHERE k IN ('ha','bin_status')")
        c.execute("DELETE FROM bin")
    return jsonify(ok=True)


@app.post("/api/settings/feeds")
def feed_add():
    b = body()
    url = re.sub(r"^webcals?://", "https://", text(b, "url", "The calendar link"), flags=re.I)
    if not re.match(r"https?://", url, re.I):
        raise Bad("The link should start with https:// or webcal://.")
    try:
        r = requests.get(url, timeout=40)
        r.raise_for_status()
        assert b"BEGIN:VCALENDAR" in r.content[:2000]
        t = r.content.decode("utf-8", "replace")
        ics.parse(t)
    except Exception:
        raise Bad("That link didn't open as a calendar. For Outlook, use the ICS link, not the HTML one.")
    col = b.get("colour") if re.fullmatch(r"#[0-9a-fA-F]{6}", str(b.get("colour"))) else "#7a6a9b"
    with db() as c:
        c.execute("INSERT INTO feed(name,url,colour,ics) VALUES(?,?,?,?)",
                  (text(b, "name", "A name", 60), url, col, t))
    return jsonify(ok=True)


@app.delete("/api/settings/feeds/<int:i>")
def feed_delete(i):
    with db() as c:
        c.execute("DELETE FROM feed WHERE id=?", (i,))
    return jsonify(ok=True)


@app.post("/api/sync")
def sync_now():
    later(lambda: sync_paprika(True))
    sync_feeds()
    sync_bins()
    sync_calendars()
    return jsonify(status=get("cal_status"))


def worker():
    n = 0
    while True:
        for every, fn in ((1, sync_calendars), (3, sync_feeds), (6, sync_bins), (6, sync_paprika)):
            if fn is sync_paprika and n % 2 == 0 and (get("pap_status") or {}).get("ok") is False:
                every = 1               # it failed last time, so try again sooner
            if n % every == 0:
                try:
                    fn()
                except Exception:
                    log.exception("Background sync")
        n += 1
        time.sleep(300)


if __name__ == "__main__":
    from waitress import serve
    later(worker)
    log.info("Family Hub is running")
    serve(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8080)), threads=8)
