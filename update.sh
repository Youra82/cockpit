#!/bin/bash
# Neuste Version holen und Server neu starten (Cron startet ihn innerhalb einer Minute wieder).
# config.json und data/ bleiben unangetastet.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
git pull --ff-only
.venv/bin/pip install -q -r requirements.txt
# Notaus-PIN (eigene PIN fuer den Notaus-Knopf, getrennt vom Login) anlegen, falls noch keine da ist
mkdir -p data
if [ ! -s data/notaus_pin ]; then
    (umask 077; .venv/bin/python3 -c 'import secrets; print(f"{secrets.randbelow(10**6):06d}")' > data/notaus_pin)
    echo "== Notaus-PIN angelegt: $(cat data/notaus_pin)   (aendern: echo NEUE_PIN > $DIR/data/notaus_pin)"
else
    echo "== Notaus-PIN: $(cat data/notaus_pin)   (aendern: echo NEUE_PIN > $DIR/data/notaus_pin)"
fi
if [ -f data/server.pid ]; then
    kill "$(cat data/server.pid)" 2>/dev/null || true
fi
echo "Aktualisiert. Server startet innerhalb einer Minute neu: tail -f $DIR/logs/cockpit.log"
