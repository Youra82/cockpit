# Bot-Cockpit

Übersicht der aktiven Bitget-Bots fürs iPhone: **ltbbot, stbot, mbot, zerobot, fibot, dnabot**.
Eine Web-App, die auf dem iPhone im Vollbild mit eigenem Symbol läuft, wie eine richtige App.

**Nur lesend – mit einer Ausnahme: dem Notaus** (siehe unten). Sonst sendet das Cockpit keine Orders, storniert nichts und schreibt in keine Bot-Datei.

![Übersicht, Bot-Detail, Auswertung und Alarme auf dem iPhone](docs/screens.png)

<sub>Alle Bilder zeigen Beispielzahlen, keine echten Kontostände.</sub>

## Was es zeigt

| Seite | Inhalt |
|---|---|
| Übersicht | Gesamtkapital, realisiert heute + offen = zusammen, Kurve, Liste der Bots, **alle offenen Positionen** (Mini-Preisleiter, Abstand zum SL, Trailing-Start; bei zerobot lila Marke = nächster Renko-Gegenstein: schließt eine Kerze jenseits davon, steigt der Bot beim nächsten Lauf aus, mit Betrag. Kette aus `artifacts/db/ear_brick_state_*.json` nur gelesen und mit den seither geschlossenen Kerzen nachgerechnet, `renko.py`; bei evobot BTC-Trend/Unlock-Short lila Marke = Tagesschluss-Schwelle für den Ausstieg: SMA50/200 aus Binance-Tageskerzen bzw. SMA10 aus Bitget-Tageskerzen, gleiche Regel wie evobot, Balken ohne SL auf Einstieg/Kurs/Marke gezoomt), **BTC-Kanal** (BTC-1h-Kerzen, dahinter grün/rot je nach Plus/Minus der Bots bei diesem Kurs, rechte Skala in USDT, Nulllinie je Bot, erster Stop / alle Stops / erstes Ziel mit Betrag; BTC-Marke antippen oder schieben bis ±20 %: Betrag, Stops/Ziele die greifen, je Bot jetzt und dort. Ein Modell: Beta getrennt für BTC fällt/steigt. Graues Band = Streuung an echten Tagen seit 2020, an denen BTC ähnlich lief, mit den tatsächlichen Tagesbewegungen jedes offenen Coins inkl. Tagestief/-hoch für die Stops; Kursgeschichte öffentlich von Bitget, gespeichert in data/szenario_kurse.json) und **Funding-Uhr** |
| Bot-Detail | Kontostand mit Kurve, offene Positionen mit **Preisleiter** (SL, Einstieg, Kurs, TP, Liquidation auf einer Achse), wartende Orders, letzte Trades, Gewinn und Verlust je Coin, Git-Version |
| Auswertung | Ziel (in der App änderbar), **Monatsrückblick** zum Wischen, **Botbarometer**-Link, **Bot-Zeugnis** (Note A–E je Bot), **Bots gegen BTC halten**, **Ziel-Prognose**, **Gebühren-Spiegel**, **Marktphase** (BTC über/unter 50-Tage-Schnitt und wie deine Bots darin abschneiden), **Live gegen Backtest** (Ampel aus dem täglichen Check jedes Bots), Rückgang vom Höchststand, Bot-Rennen (alle starten bei 100), Kalender mit Gewinn pro Tag, Wasserfall Kursgewinn → Gebühren → Funding → Netto, jeder Trade als Punkt (Haltedauer × Ergebnis), Heatmap Wochentag × Uhrzeit, offene Positionen je Coin mit Long/Short, Gewinn je Coin und Bot, letzte Trades. Alle Grafiken antippbar |
| Trade | Jeder Trade in den Listen ist antippbar: Kerzenchart mit Einstieg und Ausstieg, Ergebnis, Gebühren, Funding. fibot-Trades zusätzlich mit ihren Randbedingungen: Kanal, Punkt A und B, Fib-Zone, Limit, Stop, Ziel und Chance/Risiko. Zoomen mit zwei Fingern, Mausrad oder Knöpfen (− + ◀ ▶ Trade Alles); bei fibot reicht Rauszoomen über alle 600 Kerzen, die der Bot gesehen hat |
| Alarme | Bot läuft nicht, Position ohne Stop-Loss, Liquidation vor Stop-Loss, gleicher Coin in mehreren Bots (Klumpenrisiko), Bitget-Abfrage fehlgeschlagen. Darunter **Mitteilungen** (an/aus je Art) und die **Zeitleiste** der letzten 7 Tage: eröffnet, geschlossen, Stop verschoben, Ein-/Auszahlung, Alarm |
| Server | Prozessor, RAM, Speicher, Laufzeit, Version und letzter Lauf jedes Bots. **Siri**: Adresse für einen Kurzbefehl „Wie stehen meine Bots?“ (eigener Lese-Schlüssel, gibt nur diesen einen Satz frei) |

<table>
<tr>
<td align="center" width="33%"><img src="docs/bot.png" width="250" alt="Bot-Detail"><br><b>Bot-Detail</b><br><sub>Positionen mit SL, TP und Abstand zur Liquidation</sub></td>
<td align="center" width="33%"><img src="docs/auswertung.png" width="250" alt="Auswertung"><br><b>Auswertung</b><br><sub>Ziel, Gewinn pro Tag, Kosten, alle Trades</sub></td>
<td align="center" width="33%"><img src="docs/server.png" width="250" alt="Server"><br><b>Server</b><br><sub>Auslastung und Stand jedes Bots</sub></td>
</tr>
</table>

## Stört es die Bots?

Nein.

![Datenfluss: Bots handeln auf Bitget, das Cockpit liest nur mit, das iPhone fragt nur das Cockpit](docs/ablauf.svg)

![Takt: Bots zur vollen Minute, Cockpit auf Sekunde 30](docs/takt.svg)

- Der Server fragt Bitget **einmal pro Minute pro Konto** ab, versetzt auf Sekunde 30, damit es nicht mit den Bot-Läufen zur vollen Minute zusammenfällt. Das sind etwa 5 Anfragen pro Minute und Konto, weit unter Bitgets Grenze von mehreren Anfragen **pro Sekunde**. Geschlossene Trades werden nur alle 10 Minuten geholt.
- Das iPhone fragt nur diesen Server ab, nie Bitget direkt. Wie oft die App offen ist, ändert nichts an der Last bei Bitget.
- Ob ein Bot läuft, erkennt das Cockpit am Zeitpunkt seiner letzten Log-Datei in `logs/`. Diese Dateien werden nur gelesen.
- Der Server ist ein eigener Prozess und braucht etwa 50–80 MB RAM. Stürzt er ab, laufen die Bots weiter.

Die API-Schlüssel kommen aus der `secret.json` des jeweiligen Bots. Nutzen zwei Bots denselben Schlüssel, erkennt das Cockpit das und zählt das Konto nur einmal.

**Bots erkennen und ein-/ausblenden:** Das Cockpit findet jeden Bot-Ordner neben sich, der eine `secret.json` hat (alle 10 Minuten neu, also auch frisch installierte Bots), dazu Papierkonten wie evobot. Unter **System → Bots im Cockpit** schaltest du jeden Bot an oder aus. Ein ausgeblendeter Bot zählt nirgends mit: nicht im Gesamtkapital, nicht bei Positionen und Alarmen, nicht in der Auswertung. Er wird auch nicht bei Bitget abgefragt, außer du schaltest „Kritische Alarme ausgeblendeter Bots trotzdem melden“ ein. Neu gefundene Bots starten ausgeblendet. Gespeichert wird das in `data/bots.json`. Beim ersten Start sind die Bots aus `config.json` (und evobot) angezeigt, alle anderen ausgeblendet.

**Neue Papier-Bots ohne Änderung am Cockpit:** Ein Bot mit `"echtgeld": {...}` in seiner `settings.json` und einem Papierkonto unter `artifacts/papier/konto.json`, `data_papier/konto.json` oder `data/papier/konto.json` (gemeinsames `papier.py`) wird automatisch als Papier/Echtgeld-Bot erkannt. Liegt das Konto woanders oder hat es ein anderes Format, legt der Bot eine `cockpit.json` in seinen Ordner:

```json
{"papier": "pfad/im/bot/konto.json", "format": "std", "takt_min": 15, "ohne_sl": false, "echtgeld_standard": false, "nur_papier": false}
```

`format`: `std` (papier.py), `evo`, `listing` oder `kbot`. Auch so erkannte Bots starten ausgeblendet und werden erst gezählt, wenn du sie unter System einschaltest.

## Geldfluss

Übersicht → Karte **Geldfluss** unter dem Botbarometer (ganze Seite `#/geldfluss`, auch über Auswertung → Markt). Nur Lagebild, kein Signal (ETF-Zuflüsse am 23.10. geprüft: sagen den BTC-Kurs des Folgetags nicht voraus).

- **US-Spot-BTC-ETFs:** Zu- und Abflüsse je Tag (30 Tage), Summe 7/30 Tage, Bestand. Quelle tftc.io (SoSoValue/Farside), stündlich nachgesehen.
- **Zwangsliquidationen Long/Short:** 24 Stunden, alle Coins, aus den Tagesdateien des evobot-Rekorders (`evobot/data/rec/liq`, Binance). Läuft der Rekorder nicht (status.json älter als 15 min), ersatzweise OKX BTC/ETH/SOL der letzten Stunde.
- **Futures-Geld:** Open Interest BTC (Binance) 24 h gegen den BTC-Kurs, Anteil der Long-Konten.
- **Lage-Zeile:** rot „Abfluss“ bzw. grün „Zufluss“, wenn ETF (7 Tage), Liquidationen und Futures-Geld in dieselbe Richtung zeigen, sonst „Gemischt“. Alles öffentlich, die Bots werden nicht abgefragt; neu alle 5 Minuten (`/api/flow`).

## Gewinn-Anzeige

Übersicht → Karte **Gewinn-Anzeige** über dem Gesamtkapital: Urteil, Summe und Zeiger mit Zeitraum und Datenquelle der Seite (Standard: heutige Bots ab 1.1.), ohne Zeile heute/7/30 Tage. Ganze Seite `#/gesamt`, auch über Auswertung → Bots. Sie beantwortet eine Frage: Verdienen die Bots zusammen Geld oder verlieren sie welches?

- **Wer zählt:** Alle Echtgeld-Bots zählen von selbst mit. Papier-Bots (auch Zwillinge) lassen sich auf der Seite jederzeit dazuschalten, und jeder Bot lässt sich wieder abwählen. Die Auswahl steht in `data/gesamt.json`. Bots mit gemeinsamem Konto zählen einmal, ausgeblendete Bots stehen nicht in der Liste.
- **Echtgeld:** Grundlage ist der Bitget-Kontoauszug. Gewinn sind alle Buchungen außer Ein- und Auszahlungen, also Trades, Gebühren, Funding und Liquidationen. **Papier:** Grundlage ist der Verlauf des Papierkontos.
- **Satz „verdienen/verlieren“:** Er richtet sich nach realisiert im Zeitraum plus offen jetzt.
- **Zeiger:** Er zeigt den t-Wert der Tagesergebnisse. Ab ±2 ist das Ergebnis deutlich, zwischen −1 und +1 kann es noch Zufall sein.
- **Auf der Seite:** Zeiträume Heute / 7 / 30 / 90 Tage / Ab 1.1. / Alles (oder das globale Startdatum), die aufsummierte Gewinnkurve, Balken je Tag (ab 120 Tagen je Woche) und je Bot das Ergebnis mit Schalter.
- **BTC-Chart mit Bot-Oszillator:** Oben stehen BTC-Kerzen (orange), darunter der Oszillator von −100 bis +100. Er ist berechnet als (Gewinne − Verluste) ÷ (Gewinne + Verluste) aller mitzählenden Bots im Fenster 1, 3 oder 7 Tage, gewichtet nach USDT. Er funktioniert wie ein RSI um die Nulllinie. Über +50 bzw. unter −50 ist der BTC-Bereich grün bzw. rot hinterlegt. Zoomen geht mit zwei Fingern, Mausrad oder −/+, Schieben mit Maus, zwei Fingern oder ◀ ▶, dazu die Ansichten 1W/1M/3M/Alles. Die drei besten und schlechtesten Phasen lassen sich antippen, dann springt der Chart dorthin. Grundlage ist der ganze Verlauf je BTC-Stunde (`/api/gesamt/verlauf`, Stundengewinn aller Konten). Den Oszillator rechnet die App.
- **Gewinn nach BTC-Kurs:** Links steht die BTC-Kurve des Zeitraums. Ihre Abschnitte sind grün, wenn die Bots in dieser Zeit verdient haben, und rot, wenn sie verloren haben. Rechts steht je BTC-Preisband die Summe, die die Bots verdient oder verloren haben, während BTC dort stand: Jede Stunde zählt beim BTC-Kurs dieser Stunde. Dazu kommen das beste und das schlechteste Band sowie das Ergebnis an Tagen mit steigendem gegenüber fallendem BTC. Die BTC-Stundenkerzen sind öffentlich (Bitget) und liegen dauerhaft in `data/btc_1h.json`. Nachgeladen wird nur, was fehlt.
- **Heutige Bots ab 1.1. (Standard) / Nur echte Daten:** Die echten Konten reichen nur bis Anfang August zurück, und die Bots liefen damals noch anders eingestellt. Deshalb zeigt die Anzeige standardmäßig die **heutigen** Bots ab 01.01.2026. Bis 08.12. ist das eine Simulation: Jeder Bot läuft mit seinem eigenen Backtester und der wöchentlichen Portfolio-Auswahl wie live, die Teamwahl wird auf CUDA gerechnet, mbot mit dem Pool von 132 Configs (Stand 10.12.) und Live-Positionsgröße. Ab 09.12. kommen die echten Kontodaten vom Mini-PC. Jeder Bot startet am 01.01. mit 100 USDT, mit Zinseszins (wie die Nachsimulation 2026). Ab 09.12. werden die echten Ergebnisse des Kontos in Prozent auf diesen Stand weitergerechnet, das offene Ergebnis ebenso. Die Beträge im Sim-Modus sind deshalb nicht der echte Kontostand. In Kurve, Tagesbalken und Oszillator ist der simulierte Teil markiert (grau hinterlegt bzw. blass, Band „simuliert“). Bei mbot, fibot und evobot wurden die heutigen Configs teils auf 2026 ausgesucht, deshalb fällt die Simulation dort zu gut aus. Die Datei `data/sim_2026.json` wird auf dem Desktop erzeugt (`D:/botprojekte/forschung/2026-12-10_gewinnanzeige_sim/export_cockpit.py`) und per `scp` in den Datenordner kopiert. Der Server liest sie bei jeder Änderung neu. Fehlt sie, zeigt die Anzeige nur echte Daten. Papier-Bots mit Simulation (fibot, evobot) werden beim Dazuschalten ebenfalls ab 01.01. simuliert. **Umschalten Papier → Echtgeld** erkennt die Anzeige von selbst: Der Bot zählt dann als Echtgeld-Bot. Das Cockpit merkt sich jeden Wechsel mit Zeitpunkt in `data/modi.json` und setzt den echten Teil abschnittsweise zusammen: Papierkonto, solange der Bot im Papiermodus war, danach das Bitget-Konto, verkettet in Prozent, damit kein Sprung entsteht.
- **Technik:** Gerechnet wird in `gesamt.py` (`/api/gesamt`, höchstens einmal pro Minute). Umschalten läuft über `POST /api/gesamt`. Es wird nur gelesen, an den Bots ändert sich nichts.

## Botbarometer

Übersicht → Karte **Botbarometer** (ganze Seite unter `#/barometer`, auch über Auswertung → Bots). Bewertet wird jeder im Cockpit **eingeschaltete** Bot, Echtgeld wie Papier, mit 0–100 Punkten auf der Skala Sturm · Regen · Veränderlich · Schön · Sehr schön. Es gibt keine feste Bot-Liste: Ein neuer Bot wird mitbewertet, sobald er eingeschaltet ist.

| Baustein | Gewicht | Woraus |
|---|---|---|
| Ertrag | 35 % | Rendite der letzten 30 Tage (Ein-/Auszahlungen herausgerechnet, jüngere Bots hochgerechnet) |
| Kante | 30 % | t-Wert der Trade-Ergebnisse in 90 Tagen: echte Kante oder Zufall |
| Risiko | 25 % | tiefster Rückgang vom Höchststand in 90 Tagen |
| Kosten | 10 % | Gebühren und Funding im Verhältnis zum Kursgewinn (30 Tage) |
| Gesundheit | nur Abzug | Bot steht, kritische Alarme, Live ≠ Backtest: bis −40, ein stehender Bot zeigt höchstens 35 |

Alle Bausteine sind stufenlos, ohne feste Schwellen. **Vertrauen** (Zahl der Trades, Alter der Daten) zieht die Leistung bei wenig Daten zur Mitte (50). Ein neuer Bot steht deshalb zuerst auf „Veränderlich“. Der **Gesamtzeiger** mittelt die Bots, gewichtet mit Kapital × Vertrauen, Papier getrennt und nur nach Vertrauen. Der gestrichelte Schleppzeiger zeigt den Stand vor 7 Tagen. Je Bot gibt es Tendenz, Verlauf über 30 Tage, Gewicht und eine Kurzempfehlung. Gerechnet wird in `barometer.py` und neu höchstens alle 5 Minuten (`/api/barometer`).

## Installation auf dem VPS

Das Cockpit gehört in **denselben Ordner wie die Bots**, zum Beispiel `/root/cockpit` neben `/root/ltbbot`.
Liegt ein Bot woanders, trägst du in `config.json` beim Bot `"path": "/home/.../bot"` ein.

Das Repo ist **privat**. Der VPS braucht deshalb einmal eine Anmeldung, entweder mit `gh auth login` oder mit einem Token als Passwort beim `git clone`. Das Token bekommst du auf GitHub unter Settings → Developer settings → Fine-grained tokens, mit nur Lesezugriff auf `cockpit`.

```bash
cd ~
git clone https://github.com/Youra82/cockpit.git   # Benutzer: Youra82, Passwort: Token
cd cockpit
bash install.sh          # fragt das App-Passwort ab, prüft die Bot-Ordner, legt den Cron-Eintrag an
tail -f logs/cockpit.log # nach spätestens einer Minute: "Bot-Cockpit läuft auf http://127.0.0.1:8787"
```

Der Server lauscht nur auf `127.0.0.1`, ist also von außen **nicht** erreichbar. Zugang bekommt das iPhone über Tailscale (unten).

## Zugang vom iPhone (Tailscale, kostenlos)

Tailscale baut ein privates, verschlüsseltes Netz zwischen VPS und iPhone. Am VPS wird dafür kein Port geöffnet.

Auf dem VPS:
```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                 # Link öffnen und mit deinem Konto anmelden
sudo tailscale serve --bg 8787    # zeigt die HTTPS-Adresse, z. B. https://vps-name.tailXXXX.ts.net
```

Auf dem iPhone:
1. App **Tailscale** aus dem App Store laden und mit **demselben Konto** anmelden. Verbindung einschalten.
2. In **Safari** die Adresse `https://vps-name.tailXXXX.ts.net` öffnen und mit dem Passwort anmelden.
3. **Teilen** → **Zum Home-Bildschirm**. Ab dann startet das Cockpit wie eine App.

## Mitteilungen aufs iPhone

Das Cockpit kann sich von selbst melden, auch wenn die App zu ist (iOS 16.4 oder neuer).

1. Cockpit **vom Home-Bildschirm** öffnen (in Safari selbst geht es nicht).
2. Seite **System** → **Mitteilungen** → **Mitteilungen einschalten** → erlauben.
3. **Test senden** antippen. Die Mitteilung kommt nach wenigen Sekunden.

**Nachtruhe** (z. B. 23–7 Uhr): in dieser Zeit kommen nur kritische Mitteilungen (Bot läuft nicht, kein Stop-Loss, Liquidation). Außerdem lässt sich jeder Bot einzeln stummschalten. Beides gilt je Gerät.

**Trades exportieren:** System → Trades exportieren → Jahr/Monat → CSV (Semikolon, Dezimalkomma, öffnet in Excel/Numbers). Enthält alle Bots, auch ausgeblendete.

Arten, einzeln abschaltbar: Bot läuft nicht, Position ohne Stop-Loss, Liquidation/Liquidationsgefahr, Klumpenrisiko, Bitget-Fehler (aus), große Trades (ab `push_big_trade_usdt`), Tagesabschluss (ab `push_daily_hour` Uhr), Monatsrückblick am 1.
Ein Alarm wird erst gemeldet, wenn er zwei Abfragen hintereinander besteht, damit die kurze Lücke zwischen Einstieg und SL-Order keine Mitteilung auslöst. Jeder Alarm kommt nur einmal, auch nach einem Neustart.
Gesendet wird über Apples Push-Dienst. Die Schlüssel dafür (`data/vapid.pem`) erzeugt der Server beim ersten Start selbst.

## Live gegen Backtest

Die Ampel zeigt das Ergebnis des täglichen Checks, den jeder Bot selbst rechnet (`daily_live_vs_backtest_check.py`). Der Check schreibt dafür zusätzlich `artifacts/db/reports/latest.json`. Das Cockpit liest nur diese Datei und den verlinkten HTML-Bericht und rechnet keinen eigenen Backtest.
Rot: Einstiege fehlen live oder gibt es nur live. Gelb: Ausstieg weicht ab oder es gibt Hinweise, etwa eine Position ohne SL. Grün: alles gleich. Grau: noch kein oder ein veralteter Bericht (älter als 36 h).

## Notaus

Unter **System → Notaus** gibt es einen einzigen Knopf, der alle Bots mit echtem Geld anhält und glattstellt. Neben den Bot-Einstellungen (nächster Abschnitt) ist es die einzige Stelle, an der das Cockpit etwas verändert.

1. **Anhalten:** In der Crontab des Servers wird jede Zeile, die einen Echtgeld-Bot-Ordner startet, mit `#COCKPIT-NOTAUS ` auskommentiert. Am Bot selbst ändert sich nichts.
2. **Abwarten:** Läuft gerade ein Masterrunner eines dieser Bots, wartet das Notaus bis zu 2 Minuten, bis er fertig ist.
3. **Glattstellen** je Bitget-Konto (Schlüssel des Bots, gleiche Schlüssel nur einmal):
   - Orders löschen, die eine Position eröffnen könnten (Limit, Trigger),
   - alle Positionen per Flash-Close (Market) schließen,
   - danach die restlichen Orders (SL/TP, Trailing) löschen, aber nur auf Coins, deren Position wirklich zu ist. Scheitert das Schließen, bleibt der Stop-Loss stehen.

   Das Ganze läuft bis zu 3 Runden, danach wird neu nachgesehen und gemeldet, was offen bleibt.
4. **Wieder starten** schaltet genau die auskommentierten Zeilen wieder ein. Die Bots laufen ab ihrem nächsten Takt.

- **Wer ist betroffen:** jeder Bot mit `secret.json` im Echtgeld-Modus, auch ausgeblendete, denn es geht um echtes Geld und nicht um die Anzeige. Papier-Bots bleiben unberührt. Die Vorschau zeigt vor dem Auslösen jeden Bot, seine Cron-Zeilen und die offenen Positionen.
- **Nicht anhaltbar:** Bots, die als systemd-Dienst laufen (evobot, titanbot, kapbot), hält das Notaus nicht an. Stehen sie auf Echtgeld, wird ihr Konto trotzdem geleert, die Vorschau sagt das vorher.
- **Absicherung:** Login **und** eine eigene 6-stellige Notaus-PIN (`data/notaus_pin`, legt `install.sh`/`update.sh` bzw. der Server beim ersten Start zufällig an), dazu ein Bestätigungs-Schalter und eine Rückfrage. Nach 5 falschen PINs ist 15 Minuten gesperrt. PIN anzeigen: `cat ~/cockpit/data/notaus_pin`, ändern: `echo 482913 > ~/cockpit/data/notaus_pin`.
- **Protokoll:** Jeder Schritt steht in der App (System → Notaus), in der Zeitleiste und kommt als Mitteilung „Notaus“ (kritisch, auch in der Nachtruhe). Solange das Notaus aktiv ist, zeigt die Übersicht einen roten Balken, und für die angehaltenen Bots gibt es keinen Alarm „Bot läuft nicht“.

## Bot-Einstellungen

Auf der Seite jedes Bots gibt es den Abschnitt **Einstellungen** (auf der Seite eines Zwillings: die Einstellungen des Echtgeld-Bots). Dort lassen sich die wichtigsten Felder seiner `settings.json` ändern. Angeboten wird ein Feld nur bei Bots, die es wirklich auswerten:

| Feld | Eintrag in `settings.json` | Bots |
|---|---|---|
| Echtgeld (aus = Papier) | `echtgeld.aktiv` | fibot, jaegerbot, zockerbot, evobot, titanbot, hybridbot (Bots mit echtem Papiermodus) |
| Papier-Zwilling | `echtgeld.zwilling` | mbot, stbot, zerobot, dnabot, ltbbot, fibot, jaegerbot, zockerbot, titanbot |
| Max. offene Positionen | mbot/jaegerbot `live_trading_settings.max_open_positions`, zockerbot `max_positionen`, ltbbot `live_trading_settings.max_concurrent_positions` (leer = keine Grenze) | wirkt ab dem nächsten Takt |
| | stbot/zerobot/fibot `live_trading_settings.max_open_positions` | nur Teamgröße der nächsten Auto-Optimierung |
| Auto-Optimierer | `optimization_settings.enabled` | mbot, stbot, zerobot, ltbbot, fibot |

- **Absicherung:** Login **und** Notaus-PIN bei jeder Änderung (die PIN bleibt 5 Minuten im Speicher der geöffneten Seite, gespeichert wird sie nicht). Echtgeld nur, wenn der Bot einen API-Schlüssel hat, und nur nach Rückfrage. Werte werden geprüft (Positionen 1–50).
- **Schreiben:** atomar (Hilfsdatei + Umbenennen). Format, Einrückung und Reihenfolge bleiben, es ändert sich nur die eine Zeile. Der Bot liest den Wert bei seinem nächsten Lauf.
- **Nach Updates:** Manches `update.sh` setzt `settings.json` aus dem Repo zurück. Das Cockpit merkt sich jede Änderung in `data/einstellungen.json` und prüft bei jeder Abfrage (jede Minute): Steht im Bot wieder der Repo-Wert oder ist der Git-Stand neu, trägt es den eigenen Wert wieder ein und meldet „Nach Update wiederhergestellt“. Hat jemand den Wert von Hand auf etwas anderes gesetzt, gilt die Handänderung und das Cockpit vergisst seinen Wert.
- **Protokoll:** jede Änderung in der Zeitleiste und als Mitteilung „Bot-Einstellung geändert“.

## Aktualisieren

```bash
cd ~/cockpit && bash update.sh
```
`config.json` (Passwort, Bot-Liste) und `data/` (Kapitalverlauf, Trades) bleiben dabei erhalten.

## Einstellungen (`config.json`)

| Schlüssel | Bedeutung |
|---|---|
| `password` | App-Passwort (Pflicht) |
| `bots` | Bots mit `cycle_minutes` (bestimmen die feste Reihenfolge und den Takt). Wird ein Bot länger als 3 Zyklen (mindestens 20 min) nicht ausgeführt, gilt er als „läuft nicht“. Weitere Bot-Ordner findet das Cockpit selbst, siehe oben |
| `bots_dir` | Ordner, in dem die Bots liegen (Standard: eine Ebene über dem Cockpit) |
| `goal_usdt`, `goal_start_date`, `goal_date` | Startwerte für den Ziel-Balken auf der Seite Auswertung. In der App unter **System → Ziel** anpassbar, das wird in `data/goal.json` gespeichert und hat Vorrang |
| `poll_seconds`, `poll_offset_seconds` | Abfragetakt (Standard: 60 s, auf Sekunde 30) |
| `push_big_trade_usdt` | ab diesem Betrag (Gewinn oder Verlust) gibt es eine Mitteilung „großer Trade“ (Standard 5) |
| `push_daily_hour` | Uhrzeit des Tagesabschlusses (Standard 21) |
| `notaus_pin` | Notaus-PIN fest vorgeben (Standard leer = `data/notaus_pin`) |

## Grenzen der ersten Version

- Die Kapitalkurve reicht beim ersten Start **90 Tage zurück**. Sie wird aus Bitgets Kontoauszug gebaut (`/api/v2/mix/account/bill`), etwa 10 Abfragen pro Konto, einmalig. Danach kommen nur die neuen Einträge dazu, und alle 5 Minuten wird ein eigener Kontostand gespeichert.
- **Gewinn** rechnet Ein- und Auszahlungen heraus (Kontoauszug-Typ `trans…`). **Kontostand** zeigt den echten Verlauf mit Einzahlungs-Sprüngen.
- Die Kurve zeigt den **realisierten** Kontostand, also ohne offene Positionen. Kontoauszug und eigene Messungen zählen damit dasselbe, es gibt keinen Sprung am Übergang. Den offenen Gewinn zeigt die Übersicht separat: **Realisiert heute + Offen jetzt = Zusammen**.
- **Heute** beginnt um 0 Uhr, passend zu „Realisiert heute“. Ein Finger auf der Kurve zeigt Wert und Zeitpunkt an dieser Stelle.
- Liquidationen aus dem Kontoauszug (`burst_…`) der letzten 7 Tage erscheinen als Alarm.
- Die Trade-Historie wird beim ersten Start mit den letzten 100 geschlossenen Positionen pro Konto gefüllt und wächst danach weiter.
- Widgets für den Home-Bildschirm gibt es für Web-Apps unter iOS nicht.
- Der Trade-Chart zeigt Einstieg und Ausstieg. SL und TP eines geschlossenen Trades speichert Bitget in der Trade-Historie nicht, deshalb fehlen sie dort.
- Ausnahme fibot: `fibot_setup.py` rechnet beim ersten Öffnen mit fibots eigener Python-Umgebung und fibots eigener Rechnung (`plan_both`) die Einstiegskerze nach (600 öffentliche Kerzen davor, Strategie-Config des Coins) und liefert Kanal, A, B, Zone, Limit, Stop und Ziel. Passt das nachgerechnete Limit nicht auf ±0,5 % zum echten Einstieg (z. B. Config seitdem geändert), erscheint nur der normale Chart mit Hinweis. Ergebnis je Trade in `data/setups.json`.
