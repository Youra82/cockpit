"""Gesamtergebnis: verdienen die Bots zusammen Geld oder verlieren sie welches?

Nur lesend. Rechnet aus Daten, die das Cockpit ohnehin speichert:
  * Echtgeld-Konten: Bitget-Kontoauszug (bills). Gewinn = jede Buchung, die keine Ein-/Auszahlung ist
    (Trades, Gebuehren, Funding, Liquidation). Ein- und Auszahlungen zaehlen nie als Gewinn.
  * Papierkonten: Verlauf des Papierkontos (Snapshots alle 5 min, ohne offene Positionen).
Welche Bots mitzaehlen, steht in data/gesamt.json: Echtgeld-Bots zaehlen immer, ausser sie sind unter "ohne"
eingetragen; Papier-Bots nur, wenn sie unter "papier" eingetragen sind (in der App jederzeit umschaltbar).

Anzeige = Summe in USDT ueber alle gewaehlten Konten: realisiert im Zeitraum + offen jetzt. Der Zeiger
ist der t-Wert der Tagesergebnisse (Mittel / Streuung * Wurzel Tage): ab |t| 2 ist das Ergebnis deutlich,
darunter kann es noch Zufall sein.
"""
import json
import math
import os
import time
from datetime import datetime, timedelta, timezone


def lade_auswahl(path):
    try:
        with open(path, encoding='utf-8') as f:
            v = json.load(f)
        return {'papier': set(v.get('papier') or []), 'ohne': set(v.get('ohne') or [])}
    except (OSError, ValueError, AttributeError):
        return {'papier': set(), 'ohne': set()}


def speichere_auswahl(path, auswahl):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump({'papier': sorted(auswahl['papier']), 'ohne': sorted(auswahl['ohne'])}, f, indent=1)
    os.replace(tmp, path)


def zaehlt(name, papier, auswahl):
    return name in auswahl['papier'] if papier else name not in auswahl['ohne']


def punkte_echt(bills, is_transfer):
    """bills: (ts_ms, balance, amount, fee, btype), zeitlich sortiert. Liefert [(ts_s, gewinn_kumuliert, kontostand,
    einzahlungen_kumuliert)]: Gewinn waechst nur durch Buchungen, die keine Ein-/Auszahlung sind."""
    bills = [b for b in bills if b[1] is not None]
    if not bills:
        return []
    ts0, bal0, amt0, fee0, _ = bills[0]
    prev = bal0 - (amt0 or 0) - (fee0 or 0)
    cum, ein, out = 0.0, 0.0, [(ts0 // 1000 - 1, 0.0, prev, 0.0)]
    for ts, bal, _, _, bt in bills:
        if is_transfer(bt):
            ein += bal - prev
        else:
            cum += bal - prev
        prev = bal
        out.append((ts // 1000, cum, bal, ein))
    return out


def punkte_papier(snaps):
    """snaps: (ts_s, kontostand) sortiert -> [(ts_s, gewinn_kumuliert, kontostand, 0)] ab dem ersten Wert."""
    snaps = [s for s in snaps if s[1] is not None]
    if not snaps:
        return []
    v0 = snaps[0][1]
    return [(t, v - v0, v, 0.0) for t, v in snaps]


def _stand(pts, t, k=0):
    """Letzter Punkt bis t ab Index k: (index, punkt oder None)."""
    while k < len(pts) and pts[k][0] <= t:
        k += 1
    return k, (pts[k - 1] if k else None)


def zeitraum(rng, now, tz, erster):
    """(Beginn in s, Raster in s, Name). rng: '7', '30', '90', 'alles' oder 'from:JJJJ-MM-TT'."""
    if str(rng).startswith('from:'):
        try:
            since = int(datetime.strptime(rng[5:15], '%Y-%m-%d').replace(tzinfo=tz).timestamp())
        except ValueError:
            since = int(now - 30 * 86400)
        name = 'ab ' + datetime.fromtimestamp(since, tz).strftime('%d.%m.%Y')
    elif rng == 'alles':
        since, name = int(erster or now - 86400), 'seit Beginn'
    else:
        days = {'1': 1, '7': 7, '30': 30, '90': 90}.get(str(rng), 30)
        since = int(now - days * 86400)
        if days == 1:   # "Heute" ab 0 Uhr, wie im restlichen Cockpit
            since = int(datetime.fromtimestamp(now, tz).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
        name = 'heute' if days == 1 else f'{days} Tage'
    since = min(since, int(now) - 3600)
    days = (now - since) / 86400
    bucket = 900 if days <= 2 else 3600 if days <= 10 else 3 * 3600 if days <= 45 else 6 * 3600 if days <= 120 else 12 * 3600
    return since, bucket, name


def urteil(summe, tage):
    """Richtung aus der Summe (realisiert + offen), Deutlichkeit aus dem t-Wert der Tagesergebnisse."""
    n = len(tage)
    t = None
    if n >= 5:
        m = sum(tage) / n
        sd = math.sqrt(sum((x - m) ** 2 for x in tage) / (n - 1))
        t = m / sd * math.sqrt(n) if sd > 1e-9 else None
    if abs(summe) < 0.005:
        richtung, satz = 0, 'Deine Bots stehen bei ±0'
    elif summe > 0:
        richtung, satz = 1, 'Deine Bots verdienen Geld'
    else:
        richtung, satz = -1, 'Deine Bots verlieren Geld'
    if t is None:
        sicher, text = None, 'zu wenige Tage für eine Aussage, ob das Zufall ist' if n < 5 else 'kaum Bewegung'
    elif abs(t) >= 2:
        sicher, text = 'deutlich', 'deutlich, kaum Zufall'
    elif abs(t) >= 1:
        sicher, text = 'wahrscheinlich', 'eher echt, aber noch nicht sicher'
    else:
        sicher, text = 'unsicher', 'unsicher, kann noch Zufall sein'
    # Gegenlaeufig: Summe im Plus, aber die Tage im Mittel im Minus (z. B. nur durch offene Positionen) -> unsicher
    if t is not None and richtung and (t > 0) != (richtung > 0) and abs(t) >= 1:
        sicher, text = 'unsicher', 'widersprüchlich: offene Positionen drehen das Ergebnis'
    return {'richtung': richtung, 'satz': satz, 't': None if t is None else round(t, 2), 'sicher': sicher,
            'sicher_text': text, 'tage': n,
            'plus_tage': sum(1 for x in tage if x > 0), 'minus_tage': sum(1 for x in tage if x < 0)}


def berechne(konten, rng, now, tz):
    """konten: [{'name', 'namen', 'paper', 'zwilling_von', 'zaehlt', 'pts', 'offen', 'kapital'}] (je Konto einmal).
    Liefert Zusammenfassung, Kurve, Tagesergebnisse und die Zeilen je Konto."""
    mit = [k for k in konten if k['zaehlt'] and k['pts']]
    erster = min((k['pts'][0][0] for k in mit), default=None)
    since, bucket, name = zeitraum(rng, now, tz, erster)
    grid = list(range(since, int(now), bucket)) + [int(now)]

    def basis(pts):
        """Gewinnstand, Kontostand und Einzahlungsstand am Beginn (Konto juenger als der Zeitraum: ab seinem ersten Wert)."""
        _, p = _stand(pts, since)
        return (p[1], p[2], p[3]) if p else (pts[0][1], pts[0][2], pts[0][3])

    # Tagesgrenzen in Ortszeit fuer die Tagesergebnisse
    d0 = datetime.fromtimestamp(since, tz).replace(hour=0, minute=0, second=0, microsecond=0)
    edges = [since]
    d = d0 + timedelta(days=1)
    while d.timestamp() < now:
        edges.append(int(d.timestamp()))
        d += timedelta(days=1)
    edges.append(int(now))

    zeilen, kurve = [], [0.0] * len(grid)
    tage = [0.0] * (len(edges) - 1)
    for k in konten:
        pts = k['pts']
        z = {'name': k['name'], 'namen': k['namen'], 'paper': k['paper'], 'zwilling_von': k['zwilling_von'],
             'zaehlt': k['zaehlt'], 'offen': round(k['offen'] or 0.0, 2), 'kapital': k['kapital'],
             'gewinn': None, 'pct': None, 'seit': None}
        if pts:
            g0, bal0, e0 = basis(pts)
            g1 = pts[-1][1]
            einsatz = bal0 + max(0.0, pts[-1][3] - e0)   # Kapital am Beginn + Einzahlungen im Zeitraum
            z['gewinn'] = round(g1 - g0, 2)
            z['pct'] = round((g1 - g0) / einsatz * 100, 2) if einsatz > 1 else None
            z['basis'] = round(einsatz, 2)
            z['seit'] = pts[0][0] if pts[0][0] > since else None
            if k['zaehlt']:
                kk = 0
                for i, t in enumerate(grid):
                    kk, p = _stand(pts, t, kk)
                    kurve[i] += (p[1] if p else g0) - g0
                kk, prev = 0, g0
                for i, e in enumerate(edges[1:]):
                    kk, p = _stand(pts, e, kk)
                    v = p[1] if p else g0
                    tage[i] += v - prev
                    prev = v
        zeilen.append(z)

    real = sum(z['gewinn'] or 0 for z in zeilen if z['zaehlt'])
    offen = sum(z['offen'] for z in zeilen if z['zaehlt'])
    basis_sum = sum(z.get('basis') or 0 for z in zeilen if z['zaehlt'] and z['gewinn'] is not None)
    echt = [z for z in zeilen if z['zaehlt'] and not z['paper']]
    papier = [z for z in zeilen if z['zaehlt'] and z['paper']]
    # Ein angebrochener heutiger Tag zaehlt mit; leere Tage vor dem ersten Konto nicht
    tage_aktiv = [x for x, e in zip(tage, edges[1:]) if erster is None or e > erster]
    u = urteil(real + offen, tage_aktiv)

    def teil(sel):
        return {'gewinn': round(sum(z['gewinn'] or 0 for z in sel), 2), 'offen': round(sum(z['offen'] for z in sel), 2),
                'anzahl': len(sel)}

    zeilen.sort(key=lambda z: (not z['zaehlt'], z['paper'], -(z['gewinn'] or 0)))
    return {
        'rng': rng, 'name': name, 'since': since, 'now': int(now),
        'realisiert': round(real, 2), 'offen': round(offen, 2), 'zusammen': round(real + offen, 2),
        'pct': round((real + offen) / basis_sum * 100, 2) if basis_sum > 1 else None, 'basis': round(basis_sum, 2),
        'echt': teil(echt), 'papier': teil(papier),
        'urteil': u,
        'kurve': [{'t': t, 'v': round(v, 2)} for t, v in zip(grid, kurve)],
        'tage': [{'t': a, 'v': round(v, 2)} for a, e, v in zip(edges[:-1], edges[1:], tage) if erster is None or e > erster],
        'konten': zeilen,
    }


def fenster(konten, now, tz):
    """Realisiert je Zeitfenster (Heute, 7 T, 30 T, seit Beginn) ueber die mitzaehlenden Konten -- fuer die Karte."""
    mit = [k for k in konten if k['zaehlt'] and k['pts']]
    erster = min((k['pts'][0][0] for k in mit), default=None)
    out = []
    for rng in ('1', '7', '30', 'alles'):
        since, _, name = zeitraum(rng, now, tz, erster)
        s = 0.0
        for k in mit:
            _, p = _stand(k['pts'], since)
            s += k['pts'][-1][1] - (p[1] if p else k['pts'][0][1])
        out.append({'rng': rng, 'name': name, 'gewinn': round(s, 2)})
    return out


BAND_SCHRITTE = (50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000)


def stunden_gewinn(konten, kerzen, since, now):
    """Gewinnzuwachs aller mitzaehlenden Konten je BTC-Stunde (gleiche Reihenfolge wie kerzen, ab since bis now)."""
    mit = [k for k in konten if k['zaehlt'] and k['pts']]
    zeiger = [0] * len(mit)
    basis = []
    for k in mit:
        _, p = _stand(k['pts'], since)
        basis.append(p[1] if p else k['pts'][0][1])

    def summe(t):
        s = 0.0
        for i, k in enumerate(mit):
            zeiger[i], p = _stand(k['pts'], t, zeiger[i])
            s += (p[1] if p else basis[i]) - basis[i]
        return s

    out, prev = [], summe(max(since, kerzen[0][0])) if kerzen else 0.0
    for k in kerzen:
        v = summe(min(k[0] + 3600, now))
        out.append(v - prev)
        prev = v
    return out


def btc_profil(konten, kerzen, since, now, tage):
    """Gewinn nach BTC-Kurs. kerzen: [(open_s, open, high, low, close)] BTC 1h. Jede Stunde wird der Gewinnzuwachs aller
    mitzaehlenden Konten dem mittleren BTC-Kurs dieser Stunde zugeordnet und in Preisbaender summiert.
    Dazu die BTC-Kurve (hoechstens ~400 Punkte, je Punkt der Gewinn seit dem vorigen) und Tage mit steigendem
    gegen fallenden BTC. tage: [{'t', 'v'}] aus berechne()."""
    kerzen = [k for k in kerzen if k[0] + 3600 > since and k[0] < now]
    if not kerzen:
        return None
    gew = stunden_gewinn(konten, kerzen, since, now)
    stunden = [(t0, (o + c) / 2, c, g) for (t0, o, _, _, c), g in zip(kerzen, gew)]
    mids = [h[1] for h in stunden]
    lo, hi = min(mids), max(mids)
    step = next((s for s in BAND_SCHRITTE if (hi - lo) / s <= 16), BAND_SCHRITTE[-1])
    baender = {}
    for _, m, _, g in stunden:
        b = int(m // step)
        x = baender.setdefault(b, [0.0, 0])
        x[0] += g
        x[1] += 1
    lo_b, hi_b = int(lo // step), int(hi // step)
    out_b = [{'lo': b * step, 'hi': (b + 1) * step, 'gewinn': round(baender.get(b, [0.0, 0])[0], 2),
              'stunden': baender.get(b, [0.0, 0])[1]} for b in range(lo_b, hi_b + 1)]
    # Kurve: Stunden zu Punkten zusammenfassen (Gewinn summiert, Kurs = Schluss)
    n = max(1, math.ceil(len(stunden) / 400))
    kurs = []
    for i in range(0, len(stunden), n):
        grp = stunden[i:i + n]
        kurs.append({'t': grp[-1][0] + 3600 if grp[-1][0] + 3600 <= now else int(now), 'p': round(grp[-1][2], 1),
                     'g': round(sum(h[3] for h in grp), 2)})
    kurs.insert(0, {'t': max(since, stunden[0][0]), 'p': round(stunden[0][1], 1), 'g': 0.0})

    # Tage: BTC gestiegen oder gefallen (Schluss der letzten Stunde vor Tagesende gegen die vor Tagesbeginn)
    def kurs_bei(t):
        best = None
        for t0, _, _, _, c in kerzen:
            if t0 + 3600 <= t or best is None:
                best = c
            else:
                break
        return best
    steigt, faellt = [0.0, 0], [0.0, 0]
    for i, d in enumerate(tage):
        ende = tage[i + 1]['t'] if i + 1 < len(tage) else now
        a, e = kurs_bei(d['t']), kurs_bei(ende)
        if a and e:
            x = steigt if e >= a else faellt
            x[0] += d['v']
            x[1] += 1
    beste = max(out_b, key=lambda x: x['gewinn'])
    schlechteste = min(out_b, key=lambda x: x['gewinn'])
    return {'step': step, 'baender': out_b, 'kurs': kurs, 'jetzt': round(kerzen[-1][4], 1),
            'beste': beste if beste['gewinn'] > 0 else None, 'schlechteste': schlechteste if schlechteste['gewinn'] < 0 else None,
            'steigt': {'gewinn': round(steigt[0], 2), 'tage': steigt[1]},
            'faellt': {'gewinn': round(faellt[0], 2), 'tage': faellt[1]}}


def verlauf(konten, kerzen, now):
    """Ganzer Verlauf fuer den BTC-Chart mit Bot-Oszillator: je BTC-Stunde [t, open, high, low, close, gewinn],
    ab dem ersten Wert der mitzaehlenden Konten. Den Oszillator rechnet die App (Fenster waehlbar)."""
    mit = [k for k in konten if k['zaehlt'] and k['pts']]
    if not mit:
        return []
    erster = min(k['pts'][0][0] for k in mit)
    kerzen = [k for k in kerzen if k[0] + 3600 > erster and k[0] < now]
    if not kerzen:
        return []
    gew = stunden_gewinn(konten, kerzen, erster, now)
    return [[k[0], k[1], k[2], k[3], k[4], round(g, 4)] for k, g in zip(kerzen, gew)]


def lade_sim(path, cache={}):
    """Simulation 'heutige Bots ab 01.01.' (data/sim_2026.json, vom Desktop erzeugt). Neu gelesen, wenn sich die Datei aendert."""
    try:
        m = os.path.getmtime(path)
    except OSError:
        return None
    if cache.get('m') != m:
        with open(path, encoding='utf-8') as f:
            cache['d'], cache['m'] = json.load(f), m
    return cache['d']


START_SIM = 100.0   # Startkapital je Bot am 01.01. in der Simulation (wie die Nachsimulation 2026)


def mit_sim(teile, sim_bot, ab, bis):
    """Gewinnverlauf 'heutiger Bot ab 01.01.': Start mit START_SIM USDT, bis 'bis' die simulierten Stundenrenditen mit
    Zinseszins, danach die echten Ergebnisse in Prozent (Gewinnzuwachs / Kontostand davor) auf diesen Stand weiter-
    gerechnet. teile: [(pts, von, bis_t)] zeitlich geordnet -- je Abschnitt die Quelle, die damals galt (Papierkonto
    oder Bitget-Konto, siehe modus_abschnitte); pts = [(t, gewinn_kum, kontostand, einzahlungen_kum)], darf leer sein.
    Liefert (punkte, faktor): faktor = simuliertes Kapital jetzt / echter Kontostand der letzten Quelle jetzt."""
    eq, out = START_SIM, [(ab, 0.0, START_SIM, 0.0)]
    for i, r in enumerate(sim_bot['r']):
        if r:
            eq *= 1 + r
            out.append((ab + (i + 1) * 3600, eq - START_SIM, eq, 0.0))
    out.append((bis, eq - START_SIM, eq, 0.0))
    real = None
    for pts, von, bis_t in teile:
        if not pts:
            continue
        von = max(von, bis)
        _, p = _stand(pts, von)
        if p is None:
            p = pts[0]
        g0, bal = p[1], p[2]
        for t, g, b, _ in pts:
            if t <= von or t <= p[0] or t > bis_t:
                continue
            if bal and bal > 1:
                eq *= 1 + (g - g0) / bal
            out.append((t, eq - START_SIM, eq, 0.0))
            g0, bal = g, b
        real = pts[-1][2]
    return out, (eq / real if real and real > 1 else 1.0)


def modi_merken(path, bots, modi=None, now=None):
    """Papier/Echtgeld-Wechsel je Bot mit Zeitpunkt merken (data/modi.json: {bot: [[ts, 'papier'|'echtgeld'], ...]}).
    Damit setzt die Gewinn-Anzeige den Verlauf eines umgeschalteten Bots aus den richtigen Quellen zusammen."""
    if modi is None:
        try:
            with open(path, encoding='utf-8') as f:
                modi = json.load(f)
        except (OSError, ValueError):
            modi = {}
    neu = False
    for b in bots:
        m = b.get('modus')
        if not b.get('sw') or b.get('twin_of') or m not in ('papier', 'echtgeld'):
            continue
        h = modi.setdefault(b['name'], [])
        if not h or h[-1][1] != m:
            h.append([int(now or time.time()), m])
            neu = True
    if neu:
        tmp = path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(modi, f)
        os.replace(tmp, path)
    return modi


def modus_abschnitte(hist, ab, ende):
    """[(modus, von, bis)] ab 'ab' aus der Wechsel-Liste; vor dem ersten Eintrag gilt dessen Modus."""
    if not hist:
        return []
    out, m, t0 = [], hist[0][1], ab
    for ts, mm in hist[1:]:
        if ts > t0 and mm != m:
            out.append((m, t0, ts))
            t0 = ts
        m = mm
    out.append((m, t0, ende))
    return out
