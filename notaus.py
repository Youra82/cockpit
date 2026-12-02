"""Notaus: alle Echtgeld-Bots auf einmal anhalten und glattstellen -- die einzige Stelle, an der das Cockpit
etwas veraendert statt nur zu lesen.

Ablauf (ein Knopf, eigene PIN):
  1. Pausieren: in der Crontab des Servers wird jede Zeile, die einen Echtgeld-Bot-Ordner startet, mit
     "#COCKPIT-NOTAUS " auskommentiert. An den Bots selbst aendert sich nichts.
  2. Warten, bis gerade laufende Masterrunner dieser Bots fertig sind (hoechstens 2 min), sonst koennte ein
     laufender Durchgang direkt nach dem Glattstellen neu eroeffnen.
  3. Je Bitget-Konto (Schluessel des Bots, gleiche Schluessel nur einmal): erst Orders loeschen, die eine Position
     eroeffnen koennen (Limit, Trigger), dann alle Positionen per Flash-Close (Market) schliessen, dann alle
     restlichen Orders (SL/TP, Trailing) loeschen. Bis zu 3 Runden, danach neu nachsehen und melden, was bleibt.
     Gleiches Vorgehen wie zerobot (cancel_all_orders je Coin + einzeln, Positions-SL/TP ueber den Roh-Endpunkt).
"Wieder starten" nimmt genau die vom Notaus auskommentierten Zeilen wieder herein.

Bots, die nicht per Cron laufen (systemd-Dienste wie evobot/titanbot/kapbot), kann das Notaus nicht anhalten;
ihre Konten werden trotzdem glattgestellt, die Vorschau sagt das vorher.
"""
import json
import logging
import os
import re
import secrets
import subprocess
import threading
import time

log = logging.getLogger('cockpit')

MARK = '#COCKPIT-NOTAUS '
PRODUCT = 'USDT-FUTURES'
PLAN_TYPES = ('normal_plan', 'profit_loss', 'track_plan')   # wie die Abfrage im Poller
MAX_FAILS, LOCK_SECONDS = 5, 15 * 60


# --------------------------------------------------------------------------- Crontab

class Crontab:
    """Crontab des Benutzers, unter dem das Cockpit laeuft (dieselbe, in der die Bots stehen)."""

    def read(self):
        r = subprocess.run(['crontab', '-l'], capture_output=True, text=True, timeout=20)
        if r.returncode != 0:
            if 'no crontab' in (r.stderr or '').lower():
                return ''
            raise RuntimeError(f'crontab -l: {(r.stderr or "").strip()[:200]}')
        return r.stdout

    def write(self, text):
        r = subprocess.run(['crontab', '-'], input=text, capture_output=True, text=True, timeout=20)
        if r.returncode != 0:
            raise RuntimeError(f'crontab schreiben: {(r.stderr or "").strip()[:200]}')


def path_patterns(path, home=None):
    """Regex, die einen Bot-Ordner in einer Cron-Zeile findet -- auch als ~/bot oder $HOME/bot, aber nicht
    /home/x/mbot2 fuer /home/x/mbot."""
    home = (home if home is not None else os.path.expanduser('~')).rstrip('/')
    forms = {os.path.abspath(path).replace('\\', '/').rstrip('/'), os.path.realpath(path).replace('\\', '/').rstrip('/')}
    for f in list(forms):
        if home and f.startswith(home + '/'):
            rel = f[len(home) + 1:]
            forms |= {'~/' + rel, '$HOME/' + rel, '${HOME}/' + rel}
    alt = '|'.join(re.escape(f) for f in sorted(forms, key=len, reverse=True))
    return re.compile(r'(?:^|(?<=[\s=;&|"\'(]))(?:' + alt + r')(?=[/\s;&|"\')]|$)')


def cron_lines_for(text, bots, home=None):
    """{bot: [aktive Cron-Zeilen]} -- welche Zeilen ein Notaus auskommentieren wuerde."""
    pats = {b['name']: path_patterns(b['path'], home) for b in bots}
    out = {name: [] for name in pats}
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith('#'):
            continue
        for name, pat in pats.items():
            if pat.search(line):
                out[name].append(line)
                break
    return out


def pause_text(text, bots, home=None):
    """Auskommentieren: liefert (neuer Text, [(bot, Zeile)])."""
    pats = {b['name']: path_patterns(b['path'], home) for b in bots}
    lines, changed = [], []
    for line in text.splitlines():
        s = line.strip()
        hit = None if (not s or s.startswith('#')) else next((n for n, p in pats.items() if p.search(line)), None)
        if hit:
            lines.append(MARK + line)
            changed.append((hit, line))
        else:
            lines.append(line)
    return '\n'.join(lines) + ('\n' if lines else ''), changed


def resume_text(text):
    """Nur die vom Notaus markierten Zeilen wieder einschalten: liefert (neuer Text, [Zeilen])."""
    lines, back = [], []
    for line in text.splitlines():
        if line.startswith(MARK):
            lines.append(line[len(MARK):])
            back.append(line[len(MARK):])
        else:
            lines.append(line)
    return '\n'.join(lines) + ('\n' if lines else ''), back


# --------------------------------------------------------------------------- Bitget

def fetch_open(ex):
    """Offene Positionen und Orders (normal + alle Plan-Arten) eines Kontos, roh von ccxt."""
    pos = [p for p in ex.fetch_positions(params={'productType': PRODUCT, 'marginCoin': 'USDT'})
           if float(p.get('contracts') or 0) > 0]
    orders = [('limit', o) for o in ex.fetch_open_orders(None, params={'type': 'swap', 'productType': PRODUCT})]
    for plan in PLAN_TYPES:
        orders += [(plan, o) for o in ex.fetch_open_orders(None, params={'type': 'swap', 'productType': PRODUCT,
                                                                          'stop': True, 'planType': plan})]
    return pos, orders


def _reduce(o):
    info = o.get('info') or {}
    return bool(o.get('reduceOnly')) or info.get('tradeSide') == 'close' or str(info.get('reduceOnly', '')).lower() == 'yes'


def opening(kind, o):
    """Kann diese Order eine Position eroeffnen? (Limit/Trigger ohne reduceOnly; SL/TP/Trailing nie)."""
    return kind in ('limit', 'normal_plan') and not _reduce(o)


def cancel_one(ex, kind, o):
    sym, oid = o['symbol'], o['id']
    plan = (o.get('info') or {}).get('planType') or ''
    if kind == 'limit':
        return ex.cancel_order(oid, sym, params={'productType': PRODUCT})
    if plan in ('pos_loss', 'pos_profit'):   # Positions-SL/TP: wie zerobot ueber den Roh-Endpunkt
        return ex.privateMixPostV2MixOrderCancelPlanOrder({'orderId': oid, 'symbol': ex.market(sym)['id'],
                                                           'productType': PRODUCT})
    p = {'productType': PRODUCT, 'stop': True}
    if plan:
        p['planType'] = plan
    return ex.cancel_order(oid, sym, params=p)


def flatten(ex, say, rounds=3, pause=2.0):
    """Ein Konto glattstellen. say(text, level) protokolliert. Rueckgabe: (Positionen, Orders) danach."""
    pos, orders = fetch_open(ex)
    say(f'{len(pos)} Position{"en" if len(pos) != 1 else ""}, {len(orders)} Order{"s" if len(orders) != 1 else ""} offen')
    for rnd in range(1, rounds + 1):
        if not pos and not orders:
            break
        if rnd > 1:
            say(f'Runde {rnd}: noch {len(pos)} Positionen, {len(orders)} Orders', 'warn')
        # 1) alles loeschen, was neu eroeffnen koennte (SL/TP bleiben, bis die Position zu ist)
        for kind, o in [x for x in orders if opening(*x)]:
            try:
                cancel_one(ex, kind, o)
                say(f'{o["symbol"]}: Einstiegs-Order gelöscht')
            except Exception as e:
                say(f'{o["symbol"]}: Order löschen fehlgeschlagen ({type(e).__name__}: {str(e)[:100]})', 'warn')
        # 2) Positionen per Flash-Close (Market) schliessen, je Coin
        for sym in sorted({p['symbol'] for p in pos}):
            try:
                r = ex.privateMixPostV2MixOrderClosePositions({'productType': PRODUCT, 'symbol': ex.market(sym)['id']})
                fail = ((r or {}).get('data') or {}).get('failureList') or []
                if fail:
                    say(f'{sym}: Schließen teilweise abgelehnt ({str(fail)[:120]})', 'warn')
                else:
                    say(f'{sym}: Position geschlossen (Market)')
            except Exception as e:
                say(f'{sym}: Schließen fehlgeschlagen ({type(e).__name__}: {str(e)[:100]})', 'err')
        time.sleep(pause)
        # 3) uebrige Orders (verwaiste SL/TP, Trailing ...) -- nur auf Coins ohne offene Position: ist das Schliessen
        #    gescheitert, bleibt der Stop-Loss stehen, bis die naechste Runde die Position zu hat
        still, rest = fetch_open(ex)
        held = {p['symbol'] for p in still}
        rest = [(k, o) for k, o in rest if o['symbol'] not in held]
        for sym in sorted({o['symbol'] for _, o in rest}):
            for stop in (False, True):
                try:
                    ex.cancel_all_orders(sym, params={'productType': PRODUCT, 'stop': stop})
                except Exception:
                    pass
        still, rest = fetch_open(ex)
        held = {p['symbol'] for p in still}
        for kind, o in [(k, o) for k, o in rest if o['symbol'] not in held]:
            try:
                cancel_one(ex, kind, o)
            except Exception as e:
                say(f'{o["symbol"]}: Order löschen fehlgeschlagen ({type(e).__name__}: {str(e)[:100]})', 'warn')
        time.sleep(pause)
        pos, orders = fetch_open(ex)
    if pos or orders:
        say(f'Bleibt offen: {len(pos)} Positionen ({", ".join(sorted({p["symbol"] for p in pos})) or "-"}), '
            f'{len(orders)} Orders', 'err')
    else:
        say('Konto ist leer: keine Position, keine Order', 'ok')
    return pos, orders


# --------------------------------------------------------------------------- Ablauf

class Notaus:
    """Zustand + Ablauf. live_bots(): Liste der Echtgeld-Bots (name, path, fp, account) -- auch ausgeblendete,
    denn beim Notaus zaehlt echtes Geld, nicht die Anzeige. client(acc): frischer ccxt-Client.
    running_trades(): Namen der Bots, deren Masterrunner gerade laeuft. notify(titel, text): Zeitleiste + Push."""

    def __init__(self, data_dir, live_bots, client, running_trades, notify, cfg_pin='', crontab=None, home=None,
                 wait_runner_s=120, step_pause=2.0):
        self.data_dir, self.live_bots, self.client = data_dir, live_bots, client
        self.running_trades, self.notify = running_trades, notify
        self.cfg_pin, self.cron, self.home = str(cfg_pin or ''), crontab or Crontab(), home
        self.wait_runner_s, self.step_pause = wait_runner_s, step_pause
        self.path = os.path.join(data_dir, 'notaus.json')
        self.pin_path = os.path.join(data_dir, 'notaus_pin')
        self.lock = threading.Lock()
        self.fails, self.locked_until = 0, 0.0
        self.busy = False
        self.st = self._load()
        if not self.cfg_pin and not os.path.isfile(self.pin_path):
            self._write_secret(self.pin_path, f'{secrets.randbelow(10 ** 6):06d}')
            log.info('Notaus-PIN neu angelegt: %s (nur dort lesbar, aendern: Datei ueberschreiben)', self.pin_path)

    # -- Datei / PIN
    def _load(self):
        try:
            with open(self.path, encoding='utf-8') as f:
                st = json.load(f)
            if isinstance(st, dict):
                st.setdefault('steps', [])
                return st
        except (OSError, ValueError):
            pass
        return {'active': False, 'steps': []}

    def _save(self):
        tmp = self.path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(self.st, f, ensure_ascii=False)
        os.replace(tmp, self.path)

    @staticmethod
    def _write_secret(path, text):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(text + '\n')

    def pin(self):
        if self.cfg_pin:
            return self.cfg_pin
        try:
            with open(self.pin_path, encoding='utf-8') as f:
                return f.read().strip()
        except OSError:
            return ''

    def check_pin(self, given):
        """True/False; nach 5 Fehlversuchen 15 min gesperrt (alle Geraete). Rueckgabe (ok, Fehlertext)."""
        import hmac
        now = time.time()
        with self.lock:
            if now < self.locked_until:
                return False, f'Gesperrt nach {MAX_FAILS} falschen Versuchen – noch {int((self.locked_until - now) / 60) + 1} min'
            real = self.pin()
            if len(real) < 4:
                return False, 'Auf dem Server ist keine PIN eingerichtet'
            if hmac.compare_digest(str(given or '').strip().encode(), real.encode()):
                self.fails = 0
                return True, ''
            self.fails += 1
            if self.fails >= MAX_FAILS:
                self.fails, self.locked_until = 0, now + LOCK_SECONDS
                log.warning('Notaus: %d falsche PINs -> 15 min gesperrt', MAX_FAILS)
                return False, f'PIN falsch – jetzt {LOCK_SECONDS // 60} min gesperrt'
        time.sleep(1.5)
        return False, f'PIN falsch (noch {MAX_FAILS - self.fails} Versuche)'

    # -- Vorschau / Status
    def preview(self, account_data):
        """account_data(fp) -> letzte Poller-Daten oder None. Zeigt, was ein Notaus treffen wuerde."""
        bots = self.live_bots()
        cron_err, lines = None, {}
        try:
            lines = cron_lines_for(self.cron.read(), bots, self.home)
        except Exception as e:
            cron_err = str(e)[:200]
        out, seen = [], set()
        for b in bots:
            d = account_data(b['fp']) if b['fp'] else None
            out.append({'name': b['name'], 'hidden': b.get('hidden', False), 'cron': len(lines.get(b['name'], [])),
                        'shared': b['fp'] in seen,
                        'positions': None if d is None else len(d.get('positions') or []),
                        'orders': None if d is None else len(d.get('orders') or [])})
            seen.add(b['fp'])
        with self.lock:
            st = dict(self.st)
        return {'bots': out, 'cron_error': cron_err, 'pin_set': len(self.pin()) >= 4, 'busy': self.busy,
                'locked_min': max(0, int((self.locked_until - time.time()) / 60) + 1) if time.time() < self.locked_until else 0,
                'active': bool(st.get('active')), 'started': st.get('started'), 'finished': st.get('finished'),
                'resumed': st.get('resumed'), 'paused': st.get('paused') or [], 'steps': st.get('steps')[-120:],
                'left': st.get('left')}

    def _say(self, text, level='info', bot=None):
        with self.lock:
            self.st['steps'].append({'ts': time.time(), 'text': text, 'level': level, 'bot': bot})
            self._save()
        (log.warning if level in ('warn', 'err') else log.info)('Notaus%s: %s', f' {bot}' if bot else '', text)

    # -- Ausloesen
    def start(self):
        with self.lock:
            if self.busy:
                return False
            self.busy = True
            self.st = {'active': True, 'started': time.time(), 'steps': [], 'paused': [], 'left': None}
            self._save()
        threading.Thread(target=self._run, daemon=True, name='notaus').start()
        return True

    def _run(self):
        try:
            self._run_inner()
        except Exception as e:
            log.exception('Notaus abgebrochen')
            self._say(f'Abgebrochen: {type(e).__name__}: {str(e)[:160]}', 'err')
            self.notify('Notaus abgebrochen', f'{type(e).__name__}: {str(e)[:120]} – bitte im Cockpit prüfen')
        finally:
            with self.lock:
                self.st['finished'] = time.time()
                self.busy = False
                self._save()

    def _run_inner(self):
        bots = self.live_bots()
        names = [b['name'] for b in bots]
        shown = [b['name'] for b in bots if not b.get('hidden')]
        extra = f' + {len(names) - len(shown)} ausgeblendete Konten' if len(names) > len(shown) else ''
        self._say(f'Notaus ausgelöst: {", ".join(shown) or "-"}{extra}')
        self.notify('Notaus ausgelöst', f'{", ".join(shown) or "keine Echtgeld-Bots"}{extra} werden angehalten und glattgestellt')
        # 1) Pausieren
        try:
            new, changed = pause_text(self.cron.read(), bots, self.home)
            if changed:
                self.cron.write(new)
            with self.lock:
                self.st['paused'] = [{'bot': b, 'line': ln} for b, ln in changed]
                self._save()
            quiet = []
            for bt in bots:
                n = sum(1 for b, _ in changed if b == bt['name'])
                if n:
                    self._say(f'{n} Cron-Zeile{"n" if n != 1 else ""} auskommentiert', 'ok', bt['name'])
                elif bt.get('hidden'):
                    quiet.append(bt['name'])       # ausgeblendet + kein Cron = stillgelegt: nur Konto pruefen
                else:
                    self._say('kein Cron-Eintrag gefunden – kann nicht angehalten werden, Konto wird trotzdem glattgestellt',
                              'warn', bt['name'])
            if quiet:
                self._say(f'Ausgeblendet, ohne Cron (nur Konto prüfen): {", ".join(quiet)}')
        except Exception as e:
            self._say(f'Crontab ändern fehlgeschlagen: {str(e)[:160]} – Bots laufen weiter, glattstellen trotzdem', 'err')
        # 2) Laufende Masterrunner abwarten
        t0 = time.time()
        busy = sorted(set(self.running_trades()) & set(names))
        if busy:
            self._say(f'Warte auf laufenden Durchgang: {", ".join(busy)}')
        while busy and time.time() - t0 < self.wait_runner_s:
            time.sleep(3)
            busy = sorted(set(self.running_trades()) & set(names))
        if busy:
            self._say(f'Nach {self.wait_runner_s // 60} min noch aktiv: {", ".join(busy)} – stelle trotzdem glatt', 'warn')
        # 3) Konten glattstellen (gleicher Schluessel nur einmal)
        left, done = {}, set()
        for b in bots:
            if not b.get('account') or b['fp'] in done:
                continue
            done.add(b['fp'])
            say = (lambda name: (lambda text, level='info': self._say(text, level, name)))(b['name'])
            try:
                pos, orders = flatten(self.client(b['account']), say, pause=self.step_pause)
                if pos or orders:
                    left[b['name']] = {'positions': len(pos), 'orders': len(orders)}
            except Exception as e:
                say(f'Konto nicht erreichbar: {type(e).__name__}: {str(e)[:140]}', 'err')
                left[b['name']] = {'error': str(e)[:140]}
        with self.lock:
            self.st['left'] = left
        if left:
            txt = '; '.join(f'{n}: ' + (v['error'][:60] if 'error' in v else f"{v['positions']} Pos., {v['orders']} Orders")
                            for n, v in left.items())
            self._say(f'Fertig, aber nicht alles zu – {txt}', 'err')
            self.notify('Notaus: nicht alles geschlossen', txt)
        else:
            self._say('Fertig: alle Echtgeld-Konten leer, Bots angehalten', 'ok')
            self.notify('Notaus fertig', 'Alle Echtgeld-Konten leer, Bots angehalten. „Wieder starten“ im Cockpit unter System.')

    def resume(self):
        """Vom Notaus auskommentierte Cron-Zeilen wieder einschalten. Rueckgabe: Anzahl Zeilen."""
        with self.lock:
            if self.busy:
                raise RuntimeError('Notaus läuft noch')
        new, back = resume_text(self.cron.read())
        if back:
            self.cron.write(new)
        with self.lock:
            self.st.update(active=False, resumed=time.time())
            self._save()
        self._say(f'Wieder gestartet: {len(back)} Cron-Zeile{"n" if len(back) != 1 else ""} eingeschaltet', 'ok')
        self.notify('Bots wieder gestartet', f'{len(back)} Cron-Zeilen eingeschaltet, die Bots laufen ab dem nächsten Takt')
        return len(back)
