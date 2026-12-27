"""Set a new password from the server: python people.py NAME"""
import getpass
import sys

from werkzeug.security import generate_password_hash

import app

if len(sys.argv) != 2:
    sys.exit("Usage: python people.py NAME")
with app.db() as c:
    p = c.execute("SELECT * FROM person WHERE name=? COLLATE NOCASE", (sys.argv[1],)).fetchone()
    if not p:
        sys.exit("No one here by that name.")
    pw = getpass.getpass(f"New password for {p['name']}: ")
    if len(pw) < 8:
        sys.exit("Use at least 8 characters.")
    c.execute("UPDATE person SET pw=?, ver=ver+1 WHERE id=?", (generate_password_hash(pw), p["id"]))
print("Done. They'll need to sign in again.")
