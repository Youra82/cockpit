"""Renko-Ausstieg fuer Bots mit EAR-Renko-Kette (zerobot): Wo entsteht der naechste Gegenstein?

zerobot schliesst eine Position, sobald eine abgeschlossene Kerze seiner Zeiteinheit einen Stein gegen die
Positionsrichtung bildet (check_and_close_on_brick_reversal, Market-Order beim naechsten Cron-Lauf).
Die Kette liegt in <bot>/artifacts/db/ear_brick_state_<SYM>_<tf>.json (lc = letzter Steinschluss, direction).
Hier wird sie nur gelesen -- mit den seither abgeschlossenen Kerzen weitergerechnet (gleiche Regeln wie
zerobot/src/zerobot/strategy/ear_engine.py) -- und daraus die Schwelle fuer den Kerzenschluss bestimmt:

  Steingroesse bs = lc * base_pct * (1 + k_entropy * H)   H = Mittel der Kerzen-Entropie ueber h_window Kerzen
  Long,  Kette steigt:  Gegenstein bei Schluss <= lc - 2*bs   (Kette faellt: <= lc - bs)
  Short, Kette faellt:  Gegenstein bei Schluss >= lc + 2*bs   (Kette steigt: >= lc + bs)

H der laufenden Kerze ist erst bei Schluss bekannt: Schaetzung = Mittel der bekannten Kerzen,
Spanne = laufende Kerze ganz ruhig (Entropie 0) bis ganz unruhig (1).
"""
import glob
import json
import math
import os

TF_SEC = {'1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400,
          '6h': 21600, '8h': 28800, '12h': 43200, '1d': 86400}


def candle_entropy(h, l, c):
    """Wie EAREngine._candle_entropy: Lage des Schlusskurses in der Spanne als Binaer-Entropie."""
    hl = h - l
    if hl < 1e-12:
        return 1.0
    eps = 1e-10
    pb = min(max((c - l) / hl, eps), 1 - eps)
    ps = min(max((h - c) / hl, eps), 1 - eps)
    s = pb + ps
    pb, ps = pb / s, ps / s
    return -pb * math.log2(pb) - ps * math.log2(ps)


def build(candles, h_roll, lc, direction, base_pct, k):
    """Kette ab (lc, direction) mit den Kerzen fortsetzen, genau wie EAREngine._build_bricks mit init_lc.
    Gibt (lc, direction, neue Steine [(richtung, schluss), ...]) zurueck."""
    out = []
    for r, H in zip(candles, h_roll):
        c = r[4]
        bs = lc * base_pct * (1.0 + k * H)
        if direction is None:
            if c >= lc + bs:
                direction = 'up'
            elif c <= lc - bs:
                direction = 'down'
            else:
                continue
        if direction == 'up':
            while c >= lc + bs:
                lc += bs; out.append(('up', lc)); bs = lc * base_pct * (1.0 + k * H)
            if c <= lc - 2 * bs:
                direction = 'down'
                while c <= lc - bs:
                    lc -= bs; out.append(('down', lc)); bs = lc * base_pct * (1.0 + k * H)
        else:
            while c <= lc - bs:
                lc -= bs; out.append(('down', lc)); bs = lc * base_pct * (1.0 + k * H)
            if c >= lc + 2 * bs:
                direction = 'up'
                while c >= lc + bs:
                    lc += bs; out.append(('up', lc)); bs = lc * base_pct * (1.0 + k * H)
    return lc, direction, out


def trigger(lc, direction, side, base_pct, k, H):
    """Schlusskurs, ab dem der naechste Stein gegen die Position entsteht."""
    bs = lc * base_pct * (1.0 + k * H)
    if side == 'long':
        return lc - (2 if direction == 'up' else 1) * bs
    return lc + (2 if direction == 'down' else 1) * bs


def _sym(symbol):
    """Wie zerobot _brick_state_path: 'UNI/USDT:USDT' -> 'UNI-USDT-USDT'."""
    return symbol.replace('/', '-').replace(':', '-')


def find_state(bot_path, symbol):
    """(Zeiteinheit, State, Parameter) der Kette zu einem Coin oder None. Mehrere Zeiteinheiten:
    die in settings.json aktive, sonst die zuletzt geschriebene."""
    db = os.path.join(bot_path, 'artifacts', 'db')
    files = glob.glob(os.path.join(db, f'ear_brick_state_{_sym(symbol)}_*.json'))
    if not files:
        return None
    by_tf = {os.path.basename(f)[:-5].rsplit('_', 1)[1]: f for f in files}
    tf = None
    try:
        with open(os.path.join(bot_path, 'settings.json'), encoding='utf-8') as f:
            act = json.load(f).get('live_trading_settings', {}).get('active_strategies', [])
        tf = next((s.get('timeframe') for s in act if s.get('symbol') == symbol and s.get('active', True)
                   and s.get('timeframe') in by_tf), None)
    except (OSError, ValueError, AttributeError):
        pass
    if tf is None:
        tf = max(by_tf, key=lambda t: os.path.getmtime(by_tf[t]))
    if tf not in TF_SEC:
        return None
    with open(by_tf[tf], encoding='utf-8') as f:
        st = json.load(f)
    pr = st.get('params') or {}
    if not pr.get('base_pct'):   # alter State ohne Parameter: aus der Strategie-Config
        cfgp = os.path.join(bot_path, 'src', 'zerobot', 'strategy', 'configs',
                            f"config_{symbol.replace('/', '').replace(':', '')}_{tf}.json")
        with open(cfgp, encoding='utf-8') as f:
            pr = json.load(f).get('strategy', {})
    params = {'base_pct': float(pr.get('base_pct', 0.004)), 'k_entropy': float(pr.get('k_entropy', 0.8)),
              'h_window': int(pr.get('h_window', 10))}
    if st.get('lc') is None or st.get('direction') not in ('up', 'down'):
        return None
    return tf, st, params


def iso_ts(s):
    """'2026-12-03T14:00:00+00:00' -> Sekunden (ohne datetime-Abhaengigkeit von Zeitzonen-Namen)."""
    from datetime import datetime, timezone
    d = datetime.fromisoformat(s)
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.timestamp()


def exit_info(pos, tf, st, params, candles, now):
    """Renko-Ausstieg fuer eine Position. candles = [[ms, o, h, l, c], ...] der Zeiteinheit, aufsteigend
    (die laufende Kerze darf dabei sein, sie wird erkannt und nicht verwendet)."""
    sec = TF_SEC[tf]
    closed = [r for r in candles if r[0] / 1000 + sec <= now]
    if not closed:
        return None
    hw = params['h_window']
    ent = [candle_entropy(r[2], r[3], r[4]) for r in closed]
    roll = [sum(ent[max(0, i - hw + 1):i + 1]) / (i + 1 - max(0, i - hw + 1)) for i in range(len(ent))]
    last = iso_ts(st['last_processed_ts'])
    new = [i for i, r in enumerate(closed) if r[0] / 1000 > last + 1]
    lc, direction = float(st['lc']), st['direction']
    side = 'short' if pos.get('side') == 'short' else 'long'
    opp = 'down' if side == 'long' else 'up'
    done = False
    if new:
        if new[0] < hw - 1:          # zu wenig Vorlauf fuer die Entropie: lieber nichts zeigen als falsch
            return None
        lc, direction, bricks = build([closed[i] for i in new], [roll[i] for i in new], lc, direction,
                                      params['base_pct'], params['k_entropy'])
        done = any(d == opp for d, _ in bricks)
    # laufende Kerze: bekannte Entropien der letzten hw-1 Kerzen + unbekannte eigene
    known = ent[-(hw - 1):] if hw > 1 else []
    if len(known) < hw - 1:
        return None
    s = sum(known)
    est = s / len(known) if known else 0.5
    hs = {'est': (s + est) / hw, 'lo': s / hw, 'hi': (s + 1) / hw}
    px = {k: trigger(lc, direction, side, params['base_pct'], params['k_entropy'], h) for k, h in hs.items()}
    # Naechster Stein in Positionsrichtung (dann rueckt die Schwelle nach)
    bs = lc * params['base_pct'] * (1.0 + params['k_entropy'] * hs['est'])
    nxt = lc + bs if side == 'long' else lc - bs
    if (side == 'long') != (direction == 'up'):
        nxt = None                    # Kette laeuft gegen die Position: erst Gegenstein, dann geht es weiter
    entry, size = pos.get('entry') or 0, pos.get('size') or 0
    d = 1 if side == 'long' else -1
    close_at = (closed[-1][0] / 1000 + 2 * sec)   # Schluss der laufenden Kerze
    return {'tf': tf, 'px': px['est'], 'lo': min(px['lo'], px['hi']), 'hi': max(px['lo'], px['hi']),
            'pnl': (px['est'] - entry) * size * d if entry and size else None,
            'next': nxt, 'lc': lc, 'dir': direction, 'done': done, 'close_at': int(close_at)}
