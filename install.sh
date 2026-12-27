#!/bin/sh
# Installs Family Hub, or updates it. Safe to run again: your data is kept.
set -e
cd "$(dirname "$0")"
docker compose version >/dev/null 2>&1 || { echo "Docker Compose isn't available. Install Docker first."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Can't talk to Docker. Try: sudo sh install.sh"; exit 1; }
if [ ! -f .env ]; then
  uid=${SUDO_UID:-$(id -u)}; gid=${SUDO_GID:-$(id -g)}
  if [ "$uid" = 0 ]; then uid=1000; gid=1000; fi
  printf 'PUID=%s\nPGID=%s\nPORT=8192\n' "$uid" "$gid" > .env
fi
. ./.env
mkdir -p data
# Keeps your data and settings out of Git
if [ -d .git/info ] && ! grep -qx 'data/' .git/info/exclude 2>/dev/null; then printf 'data/\n.env\n' >> .git/info/exclude; fi
if [ "$(id -u)" = 0 ]; then chown -R "$PUID:$PGID" data; fi
docker compose up -d --build
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if docker exec family-hub python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8080/health', timeout=2)" >/dev/null 2>&1; then
    echo; echo "Family Hub is running. Open http://THIS-MACHINE:${PORT:-8192} in a browser,"
    echo "using this machine's name or IP address in place of THIS-MACHINE."; exit 0
  fi
  sleep 2
done
echo "It hasn't started. This is what it says:"; docker logs --tail 30 family-hub; exit 1
