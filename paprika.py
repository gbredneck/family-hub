"""One-way copy from Paprika. Nothing here ever writes to Paprika."""
import gzip
import io
import ipaddress
import json
import os
import socket
import time
import urllib.parse as up

import requests
from PIL import Image, ImageOps


class PaprikaError(Exception):
    pass


class Unreachable(PaprikaError):
    def __init__(self, why=""):
        super().__init__("Paprika has stopped answering for now. The Hub will carry on by itself "
                         "in about 10 minutes.")
        self.why = why


class Paprika:
    def __init__(self, base, email, password, token=""):
        self.base, self.email, self.password, self.token = base.rstrip("/"), email, password, token
        self.s = requests.Session()     # one connection, reused

    def login(self):
        try:
            r = self.s.post(f"{self.base}/v1/account/login/", auth=(self.email, self.password),
                              data={"email": self.email, "password": self.password}, timeout=30)
            self.token = r.json()["result"]["token"]
        except requests.RequestException as e:
            raise Unreachable(type(e).__name__)
        except Exception:
            raise PaprikaError("Paprika didn't accept that email and password.")
        return self.token

    def get(self, path):
        if not self.token:
            self.login()
        for attempt in (0, 1):
            try:
                r = self.s.get(f"{self.base}/v2/sync/{path}/", timeout=30,
                                 headers={"Authorization": f"Bearer {self.token}"})
            except requests.RequestException as e:
                raise Unreachable(f"{path.split('/')[0]}: {type(e).__name__}")
            if r.status_code == 401 and not attempt:
                self.login()
                continue
            break
        body = r.content
        if body[:2] == b"\x1f\x8b":
            body = gzip.decompress(body)
        try:
            return json.loads(body)["result"]
        except Exception:
            raise PaprikaError(f"Paprika sent something unexpected ({r.status_code}).")

    def download(self, url):
        """Fetch a picture and shrink it. Returns (jpeg, "") or (None, why not)."""
        host = up.urlparse(url).hostname or "?"
        try:
            for _ in range(5):
                if not public(url):
                    return None, f"{host}: address not allowed"
                r = requests.get(url, timeout=30, allow_redirects=False,
                                 headers={"User-Agent": "Mozilla/5.0 (Family Hub)"})
                if r.is_redirect:
                    url = up.urljoin(url, r.headers["Location"])
                    continue
                break
        except requests.RequestException as e:
            return None, f"{host}: {type(e).__name__}"
        if r.status_code != 200:
            return None, f"{host}: answered {r.status_code}"
        jpeg = shrink(r.content)
        return (jpeg, "") if jpeg else (
            None, f"{host}: not a picture ({r.headers.get('Content-Type', '?')[:40]})")


def shrink(data):
    """Any picture in, a sensibly sized jpeg out (or None)."""
    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
        im.thumbnail((1000, 1000))
        out = io.BytesIO()
        im.save(out, "JPEG", quality=82)
        return out.getvalue()
    except Exception:
        return None


def public(url):
    """Only fetch pictures from the internet, never from inside the house."""
    p = up.urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        return False
    if os.environ.get("ALLOW_LOCAL_PHOTOS"):    # used by the tests
        return True
    try:
        return all(ipaddress.ip_address(i[4][0]).is_global
                   for i in socket.getaddrinfo(p.hostname, p.port or 443))
    except (OSError, ValueError):
        return False


def pause(seconds=0.5):
    time.sleep(seconds)        # Paprika blocks anyone who asks too quickly
