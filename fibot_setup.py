"""Randbedingungen eines fibot-Trades fuer den Trade-Chart des Cockpits: Kanal, Punkt A und B, Fib-Zone,
Limit, Stop und Ziel -- genau so, wie der Bot sie in der Fuell-Kerze gerechnet hat.

Laeuft mit der Python-Umgebung von fibot (pandas/numpy) und benutzt fibots eigene Rechnung (plan_both aus
confluence_logic), damit Anzeige und Bot nie auseinanderlaufen. Nur lesen: oeffentliche Bitget-Kerzen, die
Strategie-Config des Bots, keine Schluessel, keine Orders.

Aufruf:  <fibot>/.venv/bin/python fibot_setup.py <fibot-ordner> <symbol> <ctime_ms> <utime_ms> <long|short> <einstieg>
Ausgabe: eine Zeile JSON auf stdout.
"""
import glob
import json
import os
import sys


def candidates(root, symbol):
    """Timeframes dieses Coins: zuerst die aktiven Strategien aus settings.json, dann alle vorhandenen Configs."""
    safe = symbol.replace('/', '').replace(':', '')
    out = []
    try:
        with open(os.path.join(root, 'settings.json'), encoding='utf-8') as f:
            st = json.load(f)
        for s in st.get('live_trading_settings', {}).get('active_strategies', []):
            if s.get('symbol') == symbol and s.get('timeframe') not in out:
                out.append(s['timeframe'])
    except (OSError, ValueError):
        pass
    for p in sorted(glob.glob(os.path.join(root, 'src', 'fibot', 'strategy', 'configs', f'config_{safe}_*_fib.json'))):
        tf = os.path.basename(p)[len(f'config_{safe}_'):-len('_fib.json')]
        if tf not in out:
            out.append(tf)
    return out


def fetch(ex, symbol, tf, since, until):
    """Oeffentliche Kerzen [since, until] wie fibot: ueberlappend paginiert (200 je Abruf)."""
    rows, last = [], None
    while since <= until:
        part = ex.fetch_ohlcv(symbol, tf, since, 200)
        part = [r for r in part if last is None or r[0] > last]
        if not part:
            break
        rows.extend(part)
        last = part[-1][0]
        since = last
    return [r for r in rows if r[0] <= until]


def main():
    root, symbol, ctime, utime, side, entry = sys.argv[1:7]
    ctime, utime, entry = int(ctime), int(utime), float(entry)
    sys.path.insert(0, os.path.join(root, 'src'))
    import ccxt
    import numpy as np
    import pandas as pd
    from fibot.strategy.confluence_logic import plan_both, strategy_params

    ex = ccxt.bitget({'enableRateLimit': True, 'options': {'defaultType': 'swap'}})
    safe = symbol.replace('/', '').replace(':', '')
    tried = []
    for tf in candidates(root, symbol):
        path = os.path.join(root, 'src', 'fibot', 'strategy', 'configs', f'config_{safe}_{tf}_fib.json')
        try:
            with open(path, encoding='utf-8') as f:
                config = json.load(f)
        except (OSError, ValueError):
            continue
        if config.get('strategy', {}).get('type') != 'confluence':
            continue
        sec = ex.parse_timeframe(tf)
        ms = sec * 1000
        fill_open = ctime // ms * ms                               # Kerze, in der die Limit-Order gefuellt wurde
        limit = int(config['strategy'].get('candle_limit', 600))
        n_closed = limit - 1                                       # live: letzte <limit> Kerzen ohne die laufende
        after = max(8, (utime - fill_open) // ms + 8)
        rows = fetch(ex, symbol, tf, fill_open - n_closed * ms, fill_open + after * ms)
        idx = next((i for i, r in enumerate(rows) if r[0] == fill_open), None)
        if idx is None or idx < 200:
            tried.append(f'{tf}: zu wenig Kerzen')
            continue
        df = pd.DataFrame(rows[:idx], columns=['ts', 'open', 'high', 'low', 'close', 'volume'])
        df.index = pd.to_datetime(df['ts'], unit='ms', utc=True)
        lo, sh = plan_both(df, config)
        pl = lo if side == 'long' else sh
        n = len(df)
        if not np.isfinite(pl['limit'][n]):
            tried.append(f'{tf}: kein {side}-Plan')
            continue
        lim = float(pl['limit'][n])
        diff_pct = abs(lim / entry - 1) * 100
        if diff_pct > 0.5:
            tried.append(f'{tf}: Limit {lim:.6g} statt {entry:.6g}')
            continue
        p = strategy_params(config)
        ch = pl['ch']
        j = n - 1
        A, B = int(pl['A'][n]), int(pl['B'][n])
        h, l = df['high'].values, df['low'].values
        long_ = side == 'long'
        a_px = float(l[A] if long_ else h[A])
        b_px = float(h[B] if long_ else l[B])
        fib = lambda x: b_px + x * (a_px - b_px)               # 0 = B, 1 = A (beide Richtungen)
        a0, slope, icpt, width = int(ch['a_pos'][j]), float(ch['slope'][j]), float(ch['icpt'][j]), float(ch['width'][j])
        # Kanal in Kursen: Long = untere Linie durch die Tiefs; Short ist gespiegelt gerechnet (obere Linie durch die Hochs)
        line = (lambda pos: icpt + slope * pos) if long_ else (lambda pos: -(icpt + slope * pos))
        off = width if long_ else -width
        t_of = lambda pos: int(rows[0][0] + pos * ms)              # Position -> Zeit (auch ueber die Fuell-Kerze hinaus)
        end_pos = idx + max(1, (utime - fill_open) // ms + 2)
        # Alle Kerzen, die der Bot gesehen hat, bis kurz nach dem Ausstieg (zum Rauszoomen); Startansicht = etwas vor
        # dem Kanalanker bis kurz nach dem Ausstieg. Zusammenfassen zu groesseren Kerzen macht das Cockpit beim Zoomen.
        rows = rows[:min(len(rows), end_pos + 6)]
        view = [int(rows[max(0, a0 - 6)][0]), int(rows[-1][0])]
        out = {
            'v': 2, 'tf': tf, 'strategy_tf': tf, 'view': view, 'c': [[int(r[0]), r[1], r[2], r[3], r[4]] for r in rows],
            'setup': {
                'side': side,
                'a': {'ts': t_of(A), 'price': a_px},
                'b': {'ts': t_of(B), 'price': b_px},
                'ch': {'t0': t_of(a0), 't1': t_of(end_pos), 'p0': line(a0), 'p1': line(end_pos), 'off': off},
                'fib': {'lo': p['fib_lo'], 'hi': p['fib_hi'], 'sl': p['fib_sl'],
                        'p_lo': fib(p['fib_lo']), 'p_hi': fib(p['fib_hi']), 'p_sl': fib(p['fib_sl'])},
                'limit': lim, 'sl': float(pl['sl'][n]), 'tp': float(pl['tp'][n]),
                'tp_mode': p.get('tp_mode', 'upper'),
                'rr': abs(float(pl['tp'][n]) - lim) / abs(lim - float(pl['sl'][n])),
                'fill_ts': fill_open, 'diff_pct': diff_pct,
                'params': {'pivot_k': p['pivot_k'], 'window': p['window'], 'min_rr': p['min_rr']},
            },
        }
        print(json.dumps(out))
        return
    print(json.dumps({'error': 'Setup nicht nachrechenbar (' + '; '.join(tried or ['keine Konfluenz-Config']) + ')'}))


if __name__ == '__main__':
    main()
