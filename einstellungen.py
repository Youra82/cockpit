"""Die wichtigsten Bot-Einstellungen aus dem Cockpit ändern (settings.json im Bot-Ordner).

Nur vier Felder, und nur bei Bots, die das Feld wirklich auswerten:
  echtgeld   echtgeld.aktiv              an = Echtgeld, aus = Papier (nur Bots mit echtem Papiermodus)
  zwilling   echtgeld.zwilling           Papier-Zwilling neben Echtgeld (wirksam nur bei Echtgeld)
  max_pos    höchstens offene Positionen (Pfad je Bot verschieden, siehe MAX_POS)
  optimizer  optimization_settings.enabled   Auto-Optimierung per Cron an/aus

Sicherheit (server.py): Login UND Notaus-PIN je Änderung; Echtgeld nur mit API-Schlüssel des Bots.
Die Datei wird atomar geschrieben (tmp + os.replace) und behält ihr Format (Einrückung, BOM, \\uXXXX, Zeilenende).

update.sh mancher Bots setzt settings.json aus dem Repo zurück (mbot ganz, stbot/ltbbot teilweise). Darum merkt
sich das Cockpit jede Änderung in data/einstellungen.json und prüft bei jeder Abfrage: steht im Bot ein anderer
Wert und hat ein Update ihn überschrieben (Git-Stand des Bots neu oder Wert = Repo-Wert), schreibt es den Cockpit-
Wert wieder hinein und meldet das. Hat jemand den Wert von Hand anders gesetzt (weder Update noch Repo-Wert),
gilt die Handänderung und das Cockpit vergisst seinen Wert.
"""
import codecs
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time

log = logging.getLogger('cockpit.einstellungen')

# Bots, deren Live-Teil wirklich auf Papier handeln kann (settings.json echtgeld.aktiv). mbot/stbot/zerobot/dnabot/
# ltbbot handeln immer Echtgeld -- bei ihnen gibt es nur den Zwilling.
PAPIER_SCHALTER = {'fibot', 'jaegerbot', 'zockerbot', 'evobot', 'titanbot', 'hybridbot'}
# Bots mit eingebautem Papier-Zwilling (echtgeld.zwilling)
ZWILLING_FAEHIG = {'mbot', 'stbot', 'zerobot', 'dnabot', 'ltbbot', 'fibot', 'jaegerbot', 'zockerbot', 'titanbot'}
# Höchstzahl offener Positionen: Pfad, leer erlaubt (= keine Grenze), Hinweis
_LIVE = 'gilt ab dem nächsten Takt'
_TEAM = 'Teamgröße: wirkt erst mit der nächsten Auto-Optimierung'
MAX_POS = {
    'mbot': (('live_trading_settings', 'max_open_positions'), False, _LIVE),
    'jaegerbot': (('live_trading_settings', 'max_open_positions'), False, _LIVE),
    'zockerbot': (('max_positionen',), False, _LIVE),
    'ltbbot': (('live_trading_settings', 'max_concurrent_positions'), True, 'leer = keine Grenze · ' + _LIVE),
    'stbot': (('live_trading_settings', 'max_open_positions'), False, _TEAM),
    'zerobot': (('live_trading_settings', 'max_open_positions'), False, _TEAM),
    'fibot': (('live_trading_settings', 'max_open_positions'), False, _TEAM),
}
MAX_POS_GRENZEN = (1, 50)
# Auto-Optimierer (auto_optimizer_scheduler.py liest optimization_settings.enabled)
OPTIMIZER = {'mbot', 'stbot', 'zerobot', 'ltbbot', 'fibot'}

FELDER = ('echtgeld', 'zwilling', 'max_pos', 'optimizer')
LABEL = {'echtgeld': 'Echtgeld', 'zwilling': 'Papier-Zwilling', 'max_pos': 'Max. offene Positionen',
         'optimizer': 'Auto-Optimierer'}


def _pfad(bot, feld):
    if feld == 'echtgeld':
        return ('echtgeld', 'aktiv') if bot in PAPIER_SCHALTER else None
    if feld == 'zwilling':
        return ('echtgeld', 'zwilling') if bot in ZWILLING_FAEHIG else None
    if feld == 'max_pos':
        return MAX_POS[bot][0] if bot in MAX_POS else None
    if feld == 'optimizer':
        return ('optimization_settings', 'enabled') if bot in OPTIMIZER else None
    return None


def _hole(s, pfad, default=None):
    for k in pfad[:-1]:
        s = s.get(k) if isinstance(s, dict) else None
    return s.get(pfad[-1], default) if isinstance(s, dict) else default


def _eltern_da(s, pfad):
    """Feld nur anbieten, wenn der übergeordnete Block existiert (sonst wertet der Bot es kaum aus)."""
    for k in pfad[:-1]:
        s = s.get(k) if isinstance(s, dict) else None
    return isinstance(s, dict)


def _lies(path):
    with open(os.path.join(path, 'settings.json'), 'rb') as f:
        raw = f.read()
    return raw, json.loads(raw.decode('utf-8-sig'))


def _schreib(path, raw_alt, s):
    """settings.json atomar und im bisherigen Format schreiben."""
    bom = raw_alt.startswith(codecs.BOM_UTF8)
    text = raw_alt.decode('utf-8-sig')
    m = re.search(r'\n([ \t]+)\S', text)
    indent = (m.group(1) if '\t' in m.group(1) else len(m.group(1))) if m else 2
    asc = bool(re.search(r'\\u[0-9a-fA-F]{4}', text))
    neu = json.dumps(s, indent=indent, ensure_ascii=asc)
    if text.rstrip('\r\n') != text:
        neu += '\n'
    if '\r\n' in text:
        neu = neu.replace('\n', '\r\n')
    daten = (codecs.BOM_UTF8 if bom else b'') + neu.encode('utf-8')
    ziel = os.path.join(path, 'settings.json')
    fd, tmp = tempfile.mkstemp(prefix='.settings.', suffix='.tmp', dir=path)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(daten)
            f.flush()
            os.fsync(f.fileno())
        try:
            shutil.copymode(ziel, tmp)
        except OSError:
            pass
        os.replace(tmp, ziel)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _git(path, *args):
    try:
        r = subprocess.run(['git', '-C', path, *args], capture_output=True, text=True, timeout=5)
        return r.stdout if r.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def _head(path):
    out = _git(path, 'rev-parse', 'HEAD')
    return out.strip() if out else None


def _repo_wert(path, pfad):
    """Wert im settings.json des aktuellen Git-Stands (None, wenn nicht versioniert/unlesbar)."""
    out = _git(path, 'show', 'HEAD:settings.json')
    try:
        return _hole(json.loads(out.lstrip('﻿')), pfad, _FEHLT) if out else _FEHLT
    except ValueError:
        return _FEHLT


_FEHLT = object()


def pruefe_wert(bot, feld, wert):
    """Typ und Bereich prüfen -> gültiger Wert, sonst ValueError mit deutschem Text."""
    if feld in ('echtgeld', 'zwilling', 'optimizer'):
        if not isinstance(wert, bool):
            raise ValueError('an/aus erwartet')
        return wert
    if feld == 'max_pos':
        leer_ok = MAX_POS[bot][1]
        if wert is None or wert == '':
            if leer_ok:
                return None
            raise ValueError('Zahl erwartet')
        if isinstance(wert, bool):
            raise ValueError('Zahl erwartet')
        try:
            f = float(wert)
        except (TypeError, ValueError):
            raise ValueError('Zahl erwartet') from None
        if f != int(f):
            raise ValueError('ganze Zahl erwartet')
        lo, hi = MAX_POS_GRENZEN
        if not lo <= int(f) <= hi:
            raise ValueError(f'erlaubt {lo} bis {hi}')
        return int(f)
    raise ValueError('unbekanntes Feld')


class Einstellungen:
    def __init__(self, data_dir):
        self.datei = os.path.join(data_dir, 'einstellungen.json')
        self.lock = threading.Lock()
        try:
            with open(self.datei, encoding='utf-8') as f:
                self.merk = json.load(f)
            if not isinstance(self.merk, dict):
                self.merk = {}
        except (OSError, ValueError):
            self.merk = {}

    def _speichern(self):
        tmp = self.datei + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(self.merk, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.datei)

    # -- Anzeige
    def liste(self, bots):
        """Bots mit mindestens einem Feld, je Feld aktueller Wert aus settings.json."""
        out = []
        for b in bots:
            if b.get('twin_of'):
                continue
            try:
                _, s = _lies(b['path'])
            except (OSError, ValueError):
                continue
            felder = []
            for feld in FELDER:
                pfad = _pfad(b['name'], feld)
                if not pfad or not _eltern_da(s, pfad):
                    continue
                e = {'id': feld, 'label': LABEL[feld], 'wert': _hole(s, pfad)}
                if feld == 'echtgeld':
                    e['wert'] = bool(e['wert'])
                    e['hinweis'] = 'aus = Papierhandel mit echten Kursen, keine echten Orders'
                    if not b.get('account_live'):
                        e['gesperrt'] = 'kein API-Schlüssel (secret.json) – nur Papier möglich'
                elif feld == 'zwilling':
                    e['wert'] = e['wert'] is True
                    e['hinweis'] = 'handelt dieselben Signale zusätzlich auf Papier (Kontrolle)'
                    if bot_papier_wert(s, b['name']):
                        e['hinweis'] = 'nur wirksam, solange der Bot mit Echtgeld handelt'
                elif feld == 'optimizer':
                    e['wert'] = bool(e['wert'])
                    e['hinweis'] = 'sucht per Cron neue Strategien/Parameter'
                else:
                    e.update(hinweis=MAX_POS[b['name']][2], leer_ok=MAX_POS[b['name']][1],
                             min=MAX_POS_GRENZEN[0], max=MAX_POS_GRENZEN[1])
                with self.lock:
                    m = (self.merk.get(b['name']) or {}).get(feld)
                if m:
                    e['gemerkt'] = m.get('ts')
                felder.append(e)
            if felder:
                out.append({'bot': b['name'], 'modus': b.get('modus'), 'felder': felder})
        return out

    # -- Ändern
    def setze(self, b, feld, wert):
        """Wert prüfen und schreiben. -> (alter Wert, neuer Wert). ValueError bei ungültig/nicht erlaubt."""
        pfad = _pfad(b['name'], feld)
        if not pfad:
            raise ValueError('Feld gibt es bei diesem Bot nicht')
        wert = pruefe_wert(b['name'], feld, wert)
        if feld == 'echtgeld' and wert and not b.get('account_live'):
            raise ValueError('kein API-Schlüssel für diesen Bot – Echtgeld nicht möglich')
        raw, s = _lies(b['path'])
        if not _eltern_da(s, pfad):
            raise ValueError('Feld fehlt in settings.json')
        alt = _hole(s, pfad)
        if alt != wert or type(alt) is not type(wert):
            _setze_in(s, pfad, wert)
            _schreib(b['path'], raw, s)
            if _hole(_lies(b['path'])[1], pfad) != wert:
                raise OSError('settings.json nach dem Schreiben nicht wie erwartet')
        with self.lock:
            self.merk.setdefault(b['name'], {})[feld] = {'wert': wert, 'head': _head(b['path']), 'ts': time.time()}
            self._speichern()
        log.info('Einstellung %s.%s: %r -> %r', b['name'], feld, alt, wert)
        return alt, wert

    # -- Nach Updates wiederherstellen
    def pruefe(self, bots, melde):
        """Bei jeder Abfrage: von update.sh zurückgesetzte Cockpit-Werte wieder eintragen (melde(bot, text)).
        Liest nur settings.json; Git wird nur bei einer Abweichung gefragt. -> Liste geänderter Bots."""
        with self.lock:
            merk = {k: dict(v) for k, v in self.merk.items()}
        nach_name = {b['name']: b for b in bots if not b.get('twin_of')}
        geaendert, dirty = [], False
        for name, felder in merk.items():
            b = nach_name.get(name)
            if not b:
                continue
            try:
                raw, s = _lies(b['path'])
            except (OSError, ValueError):
                continue   # Datei gerade im Umbau (update.sh) -> nächste Runde
            neu_setzen = []
            for feld, m in felder.items():
                pfad = _pfad(name, feld)
                if not pfad:
                    continue
                ist = _hole(s, pfad, _FEHLT)
                if ist == m['wert'] and type(ist) is type(m['wert']):
                    continue
                head = _head(b['path'])
                if head and (head != m.get('head') or _repo_wert(b['path'], pfad) == ist):
                    neu_setzen.append((feld, pfad, ist, m['wert'], head))
                else:   # von Hand geändert: die Handänderung gilt
                    log.info('Einstellung %s.%s von Hand auf %r geändert -> Cockpit-Wert %r vergessen',
                             name, feld, None if ist is _FEHLT else ist, m['wert'])
                    with self.lock:
                        (self.merk.get(name) or {}).pop(feld, None)
                    dirty = True
            if not neu_setzen:
                continue
            if feld_echtgeld_ohne_schluessel(neu_setzen, b):
                neu_setzen = [x for x in neu_setzen if not (x[0] == 'echtgeld' and x[3])]
            for feld, pfad, ist, soll, head in neu_setzen:
                if _eltern_da(s, pfad):
                    _setze_in(s, pfad, soll)
            try:
                _schreib(b['path'], raw, s)
            except OSError:
                log.exception('Einstellungen %s wiederherstellen fehlgeschlagen', name)
                continue
            with self.lock:
                for feld, pfad, ist, soll, head in neu_setzen:
                    m = (self.merk.get(name) or {}).get(feld)
                    if m:
                        m['head'] = head
            dirty = True
            geaendert.append(name)
            teile = [f"{LABEL[f]} {_zeige(i)} → {_zeige(w)}" for f, _, i, w, _ in neu_setzen]
            log.info('Einstellungen %s nach Update wiederhergestellt: %s', name, '; '.join(teile))
            melde(name, 'Nach Update wiederhergestellt: ' + '; '.join(teile))
        if dirty:
            with self.lock:
                self.merk = {k: v for k, v in self.merk.items() if v}
                self._speichern()
        return geaendert


def feld_echtgeld_ohne_schluessel(liste, b):
    return any(f == 'echtgeld' and soll for f, _, _, soll, _ in liste) and not b.get('account_live')


def bot_papier_wert(s, name):
    """True, wenn der Bot laut settings.json auf Papier handelt (nur Bots mit Papiermodus können das)."""
    if name not in PAPIER_SCHALTER:
        return False
    return not bool((s.get('echtgeld') or {}).get('aktiv', False))


def _setze_in(s, pfad, wert):
    for k in pfad[:-1]:
        s = s[k]
    s[pfad[-1]] = wert


def _zeige(v):
    if v is _FEHLT or v is None:
        return 'leer'
    if isinstance(v, bool):
        return 'an' if v else 'aus'
    return str(v)
