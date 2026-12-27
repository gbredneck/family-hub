"""A small CalDAV client: enough to read and write iCloud calendars."""
import re
import urllib.parse as up
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from xml.sax.saxutils import escape

import requests

D, C = "{DAV:}", "{urn:ietf:params:xml:ns:caldav}"
NS = ('xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" '
      'xmlns:a="http://apple.com/ns/ical/"')


class DavError(Exception):
    pass


class Conflict(DavError):
    pass


class Dav:
    def __init__(self, base, user, password):
        self.base = base.rstrip("/") + "/"
        self.host = up.urlparse(self.base).hostname
        self.s = requests.Session()
        self.auth = (user, password)

    def _allowed(self, url):
        p = up.urlparse(url)
        b = up.urlparse(self.base)
        if p.scheme != b.scheme:
            return False
        return p.hostname == self.host or (
            self.host.endswith("icloud.com") and p.hostname.endswith(".icloud.com"))

    def req(self, method, url, body=None, headers=None, ok=(200, 201, 204, 207)):
        for _ in range(4):
            if not self._allowed(url):      # never send the password anywhere else
                raise DavError("The calendar server pointed to an unexpected address.")
            h = {"User-Agent": "FamilyHub/1.0"}
            if body is not None:
                h["Content-Type"] = "application/xml; charset=utf-8"
            h.update(headers or {})
            try:
                r = self.s.request(method, url, auth=self.auth, headers=h, timeout=40,
                                   data=body.encode() if body is not None else None,
                                   allow_redirects=False)
            except requests.RequestException:
                raise DavError("Couldn't reach the calendar server.")
            if r.status_code in (301, 302, 307, 308) and r.headers.get("Location"):
                url = up.urljoin(url, r.headers["Location"])
                continue
            break
        if r.status_code in (401, 403) and method == "PROPFIND":
            raise DavError("Apple didn't accept that sign-in. Use your Apple Account email and an "
                           "app-specific password, not your normal password.")
        if r.status_code == 412:
            raise Conflict("That event was changed somewhere else.")
        if r.status_code not in ok:
            raise DavError(f"The calendar server refused the request ({r.status_code}).")
        return r, url

    def multi(self, method, url, body, depth):
        r, url = self.req(method, url, body, {"Depth": str(depth)}, ok=(207,))
        out = []
        for resp in ET.fromstring(r.content).iter(D + "response"):
            href = resp.findtext(D + "href") or ""
            props = {}
            for ps in resp.findall(D + "propstat"):
                if " 200" in (ps.findtext(D + "status") or " 200"):
                    for p in ps.find(D + "prop"):
                        props[p.tag] = p
            out.append((up.urljoin(url, href.strip()), props))
        return out

    def _href(self, url, prop, tag):
        body = f'<d:propfind {NS}><d:prop><{prop}/></d:prop></d:propfind>'
        for u, props in self.multi("PROPFIND", url, body, 0):
            if tag in props and props[tag].find(D + "href") is not None:
                return up.urljoin(u, props[tag].find(D + "href").text.strip())
        raise DavError("Signed in, but couldn't find your calendars.")

    def calendars(self):
        me = self._href(self.base, "d:current-user-principal", D + "current-user-principal")
        home = self._href(me, "c:calendar-home-set", C + "calendar-home-set")
        body = (f'<d:propfind {NS}><d:prop><d:displayname/><d:resourcetype/><a:calendar-color/>'
                '<c:supported-calendar-component-set/><d:current-user-privilege-set/>'
                '</d:prop></d:propfind>')
        out = []
        for url, p in self.multi("PROPFIND", home, body, 1):
            rt = p.get(D + "resourcetype")
            if rt is None or rt.find(C + "calendar") is None:
                continue
            comps = p.get(C + "supported-calendar-component-set")
            if comps is not None and len(comps) and not any(
                    c.get("name") == "VEVENT" for c in comps):
                continue        # a reminders list
            priv = p.get(D + "current-user-privilege-set")
            can = True
            if priv is not None and len(priv):
                names = {x.tag for x in priv.iter()}
                can = bool(names & {D + "write", D + "write-content", D + "all"})
            name = p.get(D + "displayname")
            col = p.get("{http://apple.com/ns/ical/}calendar-color")
            m = re.match(r"#[0-9a-fA-F]{6}", (col.text or "") if col is not None else "")
            out.append({"url": url, "name": (name.text if name is not None else "") or "Calendar",
                        "colour": m.group(0) if m else "#3d7ea6", "write": can})
        return sorted(out, key=lambda c: c["name"].lower())

    def etags(self, cal, start, end):
        f = "%Y%m%dT%H%M%SZ"
        body = (f'<c:calendar-query {NS}><d:prop><d:getetag/></d:prop><c:filter>'
                '<c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">'
                f'<c:time-range start="{start.strftime(f)}" end="{end.strftime(f)}"/>'
                '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>')
        return {u: p[D + "getetag"].text for u, p in self.multi("REPORT", cal, body, 1)
                if D + "getetag" in p}

    def fetch(self, cal, urls):
        urls = list(urls)
        for i in range(0, len(urls), 40):
            hrefs = "".join(f"<d:href>{escape(up.urlparse(u).path)}</d:href>" for u in urls[i:i + 40])
            body = (f'<c:calendar-multiget {NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>'
                    f'{hrefs}</c:calendar-multiget>')
            for u, p in self.multi("REPORT", cal, body, 1):
                if C + "calendar-data" in p:
                    e = p.get(D + "getetag")
                    yield u, (e.text if e is not None else ""), p[C + "calendar-data"].text

    def put(self, url, ics, etag=None, new=False):
        h = {"Content-Type": "text/calendar; charset=utf-8"}
        if new:
            h["If-None-Match"] = "*"
        elif etag:
            h["If-Match"] = etag
        r, _ = self.req("PUT", url, ics, h)
        return r.headers.get("ETag", "")

    def delete(self, url, etag=None):
        self.req("DELETE", url, None, {"If-Match": etag} if etag else {},
                 ok=(200, 202, 204, 404, 410))


def window():
    now = datetime.now(timezone.utc)
    return now - timedelta(days=400), now + timedelta(days=800)
