"""Load recipes and photos from a Paprika export (.paprikarecipes) placed in the data folder.

Run: python import_paprika.py           Nothing in Paprika is touched, and it is safe to run again.
"""
import base64
import collections
import gzip
import json
import sys
import zipfile

import app
from paprika import shrink


def pictures(d):
    """Full-size photos first, then the thumbnail."""
    for p in sorted(d.get("photos") or [], key=lambda p: str(p.get("name") or "")):
        yield p.get("data")
    yield d.get("photo_data")


def main():
    files = sorted(app.DATA.glob("*.paprikarecipes"), key=lambda f: f.stat().st_mtime)
    if not files:
        sys.exit("No .paprikarecipes file in the data folder yet.")
    ours = app.rows("SELECT uid,name,data,photo FROM recipe")
    by_uid = {r["uid"].upper(): r for r in ours}
    print(f"Reading {files[-1].name}", flush=True)
    try:
        z = zipfile.ZipFile(files[-1])
    except zipfile.BadZipFile:
        sys.exit("That file isn't a complete Paprika export. Export it again in Paprika's own format.")
    n = collections.Counter()
    found = []
    for entry in z.namelist():
        if entry.lower().endswith(".paprikarecipe"):
            n["read"] += 1
            try:
                raw = z.read(entry)
                d = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
                assert d["uid"] and d["name"]
                found.append((entry, d["uid"]))
            except Exception:
                n["bad"] += 1
    known = {u.upper() for _, u in found}
    same = sum(u in known for u in by_uid)
    if ours and same < len(ours) / 2:
        sys.exit(f"Stopped, nothing changed: only {same} of the Hub's {len(ours)} recipes are in this "
                 "export, so it looks like a different Paprika account.")
    for i, (entry, uid) in enumerate(found, 1):
        raw = z.read(entry)
        d = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        photos = {"photos": d.pop("photos", None), "photo_data": d.pop("photo_data", None)}
        r = by_uid.get(uid.upper())
        if not r:
            data = json.dumps(d)
            with app.db() as c:         # leaves it alone if the sync has just added it
                c.execute("INSERT OR IGNORE INTO recipe(uid,hash,name,data) VALUES(?,?,?,?)",
                          (uid, "export:" + (d.get("hash") or ""), d["name"], data))
            r = app.rows("SELECT uid,name,data,photo FROM recipe WHERE uid=?", uid)[0]
            n["added"] += 1
        d = photos
        jpeg = None
        for b64 in pictures(d):
            if b64:
                try:
                    jpeg = shrink(base64.b64decode(b64))
                except Exception:
                    jpeg = None
                if jpeg:
                    break
        if not jpeg:
            n["none"] += 1
            continue
        key = app.photo_key(r["uid"], json.loads(r["data"]))
        (app.DATA / "photos" / f"{key}.jpg").write_bytes(jpeg)
        with app.db() as c:
            c.execute("UPDATE recipe SET photo=?, pkey=?, tries=0 WHERE uid=?", (f"{key}.jpg", key, r["uid"]))
        if r["photo"] and r["photo"] != f"{key}.jpg":
            (app.DATA / "photos" / r["photo"]).unlink(missing_ok=True)
        n["saved"] += 1
        if i % 100 == 0:
            print(f"  {i} done", flush=True)
    print(f"Recipes in the export: {n['read']}")
    print(f"Recipes added:         {n['added']}")
    print(f"Photos saved:          {n['saved']}")
    print(f"No photo in Paprika:   {n['none']}")
    print(f"Recipes in the Hub:    {app.rows('SELECT count(*) n FROM recipe')[0]['n']}")
    if n["bad"]:
        print(f"Couldn't be read:      {n['bad']}")


if __name__ == "__main__":
    main()
