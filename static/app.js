'use strict';
// Bot-Cockpit Oberflaeche: holt /api/state alle 30 s und zeichnet die Ansicht passend zur URL (#/...).

const app = document.getElementById('app');
const tabs = document.getElementById('tabs');
let state = null;
let loading = false;
const ui = { range: '1M', mode: 'gewinn' };
let navCount = 0;   // Wechsel innerhalb der App: erst dann fuehrt "Zurueck" per history.back() sicher in die App zurueck
// Tab-Seiten (Positionen, Alarme, Auswertung, System) zeigen "Zurueck", wenn sie ueber einen Link erreicht wurden
// (z. B. Alarm-Leiste, Positions-Karte, "System ›") -- ueber die Tab-Leiste nicht, die ist selbst die Navigation.
let viaTab = false, linkNav = false;
const linkBack = () => linkNav && navCount > 0;

// Merker je Geraet: eingeklappte Abschnitte, Sortierung der Bots, Erklaertexte, gewaehlter Auswertungs-Bereich
const pref = (() => { try { return JSON.parse(localStorage.getItem('cockpit.ui') || '{}') || {}; } catch (e) { return {}; } })();
pref.fold = pref.fold && typeof pref.fold === 'object' ? pref.fold : {};
function savePref() { try { localStorage.setItem('cockpit.ui', JSON.stringify(pref)); } catch (e) { /* gesperrt: gilt nur bis zum Neuladen */ } }
const isFolded = (key, def) => (key in pref.fold ? pref.fold[key] : def);

// "Seit deinem letzten Besuch": wann die App zuletzt verlassen wurde (je Geraet). Karte erscheint ab 10 min Abwesenheit.
let sinceTs = pref.lastVisit || null, sinceHidden = false;
function markLeave() { pref.lastVisit = Math.floor(Date.now() / 1000); savePref(); }
const showSince = () => sinceTs && !sinceHidden && Date.now() / 1000 - sinceTs > 600;

// Letzter Stand fuer "ohne Verbindung" (Tailscale aus, Server weg): wird nach jedem erfolgreichen Abruf gemerkt
let offline = false;
function cacheState(s) { try { localStorage.setItem('cockpit.state', JSON.stringify(s)); } catch (e) { /* voll/gesperrt */ } }
function cachedState() { try { return JSON.parse(localStorage.getItem('cockpit.state') || 'null'); } catch (e) { return null; } }

// Globales Startdatum fuer alle Grafiken (gemerkt je Geraet). Gesetzt -> ersetzt den Zeitraum-Umschalter.
const fromQ = () => (pref.from ? `&from=${pref.from}` : '');
const isToday = () => ui.range === '1T' && !pref.from;
function setFrom(v) {
  pref.from = v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  savePref();
  for (const k in apiCache) delete apiCache[k];   // Zwischenspeicher passt nicht mehr zum Zeitraum
  render();
}
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Kalender-Knopf in der Zeitraum-Leiste: unsichtbares Datumsfeld darueber oeffnet die Datumsauswahl des iPhones.
// Gesetzt: "ab 01.10." + Knopf zum Zuruecksetzen.
const CAL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const fromLabel = () => (pref.from ? `${pref.from.slice(8, 10)}.${pref.from.slice(5, 7)}.${pref.from.slice(2, 4)}` : '');
const calBtn = () => `<label class="calbtn${pref.from ? ' on' : ''}">${CAL_ICON}${pref.from ? `<span>ab ${fromLabel()}</span>` : ''}
  <input type="date" data-from value="${pref.from || ''}" max="${todayIso()}" aria-label="Startdatum für alle Grafiken wählen"></label>
  ${pref.from ? '<button type="button" class="calx" data-fromclear aria-label="Startdatum entfernen">✕</button>' : ''}`;

// ------------------------------------------------------------------ Helfer
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 2) => v == null || isNaN(v) ? '—' : Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
// Null (gerundet) als ruhiger Strich statt "±0,00"
const isZero = (v, d = 2) => Math.abs(v) < 0.5 * 10 ** -d;
const signed = (v, d = 2) => v == null || isNaN(v) ? '—' : isZero(v, d) ? '–' : (v > 0 ? '+' : '−') + nf(Math.abs(v), d);
const cls = (v) => v == null || isNaN(v) || isZero(v) ? 'muted' : v > 0 ? 'up' : 'down';
const price = (v) => v == null ? '—' : nf(v, v >= 100 ? 2 : v >= 1 ? 4 : Math.max(6, Math.min(10, 3 - Math.floor(Math.log10(Math.abs(v) || 1)))));
const coin = (sym) => String(sym || '').split(':')[0].split('/')[0];   // nur der Coin: "BTC/USDT:USDT" -> "BTC"
const SKEL = '<div class="skel" role="status" aria-label="lädt"></div>';
function ago(ts) {
  if (!ts) return 'unbekannt';
  const s = Date.now() / 1000 - (ts > 1e11 ? ts / 1000 : ts);
  if (s < 60) return `vor ${Math.max(1, Math.round(s))} s`;
  if (s < 3600) return `vor ${Math.round(s / 60)} min`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} h`;
  return `vor ${Math.round(s / 86400)} T`;
}
const timeStr = (ms) => new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const icon = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
};

async function api(path, opts) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts });
  if (r.status === 401) { showLogin(); throw new Error('login'); }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Summen ueber Konten: Bots mit gemeinsamem Schluessel nur einmal zaehlen
function totals(bots) {
  const counted = new Set();
  const t = { equity: 0, upnl: 0, pnl: 0, positions: 0, trades: 0, running: 0, keyed: 0 };
  for (const b of bots) {
    if (b.running) t.running++;
    if (!b.has_key) continue;
    t.keyed++;
    if (b.shared_with.some((n) => counted.has(n))) continue;
    counted.add(b.name);
    t.equity += b.equity || 0; t.upnl += b.upnl || 0; t.pnl += b.pnl_today || 0;
    t.positions += b.positions.length; t.trades += b.trades_today || 0;
  }
  return t;
}

// Realisiert + offen = zusammen, in drei beschrifteten Spalten
function pnlSplit(real, open, key = 'tot') {
  const sum = (real || 0) + (open || 0);
  // data-k: Wert leuchtet kurz auf, wenn er sich seit dem letzten Abruf geaendert hat
  const col = (label, v, hint, k) => `<div data-k="${key}:${k}"><span class="lbl">${label}</span><b class="${cls(v)}">${signed(v)}</b><small>${hint}</small></div>`;
  return `<div class="split">
    ${col('Realisiert heute', real, 'seit 0 Uhr', 'r')}
    <i>+</i>${col('Offen jetzt', open, 'laufende Trades', 'o')}
    <i>=</i>${col('Zusammen', sum, 'falls jetzt zu', 'z')}</div>`;
}

// Zeitraum- und Modus-Umschalter ueber jedem Diagramm
function chartControls() {
  const btns = (key, opts) => opts.map(([v, l]) => `<button type="button" data-${key}="${v}" class="${ui[key] === v ? 'on' : ''}">${l}</button>`).join('');
  // Mit Startdatum: statt Heute/1W/1M/90T nur "ab Datum ✕" (gilt fuer alle Grafiken)
  const range = pref.from ? calBtn() : `${btns('range', [['1T', 'Heute'], ['1W', '1W'], ['1M', '1M'], ['Alles', '90T']])}${calBtn()}`;
  // Wertfeld fuer den Finger auf der Kurve: fester Platz oben rechts, damit der Finger es nicht verdeckt
  return `<div class="ctrls">
    <div class="seg sm" role="group" aria-label="Kurvenart">${btns('mode', [['gewinn', 'Gewinn'], ['konto', 'Konto']])}</div>
    <div class="seg sm" role="group" aria-label="Zeitraum">${range}</div>
    <div class="stip" aria-live="polite"></div></div>`;
}

// Kapitalkurve mit Markierungen. ex = { trades, transfers, open } (alles optional):
// Trades als Punkte, Ein-/Auszahlungen als Faehnchen, Hoch/Tief, gestrichelt "realisiert + offen".
function chartWithSummary(points, ex = {}) {
  if (!points || points.length < 2) return chartSvg(points);
  const comb = combLine(points, ex.open);
  const sc = chartScale(points, false, comb);
  const first = points[0], last = points[points.length - 1];
  const diff = last.v - first.v, pct = first.v ? diff / first.v * 100 : null;
  const combLast = comb ? comb.filter((v) => v != null).pop() : null;
  const lab = (t) => (isToday() ? new Date(t * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
    : new Date(t * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }));
  const labels = sc.ticks.map((v) => nf(v, sc.dec));
  const axis = labels.map((l, k) => `<span style="top:${(sc.y(sc.ticks[k]) / sc.H * 100).toFixed(2)}%">${l}</span>`).join('');
  const mk = chartMarks(points, ex, sc);
  const legend = [mk.nTrades ? '<span><i class="lg up"></i>Gewinn-Trade</span><span><i class="lg down"></i>Verlust-Trade</span>' : '',
    mk.nFlags ? '<span><b class="lgf">⚑</b>Ein-/Auszahlung</span>' : '', comb ? '<span><i class="lgd"></i>inkl. offener Positionen</span>' : ''].join('');
  // Breite nach laengster Zahl, damit die Kurve daneben bleibt
  return `<div class="chartwrap"><div class="yaxis" style="width:${Math.max(...labels.map((l) => l.length))}ch" aria-hidden="true">${axis}</div>
    <div class="scrub">${chartSvg(points, false, comb)}${mk.html}
      <i class="sline" hidden></i><i class="sdot" hidden></i></div></div>
    <div class="xaxis"><span>${isToday() ? '0 Uhr' : lab(first.t)}</span><span>${lab(points[Math.floor(points.length / 2)].t)}</span><span>heute</span></div>
    <div class="cdiff"><b class="${cls(diff)}">${signed(diff)} USDT${pct != null ? ` · ${signed(pct, 1)} %` : ''}</b>${comb ? ` <span class="muted">· inkl. offen <b class="${cls(combLast - first.v)}">${signed(combLast - first.v)}</b></span>` : ''}</div>
    ${legend ? `<div class="clegend">${legend}</div>` : ''}
    <span class="lbl">Kurve = realisierter Kontostand${comb ? ' (durchgezogen), gestrichelt mit offenen Positionen' : ', ohne offene Positionen'}${ui.mode === 'gewinn' ? ', Ein- und Auszahlungen herausgerechnet' : ''}. Finger über die Kurve zeigt Wert und Trades.</span>`;
}

// Je Kurvenpunkt realisiert + offenes Ergebnis zu diesem Zeitpunkt (gleiches Raster wie die Kurve).
// Lücke (Cockpit aus, Konto nicht gemessen; ältere Zeit noch ohne Aufzeichnung): Linie setzt aus statt alten Wert fortzuschreiben.
function combLine(points, open) {
  if (!open || open.length < 2) return null;
  let step = Infinity;
  for (let i = 1; i < open.length; i++) step = Math.min(step, open[i].t - open[i - 1].t);
  let k = -1;
  const out = points.map((p) => {
    while (k + 1 < open.length && open[k + 1].t <= p.t) k++;
    return k < 0 || p.t - open[k].t > 2.5 * step ? null : p.v + open[k].u;
  });
  return out.filter((v) => v != null).length >= 2 ? out : null;
}

// Index des letzten Kurvenpunkts bis zum Zeitpunkt ts (Sekunden); -1 = vor Beginn
function pointIdx(points, ts) {
  if (ts < points[0].t) return -1;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (points[m].t <= ts) lo = m; else hi = m - 1; }
  return lo;
}

// Punkte (Trades), Faehnchen (Ein-/Auszahlungen), Hoch/Tief als HTML ueber der Kurve (bleiben rund, auch wenn das SVG gestreckt ist)
function chartMarks(points, ex, sc) {
  const n = points.length, t0 = points[0].t, t1 = points[n - 1].t + 300;
  const pos = (i, v) => `left:${(i / (n - 1) * 100).toFixed(2)}%;top:${(sc.y(v) / sc.H * 100).toFixed(2)}%`;
  let html = '';
  // Team-Zeitraeume als abwechselnd getoente Baender (nur Bot-Seite); Nummer = laufende Team-Nummer
  (ex.teams || []).forEach((tm, k, all) => {
    const a = Math.max(tm.t, t0), b = k + 1 < all.length ? Math.min(all[k + 1].t, t1) : t1;
    if (b <= t0 || a >= t1) return;
    const xa = Math.max(0, pointIdx(points, a)) / (n - 1) * 100, xb = (b >= t1 ? n - 1 : Math.max(0, pointIdx(points, b))) / (n - 1) * 100;
    if (xb - xa < 0.5) return;
    html += `<i class="tband k${k % 2}" style="left:${xa.toFixed(2)}%;width:${(xb - xa).toFixed(2)}%">${xb - xa > 9 ? `<b>T${k + 1}</b>` : ''}</i>`;
  });
  const tr = (ex.trades || []).filter((t) => t.utime / 1000 >= t0 && t.utime / 1000 <= t1)
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 40);
  const mx = Math.max(0.01, ...tr.map((t) => Math.abs(t.net)));
  tr.forEach((t) => {
    const i = pointIdx(points, t.utime / 1000);
    if (i < 0) return;
    html += `<i class="tdot ${t.net >= 0 ? 'up' : 'down'}" style="${pos(i, points[i].v)};--s:${(5 + Math.abs(t.net) / mx * 6).toFixed(1)}px"></i>`;
  });
  // Ein-/Auszahlungen: dicht beieinander (unter 6 % Breite) zu einem Faehnchen zusammenfassen
  const fl = [];
  (ex.transfers || []).filter((f) => f.t >= t0 && f.t <= t1).forEach((f) => {
    const i = pointIdx(points, f.t);
    if (i < 0) return;
    const x = i / (n - 1) * 100, prev = fl[fl.length - 1];
    if (prev && x - prev.x < 6) prev.amt += f.amt; else fl.push({ x, amt: f.amt });
  });
  fl.forEach((f) => { html += `<i class="tflag${f.x > 80 ? ' r' : ''}" style="left:${f.x.toFixed(2)}%"><b>${signed(f.amt, 0)}</b></i>`; });
  let hi = 0, lo = 0;
  points.forEach((p, i) => { if (p.v > points[hi].v) hi = i; if (p.v < points[lo].v) lo = i; });
  if (points[hi].v - points[lo].v > Math.abs(points[n - 1].v) * 0.004) {
    [[hi, 'Hoch'], [lo, 'Tief']].forEach(([i, l]) => {
      // Beschriftung in die freie Richtung: unten liegende Punkte oben beschriften und umgekehrt, rechts nach links
      const below = sc.y(points[i].v) / sc.H < 0.4 ? ' t' : '', side = i / (n - 1) > 0.6 ? ' r' : '';
      html += `<i class="hlring" style="${pos(i, points[i].v)}"></i><span class="hllab${below}${side}" style="${pos(i, points[i].v)}">${l} ${nf(points[i].v, 0)}</span>`;
    });
  }
  return { html, nTrades: tr.length, nFlags: fl.length };
}

// Gemeinsame Skala fuer Kurve und Finger-Markierung (comb = zweite Linie "inkl. offen", optional)
function chartScale(points, small, comb) {
  const vs = points.map((p) => p.v).concat((comb || []).filter((v) => v != null));
  let lo = Math.min(...vs), hi = Math.max(...vs);
  // Mindesthoehe 2 % des Kapitals: Cent-Schwankungen sollen nicht wie ein Absturz aussehen
  const minSpan = Math.max(1e-9, Math.abs(points[points.length - 1].v) * 0.02);
  if (hi - lo < minSpan) { const mid = (hi + lo) / 2; lo = mid - minSpan / 2; hi = mid + minSpan / 2; }
  const W = 320, H = small ? 56 : 110, pad = small ? 4 : 10;
  // 3-4 runde Skalenwerte (Schritt 1, 2, 2,5 oder 5 x 10^n)
  const mag = 10 ** Math.floor(Math.log10((hi - lo) / 3));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => (hi - lo) / st <= 3.5);
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(Math.round(v / step) * step);
  const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return { W, H, ticks, dec, x: (i) => i / (points.length - 1) * W, y: (v) => pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad) };
}

function chartSvg(points, small, comb) {
  if (!points || points.length < 2) return `<div class="empty">Noch zu wenig Daten für eine Kurve.</div>`;
  const vs = points.map((p) => p.v);
  const { W, H, x, y, ticks } = chartScale(points, small, comb);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');
  const col = vs[vs.length - 1] >= vs[0] ? 'var(--up)' : 'var(--down)';
  const dash = comb ? comb.map((v, i) => (v == null ? '' : `${i && comb[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join(' ') : '';
  return `<svg class="chart${small ? ' small' : ''}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Kapitalverlauf">
    ${small ? '' : ticks.map((v) => `<line x1="0" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('')}
    <path d="${line} L${W} ${H} L0 ${H} Z" fill="${col}" fill-opacity="0.12"/>
    <path d="${line}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/>
    ${dash ? `<path d="${dash}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>` : ''}</svg>`;
}

// Finger (oder Maus) auf der Kurve: Punkt, senkrechte Linie, Wert und die Trades an dieser Stelle
let scrubbing = false;
function bindScrub(host, points, ex = {}) {
  const box = host?.querySelector('.scrub');
  if (!box || !points || points.length < 2) return;
  const [line, dot] = ['.sline', '.sdot'].map((q) => box.querySelector(q));
  const tip = host.closest('.card')?.querySelector('.stip');
  if (!tip) return;
  const comb = combLine(points, ex.open);
  const { H, y } = chartScale(points, false, comb);
  const svg = box.querySelector('svg');
  const first = points[0].v;
  const trAt = {};
  (ex.trades || []).forEach((t) => { const i = pointIdx(points, t.utime / 1000); if (i >= 0) (trAt[i] ||= []).push(t); });
  const near = (i) => [i, i - 1, i + 1].flatMap((k) => trAt[k] || []).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 2);
  const show = (ev) => {
    const r = box.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
    const i = Math.round(f * (points.length - 1));
    const p = points[i];
    const px = i / (points.length - 1) * r.width;
    const sr = svg.getBoundingClientRect();
    const py = sr.top - r.top + y(p.v) / H * sr.height;
    line.style.left = dot.style.left = `${px}px`;
    dot.style.top = `${py}px`;
    const diff = p.v - first;
    const tt = near(i).map((t) => `<small>${esc(coin(t.sym))} <span class="${cls(t.net)}">${signed(t.net)}</span> · ${esc(t.bot || '')}</small>`).join('');
    tip.innerHTML = `<b>${nf(p.v)} USDT</b><span class="${cls(diff)}">${signed(diff)}${first ? ` · ${signed(diff / first * 100, 1)} %` : ''}</span>
      ${comb && comb[i] != null ? `<small>inkl. offen ${nf(comb[i])}</small>` : ''}<small>${timeStr(p.t * 1000)}</small>${tt}`;
    line.hidden = dot.hidden = false;
    tip.classList.add('on');
    // Bot-Seite: welches Team war an dieser Stelle aktiv (bleibt nach dem Loslassen stehen)
    const ti = ex.teams && ex.teams.length ? host.closest('.card')?.querySelector('.teaminfo') : null;
    if (ti) showTeam(ti, ex.teams, p.t, ex.teamTrades);
  };
  const hide = () => { scrubbing = false; line.hidden = dot.hidden = true; tip.classList.remove('on'); };
  box.addEventListener('pointerdown', (ev) => { scrubbing = true; box.setPointerCapture?.(ev.pointerId); show(ev); });
  box.addEventListener('pointermove', (ev) => { if (scrubbing || ev.pointerType === 'mouse') show(ev); });
  ['pointerup', 'pointercancel'].forEach((e) => box.addEventListener(e, hide));
  box.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') hide(); });
}

// Teams (Strategie-Gruppen) aus der Teamhistorie des Bots
const stratName = (k) => { const [s, tf] = String(k).split('_'); return `${s.replace(/USDTUSDT$|USDT$/, '')}${tf ? ' ' + tf : ''}`; };
const teamIdx = (teams, ts) => { let k = -1; teams.forEach((tm, i) => { if (tm.t <= ts) k = i; }); return k; };
const dShort = (ts) => new Date(ts * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
// Ergebnis eines Teams: Trades des Bots im Team-Zeitraum (soweit gespeichert)
function teamStats(teams, k, trades) {
  const a = teams[k].t, b = k + 1 < teams.length ? teams[k + 1].t : Infinity;
  const tr = (trades || []).filter((t) => t.utime / 1000 >= a && t.utime / 1000 < b);
  const first = (trades || []).reduce((m, t) => Math.min(m, t.utime / 1000), Infinity);
  const net = tr.reduce((s, t) => s + t.net, 0), win = tr.filter((t) => t.net > 0).length;
  const days = Math.max(1, ((b === Infinity ? Date.now() / 1000 : b) - a) / 86400);
  return { n: tr.length, net, win, days, partial: a < first - 3600 };
}
const teamStatsHtml = (s) => (s.n ? `<b class="${cls(s.net)}">${signed(s.net)} USDT</b> · ${s.n} Trades · ${Math.round(s.win / s.n * 100)} % im Plus · ${nf(s.days, 0)} T${s.partial ? ' <span class="muted">(Trades nur teilweise gespeichert)</span>' : ''}`
  : `noch kein Trade geschlossen · ${nf(s.days, 0)} T`);

// Kasten unter der Bot-Kurve: Team zum angetippten Zeitpunkt (ts) bzw. das aktuelle (ts = null), mit Ergebnis
function showTeam(box, teams, ts, trades) {
  if (!teams || !teams.length) { box.innerHTML = '<span class="lbl">Keine Teamhistorie gefunden (artifacts/db/team_history.jsonl).</span>'; return; }
  const k = ts == null ? teams.length - 1 : teamIdx(teams, ts);
  if (k < 0) { box.innerHTML = `<span class="lbl">${dShort(ts)}: vor der ersten Team-Aufzeichnung (${dShort(teams[0].t)}).</span>`; return; }
  const tm = teams[k], until = k + 1 < teams.length ? `bis ${dShort(teams[k + 1].t)}` : 'aktiv bis heute';
  box.innerHTML = `<div class="tihead"><span class="tnum k${k % 2}">T${k + 1}</span><b>${ts == null ? 'Aktuelles Team' : `Team am ${dShort(ts)}`}</b>
    <span class="lbl">seit ${dShort(tm.t)} · ${until} · ${tm.keys.length} Strategien</span></div>
    <div class="tres">${teamStatsHtml(teamStats(teams, k, trades))}</div>
    <div class="tkeys">${tm.keys.map((x) => `<span>${esc(stratName(x))}</span>`).join('')}</div>
    <span class="lbl">${esc(tm.source)}${ts == null ? ' · Kurve antippen zeigt das Team zu jedem Zeitpunkt' : ''}</span>`;
}

// Liste aller Teamwechsel: wann, Ergebnis des Teams, was kam dazu / fiel weg, Anlass
function drawTeamList(box, teams, trades) {
  if (!teams || !teams.length) { box.innerHTML = '<div class="empty">Keine Teamhistorie gefunden.</div>'; return; }
  const rows = teams.map((tm, k) => {
    const prev = k ? new Set(teams[k - 1].keys) : null, cur = new Set(tm.keys);
    const add = prev ? tm.keys.filter((x) => !prev.has(x)) : [], rem = prev ? teams[k - 1].keys.filter((x) => !cur.has(x)) : [];
    return `<div class="li tl"><span class="tnum k${k % 2}">T${k + 1}</span><span class="grow"><b>ab ${dShort(tm.t)}</b> · ${tm.keys.length} Strategien
      <small>${teamStatsHtml(teamStats(teams, k, trades))}</small>
      <small>${prev ? `${add.length ? `<span class="up">+ ${add.map(stratName).map(esc).join(', ')}</span>` : ''}${add.length && rem.length ? ' · ' : ''}${rem.length ? `<span class="down">− ${rem.map(stratName).map(esc).join(', ')}</span>` : ''}${!add.length && !rem.length ? 'gleiche Strategien' : ''}`
        : esc(tm.keys.map(stratName).join(', '))}</small><small class="muted">${esc(tm.source)}</small></span></div>`;
  }).reverse();
  box.innerHTML = moreList(rows, 5);
}

// Kennzahlen je Bot im Zeitraum der Kurve: Trefferquote, Ø Gewinn/Verlust, Profitfaktor, Rueckgang, Haltedauer
function drawKpis(box, trades, pts, bot) {
  const t0 = pts && pts.length ? pts[0].t * 1000 : 0;
  const tr = (trades || []).filter((t) => t.utime >= t0);
  if (!tr.length) { box.innerHTML = '<div class="empty">Keine geschlossenen Trades in diesem Zeitraum.</div>'; return; }
  const w = tr.filter((t) => t.net > 0), l = tr.filter((t) => t.net <= 0);
  const sw = w.reduce((s, t) => s + t.net, 0), sl = l.reduce((s, t) => s + t.net, 0);
  const pf = sl < 0 ? sw / -sl : null;
  let peak = -Infinity, dd = 0;
  (pts || []).forEach((p) => { peak = Math.max(peak, p.v); if (peak > 0) dd = Math.min(dd, (p.v / peak - 1) * 100); });
  const hold = tr.reduce((s, t) => s + (t.utime - t.ctime), 0) / tr.length / 60000;
  const holdTxt = hold < 120 ? `${nf(hold, 0)} min` : hold < 2880 ? `${nf(hold / 60, 1)} h` : `${nf(hold / 1440, 1)} T`;
  const days = Math.max(1, (Date.now() - Math.max(t0, Math.min(...tr.map((t) => t.utime)))) / 864e5);
  // Jede Kachel oeffnet ihre Detailseite mit Verlauf ueber die Zeit (#/kpi/<bot>/<kennzahl>)
  const tile = (key, l, v, sub, c = '') => `<a class="kpi" href="#/kpi/${encodeURIComponent(bot)}/${key}" aria-label="${l}: Verlauf anzeigen">
    <span class="lbl">${l}${icon.chev}</span><b class="mono ${c}">${v}</b><small>${sub}</small></a>`;
  box.innerHTML = `<div class="kpis">
    ${tile('win', 'Trefferquote', `${Math.round(w.length / tr.length * 100)} %`, `${w.length} von ${tr.length} im Plus`, w.length / tr.length >= 0.5 ? 'up' : '')}
    ${tile('pf', 'Profitfaktor', pf == null ? '∞' : nf(pf, 2), 'Gewinne ÷ Verluste', pf == null || pf >= 1 ? 'up' : 'down')}
    ${tile('avgwin', 'Ø Gewinn', w.length ? signed(sw / w.length) : '–', 'je Gewinn-Trade', 'up')}
    ${tile('avgloss', 'Ø Verlust', l.length ? signed(sl / l.length) : '–', 'je Verlust-Trade', 'down')}
    ${tile('dd', 'Größter Rückgang', `${nf(dd, 1)} %`, 'vom Höchststand der Kurve', dd < -20 ? 'down' : dd < -10 ? 'warn' : '')}
    ${tile('hold', 'Ø Haltedauer', holdTxt, `${nf(tr.length / days * 7, 1)} Trades je Woche`)}
  </div><span class="lbl">Zeitraum wie die Kurve oben (${pts && pts.length ? `ab ${dShort(pts[0].t)}` : '90 Tage'}). Kachel antippen zeigt den Verlauf.</span>`;
}

// Detailseite einer Kennzahl: Verlauf, Wochenbalken, Wochentabelle -- Zeitraum wie die Kurve (umschaltbar)
function viewKpi(bot, key) {
  const b = state.bots.find((x) => x.name === bot), K = KPI[key];
  if (!b || !K) return header('Nicht gefunden', '', true);
  return `${header(K.t, `<span class="dot on" style="display:inline-block;width:8px;height:8px;margin-right:6px;background:${botColor(bot)}"></span>${esc(bot)} · Kennzahl im Verlauf`, true)}
  <div class="card">${chartControls()}<div id="kpibox">${SKEL}</div></div>
  <div class="seg wrap kpinav" role="group" aria-label="Andere Kennzahl">${Object.entries(KPI).map(([k, v]) =>
    `<a href="#/kpi/${encodeURIComponent(bot)}/${k}" class="${k === key ? 'on' : ''}" ${k === key ? 'aria-current="page"' : ''}>${v.t.replace('Rückgang vom Höchststand', 'Rückgang')}</a>`).join('')}</div>`;
}

// Margin-Auslastung: wie viel vom Konto steckt in offenen Positionen (Summe der Margin / Kontostand)
function marginInfo(b) {
  const used = (b.positions || []).reduce((s, p) => s + (p.margin || (p.notional && p.leverage ? p.notional / p.leverage : 0)), 0), eq = b.equity || 0;
  const pct = eq > 0 ? used / eq * 100 : 0;
  return { used, pct, lvl: pct >= 95 ? 'down' : pct >= 80 ? 'warn' : 'up' };
}
function marginBar(b, withName) {
  const m = marginInfo(b);
  return `<div class="mrow">${withName ? `<b style="color:${botColor(b.name)}">${esc(b.name)}</b>` : '<span class="lbl">Margin-Auslastung</span>'}
    <div class="bar"><i style="width:${Math.min(100, m.pct).toFixed(1)}%;background:var(--${m.lvl === 'up' ? 'accent' : m.lvl})"></i></div>
    <b class="mono ${m.lvl === 'up' ? '' : m.lvl}">${nf(m.pct, 0)} %</b></div>`;
}

// "Seit deinem letzten Besuch": was ist passiert, waehrend die App zu war
function drawSince(box, d) {
  const n = d.by.reduce((s, x) => s + x.n, 0), net = d.by.reduce((s, x) => s + x.net, 0);
  const lines = [];
  if (n) lines.push(`<div><b>${n} Trade${n > 1 ? 's' : ''} geschlossen</b> <b class="mono ${cls(net)}">${signed(net)} USDT</b>
    <small>${d.by.map((x) => `<span style="color:${botColor(x.bot)}">${esc(x.bot)}</span> <span class="${cls(x.net)}">${signed(x.net)}</span> (${x.n})`).join(' · ')}</small></div>`);
  if (d.alarms.length) lines.push(`<div><b class="down">${d.alarms.length} neue${d.alarms.length > 1 ? '' : 'r'} Alarm${d.alarms.length > 1 ? 'e' : ''}</b>
    <small>${d.alarms.slice(0, 4).map((a) => `${esc(a.title)}${a.bot ? ` (${esc(a.bot)})` : ''}`).join(' · ')}</small></div>`);
  d.teams.forEach((t) => lines.push(`<div><b>${esc(t.bot)}: neues Team T${t.nr}</b> <small>${t.n} Strategien, seit ${dShort(t.t)}</small></div>`));
  d.transfers.forEach((t) => lines.push(`<div><b>${t.amt > 0 ? 'Einzahlung' : 'Auszahlung'} ${signed(t.amt)} USDT</b> <small>${esc(t.bot)}</small></div>`));
  box.innerHTML = `<div class="card since"><div class="row2"><b>Seit deinem letzten Besuch</b>
    <button type="button" class="calx" data-sinceclose aria-label="Ausblenden">✕</button></div>
    <span class="lbl">${ago(d.ts)} · ${timeStr(d.ts * 1000)}</span>
    ${lines.length ? lines.join('') : '<div class="muted">Nichts Neues – keine Trades, Alarme oder Teamwechsel.</div>'}</div>`;
}

// Was der Server gerade fuer die Bots tut (Prozessliste des Servers, /api/activity)
const ACT = { trade: ['Trades', '--up'], opt: ['Optimierung', '--accent'], bt: ['Backtest', '--b4'], check: ['Live-Check', '--b6'],
  update: ['Update', '--warn'], data: ['Daten', '--muted'], scan: ['Suche', '--b3'], report: ['Bericht', '--muted'], other: ['läuft', '--muted'] };
const ACT_ORDER = ['opt', 'bt', 'scan', 'update', 'check', 'trade', 'data', 'report', 'other'];   // wichtigste zuerst
const durTxt = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${nf(s / 3600, 1)} h`);
const actOf = (a, bot) => (a?.running || []).filter((g) => g.bot === bot).sort((x, y) => ACT_ORDER.indexOf(x.kind) - ACT_ORDER.indexOf(y.kind));
function actRow(g, done) {
  const [, col] = ACT[g.kind] || ACT.other;
  const meta = done ? `${ago(g.end)} · Dauer ${durTxt(g.secs)}`
    : `seit ${durTxt(Date.now() / 1000 - g.start)}${g.cpu ? ` · ${g.cpu} % CPU` : ''}${g.n > 1 ? ` · ${g.n} Prozesse` : ''}`;
  return `<div class="actrow"><i class="actdot${done ? '' : ' live'}" style="background:var(${col})"></i>
    <span class="grow"><b style="color:${botColor(g.bot)}">${esc(g.bot)}</b> · ${esc(g.text)}<small>${meta}${g.kind === 'other' || done ? '' : ` · ${esc(g.script)}`}</small></span></div>`;
}
// Uebersicht: Karte nur, solange etwas laeuft
function drawActivityCard(box, a) {
  if (!a || !a.running || !a.running.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card actcard"><div class="row2"><b><i class="actdot live" style="background:var(--accent)"></i> Server arbeitet gerade</b>
    <a class="lbl" href="#/system" data-foldopen="sys_act">Verlauf ›</a></div>${a.running.map((g) => actRow(g)).join('')}</div>`;
}
// System: laufende Skripte + letzter Lauf je Bot und Skript
function drawActivity(box, a) {
  if (!a || !a.available) { box.innerHTML = '<div class="empty">Prozessliste nicht verfügbar (psutil fehlt – bash update.sh ausführen).</div>'; return; }
  box.innerHTML = `<h3 class="psub" style="margin-top:4px">Läuft gerade</h3>
    ${a.running.length ? a.running.map((g) => actRow(g)).join('') : '<div class="lbl">Gerade läuft kein Bot-Skript.</div>'}
    <h3 class="psub">Zuletzt</h3>
    ${a.last.length ? moreList(a.last.map((g) => actRow(g, true)), 6) : '<div class="lbl">Seit dem Start des Cockpits noch nichts beendet.</div>'}
    <span class="lbl">Der Server schaut alle 5 Sekunden in seine Prozessliste (nur lesen) und ordnet laufende Skripte dem Bot-Ordner zu:
      Masterrunner = Trades prüfen/platzieren, Optimierer/Pipeline = Portfolio-Optimierung, Backtest, Live-Check, Update.</span>`;
}
// Markierung an der Bot-Zeile bzw. im Kopf der Bot-Seite
function actPill(a, bot) {
  const g = actOf(a, bot)[0];
  if (!g) return '';
  const [l, col] = ACT[g.kind] || ACT.other;
  return `<span class="pill act" style="color:var(${col})"><i class="actdot live" style="background:var(${col})"></i>${esc(l)}</span>`;
}

// Mini-Kurve je Bot (7 Tage) fuer die Bot-Zeilen der Uebersicht
function sparkSvg(vals) {
  const v = (vals || []).filter((x) => x != null);
  if (v.length < 3) return '';
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${(1 + i / (v.length - 1) * 54).toFixed(1)} ${(24 - (x - lo) / span * 20).toFixed(1)}`).join(' ');
  const up = v[v.length - 1] >= v[0], col = up ? 'var(--up)' : 'var(--down)';
  const ly = (24 - (v[v.length - 1] - lo) / span * 20).toFixed(1);
  return `<svg viewBox="0 0 56 28" aria-label="7 Tage ${up ? 'gestiegen' : 'gefallen'}" role="img"><path d="${d}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="55" cy="${ly}" r="2" fill="${col}"/></svg>`;
}

// Kurzzeit-Zwischenspeicher fuer grosse, selten wechselnde Abrufe (Trades, Rennen, Ein-/Auszahlungen)
const apiCache = {};
async function cachedApi(path, ttl = 120000) {
  const c = apiCache[path];
  if (c && Date.now() - c.t < ttl) return c.d;
  const d = await api(path);
  apiCache[path] = { t: Date.now(), d };
  return d;
}

// Aenderungen seit dem letzten Abruf kurz aufleuchten lassen (nur wenn dieselbe Seite neu gezeichnet wird)
const prevVals = {};
let prevPage = '';
function flashChanges() {
  const page = location.hash, same = page === prevPage;
  prevPage = page;
  const num = (s) => parseFloat(s.replace(/[^\d,−+-]/g, '').replace('−', '-').replace(',', '.')) || 0;
  app.querySelectorAll('[data-k]').forEach((el) => {
    const k = el.dataset.k, v = el.textContent.trim(), old = prevVals[k];
    if (same && old != null && old !== v) el.classList.add('flash', num(v) >= num(old) ? 'fup' : 'fdown');
    prevVals[k] = v;
  });
}

// Einklappbarer Abschnitt. Der Inhalt wird immer gezeichnet und nur versteckt, damit Diagramme ihre Box finden.
function fold(key, title, sub, body, def = false) {
  const closed = isFolded(key, def);
  return `<section class="fold${closed ? ' closed' : ''}" data-fold="${key}">
    <button type="button" class="foldh" aria-expanded="${!closed}"><b>${title}</b><small>${sub}</small>${icon.chev}</button>
    <div class="foldb">${body}</div></section>`;
}

// Offene Alarme: angezeigte Bots, noch nicht als "Gesehen" markiert
const liveAlerts = () => state.alerts.filter((a) => !a.hidden && !a.seen);
// Gleiche Art beim gleichen Bot zu einer Zeile zusammenfassen (z. B. "Liquidation 3x")
function groupAlerts(list) {
  const m = new Map();
  for (const a of list) {
    const k = `${a.bot}|${a.title}`;
    if (!m.has(k)) m.set(k, { ...a, items: [] });
    m.get(k).items.push(a);
  }
  return [...m.values()];
}
// Ein (zusammengefasster) Alarm als Karte, mit Knopf "Gesehen" bzw. "Zurückholen"
function alertCard(g, back) {
  const keys = esc(JSON.stringify([...new Set(g.items.map((x) => x.key))]));
  const lines = g.items.slice(0, 4).map((x) => `<span>${esc(x.text)}</span>`).join('');
  return `<div class="alert ${g.level}"${g.bot ? ` style="--bc:${botColor(g.bot)}"` : ''}><span class="ic" aria-hidden="true">!</span>
    <div class="t"><b>${esc(g.title)}${g.bot ? ` <span class="muted" style="font-weight:400">· ${esc(g.bot)}</span>` : ''}${g.items.length > 1 ? ` <span class="pill ${g.level}">${g.items.length}×</span>` : ''}</b>
    ${lines}${g.items.length > 4 ? `<span>+ ${g.items.length - 4} weitere</span>` : ''}
    <button type="button" class="btn ghost sm seenbtn" data-seen="${keys}" data-back="${back ? 1 : ''}">${back ? 'Zurückholen' : 'Gesehen'}</button></div></div>`;
}
// "aktualisiert vor ..." -- wird orange ab 5 min, rot ab 15 min oder wenn der Server nicht antwortet
function freshHtml(failed) {
  const age = state && state.updated ? Date.now() / 1000 - state.updated : 0;
  const lvl = failed || age > 900 ? 'down' : age > 300 ? 'warn' : '';
  const txt = failed ? `Server nicht erreichbar · Stand ${ago(state.updated)}` : age > 900 ? `Stand ${ago(state.updated)} – Server antwortet nicht?`
    : `aktualisiert ${ago(state.updated)}`;
  return `<span id="fresh" class="fresh ${lvl}">${txt}</span>`;
}
const shortAlert = {
  'Position ohne Stop-Loss': 'kein SL', 'Bot läuft nicht': 'steht', 'Order ohne Position': 'Order ohne Pos.',
  'Liquidation vor Stop-Loss': 'Liq. vor SL', 'Nahe an der Liquidation': 'nahe Liq.', Liquidation: 'liquidiert',
  'Bitget-Abfrage fehlgeschlagen': 'Abfrage-Fehler', 'Papierkonto aktualisiert sich nicht': 'veraltet',
};
function botAlarm(name) {
  // "Bot läuft nicht" zeigen schon Punkt und Statuszeile -- nur echte Probleme als Markierung
  const a = liveAlerts().filter((x) => x.bot === name && x.level !== 'info' && x.title !== 'Bot läuft nicht');
  if (!a.length) return '';
  const lvl = a.some((x) => x.level === 'crit') ? 'crit' : 'warn', n = groupAlerts(a).length;
  return `<span class="pill ${lvl}">${n > 1 ? `${n} Alarme` : esc(shortAlert[a[0].title] || 'Alarm')}</span>`;
}

// Reihenfolge der Bots: fest (wie in config.json), nach Gewinn heute oder nach Kontostand
function sortedBots(list) {
  const s = pref.sort || 'fest', out = [...list];
  if (s === 'gewinn') out.sort((a, b) => (b.pnl_today || 0) - (a.pnl_today || 0));
  if (s === 'konto') out.sort((a, b) => (b.equity || 0) - (a.equity || 0));
  return out;
}
const sortSeg = () => `<div class="seg" role="group" aria-label="Reihenfolge der Bots">${[['fest', 'fest'], ['gewinn', 'Gewinn'], ['konto', 'Konto']]
  .map(([k, l]) => `<button type="button" data-sort="${k}" class="${(pref.sort || 'fest') === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const hiddenCount = () => (state.detected || []).filter((d) => !d.shown).length;

// ------------------------------------------------------------------ Ansichten
function header(title, sub, back) {
  return `<div class="head">
    ${back ? `<a class="round" href="#/" id="back" aria-label="Zurück">${icon.back}</a>` : ''}
    <div class="t">${sub ? `<small>${sub}</small>` : ''}<h1 class="${back ? 'sm' : ''}">${title}</h1></div>
    <button class="round${loading ? ' spin' : ''}" id="reload" aria-label="Aktualisieren">${icon.refresh}</button>
  </div>`;
}

// Rote (bzw. orange) Leiste oben in der Uebersicht, auf- und zuklappbar
function alertBar() {
  const a = liveAlerts().filter((x) => x.level !== 'info');
  if (!a.length) return '';
  const g = groupAlerts(a);
  const closed = isFolded('alertbar', false), crit = a.some((x) => x.level === 'crit');
  const n = (x) => (x.items.length > 1 ? ` ${x.items.length}×` : '');
  return `<section class="abar ${crit ? 'crit' : 'warn'}${closed ? ' closed' : ''}" data-fold="alertbar">
    <button type="button" class="foldh" aria-expanded="${!closed}"><span class="aic" aria-hidden="true">!</span>
      <span class="t"><b>${g.length} Alarm${g.length > 1 ? 'e' : ''}</b>
      <span class="sum">${g.slice(0, 3).map((x) => esc((x.bot ? `${x.bot}: ` : '') + (shortAlert[x.title] || x.title) + n(x))).join(' · ')}</span></span>${icon.chev}</button>
    <div class="foldb">${g.slice(0, 5).map((x) => `<a class="abi" href="${x.bot ? `#/bot/${encodeURIComponent(x.bot)}` : '#/alarme'}">
      <b>${esc(x.title)}${n(x)}${x.bot ? ` <span>· ${esc(x.bot)}</span>` : ''}</b><span>${esc(x.items[0].text)}${x.items.length > 1 ? ` (+${x.items.length - 1})` : ''}</span></a>`).join('')}
      <a class="abl" href="#/alarme">${g.length > 5 ? `+ ${g.length - 5} weitere · ` : ''}Alle Alarme, „Gesehen“ und Zeitleiste ›</a></div></section>`;
}

// Abstand zum Stop-Loss in % (ohne SL: null)
const slDist = (p) => (p.sl && p.mark ? Math.abs(p.mark / p.sl - 1) * 100 : null);

// Kurzfassung der Positionen fuer die Uebersicht -- die ganze Liste steht im Tab Positionen
function posCard() {
  const rows = allPositions();
  if (!rows.length) return '';
  const tot = rows.reduce((s, p) => s + (p.upnl || 0), 0);
  const nosl = rows.filter((p) => !p.sl).length;
  const near = rows.filter((p) => slDist(p) != null).sort((a, b) => slDist(a) - slDist(b))[0];
  return `<a class="card poscard" href="#/positionen" style="--bc:${near ? botColor(near.bot) : 'var(--line)'}">
    <div class="row2"><b>Offene Positionen</b><span class="muted">${rows.length} in ${new Set(rows.map((p) => p.bot)).size} Bots ›</span></div>
    <div class="row2"><span class="lbl">Offen zusammen</span><b class="mono ${cls(tot)}">${signed(tot)} USDT</b></div>
    <div class="lbl">${near ? `Am nächsten am Stop: <b>${esc(coin(near.symbol))}</b> (${esc(near.bot)}) ${nf(slDist(near), 1)} %` : ''}${nosl ? `${near ? ' · ' : ''}<span class="down">${nosl} ohne SL</span>` : ''}</div></a>`;
}

// Kontroll-Zwilling: Papierkonto eines Echtgeld-Bots, das parallel weiterläuft (settings.json echtgeld.zwilling)
const twinPill = (b) => b.zwilling_von ? '<span class="pill twin">Zwilling</span>' : '';
const twinOf = (name) => (state.bots || []).find((x) => x.zwilling_von === name);
function botRow(b) {
  const status = b.zwilling_von ? `Papier-Zwilling von ${esc(b.zwilling_von)} · ${b.running ? 'läuft' : 'steht'} · ${ago(b.last_activity)}`
    : b.paper ? `Papierkonto · ${b.running ? 'läuft' : 'steht'} · ${ago(b.last_activity)}`
    : !b.has_key ? 'kein API-Schlüssel gefunden' : (b.modus === 'echtgeld' ? 'Echtgeld · ' : '')
      + (b.running ? `läuft · ${ago(b.last_activity)}` : `steht · letzter Lauf ${ago(b.last_activity)}`);
  // Rechts: realisiert heute + offen jetzt = zusammen (wie die grosse Karte oben), links Kontostand und Positionen
  const has = b.paper || b.has_key, real = b.pnl_today || 0, open = b.upnl || 0;
  const val = (l, v, k) => `<span>${l}</span><b class="${cls(v)}" data-k="${esc(b.name)}:${k}">${has ? signed(v) : '—'}</b>`;
  const npos = b.paper ? (b.paper.positions || b.paper.open || []).length : b.positions.length;
  return `<a class="bot${b.paper ? ' paper' : ''}" href="#/bot/${encodeURIComponent(b.name)}" style="--bc:${botColor(b.name)}">
    <span class="dot ${b.running ? 'on' : 'off'}" aria-hidden="true"></span>
    <div class="t"><b>${esc(b.name)}${twinPill(b)}${botAlarm(b.name)}<span data-act="${esc(b.name)}"></span></b><span>${status}</span>
      ${has ? `<span>${nf(b.equity)} USDT · ${npos} Pos.</span>` : ''}</div>
    <span class="spark" data-spark="${esc(b.name)}"></span>
    <div class="r pnl3">${val('realisiert', real, 'r')}${val('offen', open, 'o')}${val('zus.', real + open, 'z')}</div>${icon.chev}</a>`;
}

function viewHome() {
  const t = totals(state.bots);
  const bots = sortedBots(state.bots.filter((b) => !b.paper)), paper = state.bots.filter((b) => b.paper);
  const nh = hiddenCount();
  return `${header('Bot-Cockpit', `Bitget · ${freshHtml(offline)}`)}
  ${state.notaus ? '<a class="nbanner" href="#/system"><span class="grow"><b>Notaus aktiv</b> – Echtgeld-Bots angehalten</span><b>Wieder starten ›</b></a>' : ''}
  <div id="actbox"></div>
  ${showSince() ? `<div id="sincebox">${SKEL}</div>` : ''}
  ${alertBar()}
  <div id="gesamtbox"></div>
  <div class="card" id="capcard">
    <span class="lbl">Gesamtkapital (alle Konten, inkl. offener Positionen)</span>
    <span class="big" data-k="eq">${nf(t.equity)} <small>USDT</small></span>
    ${pnlSplit(t.pnl, t.upnl)}
    ${chartControls()}
    <div id="homechart">${SKEL}</div>
  </div>
  <div class="tiles">
    <div class="tile"><span class="lbl">Bots aktiv</span><b>${t.running} / ${state.bots.length}</b></div>
    <div class="tile"><span class="lbl">Positionen</span><b>${t.positions}</b></div>
    <div class="tile"><span class="lbl">Trades heute</span><b>${t.trades}</b></div>
  </div>
  <div id="barobox"></div>
  <div id="flowbox"></div>
  <div class="h2row"><div><b>Meine Bots</b><span class="lbl">heute realisiert + offen</span></div>${sortSeg()}</div>
  ${bots.map(botRow).join('')}
  ${nh ? `<a class="hint" href="#/system"><span class="grow">${nh} weitere${nh > 1 ? '' : 'r'} Bot${nh > 1 ? 's' : ''} erkannt, ausgeblendet</span><b>System ›</b></a>` : ''}
  ${posCard()}
  ${paper.length ? `<h2>Papierkonten <small>zählen nicht zum Gesamtkapital</small></h2>${paper.map(botRow).join('')}` : ''}`;
}

// Tab Positionen: alle offenen Positionen plus Risiko (BTC-Kanal, Funding, Verteilung)
function viewPositions() {
  const rows = allPositions();
  return `${header('Positionen', `${rows.length} offen in ${new Set(rows.map((p) => p.bot)).size} Bots · antippen`, linkBack())}
  <div class="card" id="allpos"></div>
  ${fold('risk_margin', 'Margin-Auslastung', 'je Bot · Warnung ab 80 %', `<div class="card">${state.bots.filter((b) => b.has_key).map((b) => marginBar(b, true)).join('')}
    <span class="lbl">Anteil des Kontos, der als Margin in offenen Positionen steckt. Orange ab 80 %, rot ab 95 % – dann kann der Bot kaum noch neue Positionen eröffnen.</span></div>`)}
  ${fold('risk_kanal', 'BTC-Kanal', 'Plus oder Minus bei welchem BTC-Kurs · alle Stops', `<div class="card" id="kanal">${SKEL}</div>`)}
  ${fold('risk_fund', 'Funding-Uhr', 'nächste Zahlung', `<div class="card" id="funding">${SKEL}</div>`)}
  ${fold('risk_expo', 'Wo mein Geld gerade steckt', 'Zeile antippen', '<div class="card" id="expo"></div>')}`;
}

// Positionen aller Bots, gemeinsam genutzte Konten nur einmal
function allPositions() {
  const counted = new Set(), out = [];
  for (const b of state.bots) {
    if (!b.has_key || b.shared_with.some((n) => counted.has(n))) continue;
    counted.add(b.name);
    b.positions.forEach((p) => out.push({ ...p, bot: b.name }));
  }
  return out;
}

function viewPaper(b) {
  const p = b.paper || {}; const e = p.evo || {}; const st = e.bestand || {};
  const ren = p.nav != null ? (p.nav - 1) * 100 : null;
  const dt = (ms) => ms ? new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const was = { 'befördert': 'befördert', 'herabgestuft': 'herabgestuft', 'ausgestorben': 'ausgestorben' };
  return `${header(esc(b.name), `<span class="dot ${b.running ? 'on' : 'off'}" style="display:inline-block;width:8px;height:8px;margin-right:6px"></span>Papierkonto · ${b.running ? 'läuft' : 'steht'} · ${ago(b.last_activity)}`, true)}
  <div class="chips" id="barochip"></div>
  ${b.error ? `<div class="note">${b.error.startsWith('noch kein') ? '' : 'Papierkonto nicht lesbar: '}${esc(b.error)}</div>` : ''}
  ${b.zwilling_von ? `<div class="note twin"><b>Kontroll-Zwilling von <a href="#/bot/${encodeURIComponent(b.zwilling_von)}">${esc(b.zwilling_von)}</a></b>: ${esc(b.zwilling_von)} handelt mit Echtgeld, dieses Papierkonto läuft mit denselben Einstellungen daneben weiter (ohne Telegram). Weichen die Trades ab, stimmt etwas mit der echten Ausführung nicht.
    Abschalten unten unter <b>Einstellungen von ${esc(b.zwilling_von)}</b>.</div>` : ''}
  <div class="note">${p.live ? 'Echtgeld-Modus' : 'Papierhandel mit echten Bitget-Kursen – kein echtes Geld, zählt nicht zum Gesamtkapital.'}
    ${b.zwilling_von ? '' : ['1mbot', 'kbot'].includes(b.name) ? `Der ${esc(b.name)} handelt nur auf Papier (keine Order-Funktionen).` : 'Umschalten auf Echtgeld unten unter <b>Einstellungen</b> – das Cockpit zeigt dann das Bitget-Konto.'}
    ${(p.wartend || []).length ? `<br>Wartet auf Einstieg (T+30 min): <b>${p.wartend.map(esc).join(', ')}</b>` : ''}
    ${p.vergleich ? `<br>Angezeigt: Market-Konto (Taker). Vergleich ${esc(p.vergleich.name)}: <b>${nf(p.vergleich.equity)} USDT</b> · ${p.vergleich.trades} Trades · ${p.vergleich.verpasst} Einstiege nicht gefüllt` : ''}</div>
  <div class="card">
    <div style="display:flex;flex-direction:column;gap:2px"><span class="lbl">Kontostand (inkl. offener Positionen)</span><span class="mid">${nf((b.equity || 0) + (b.upnl || 0))} USDT</span></div>
    ${pnlSplit(b.pnl_today, b.upnl)}
    <span class="lbl">Rendite seit Start (ohne Einzahlungen): <b class="${cls(ren)}">${ren == null ? '—' : (ren >= 0 ? '+' : '') + ren.toFixed(2) + ' %'}</b> · Start ${nf(p.start)} USDT${p.einzahlungen ? ` · Einzahlungen ${nf(p.einzahlungen)}` : ''}</span>
    <span class="lbl">Heute ${signed(p.pnl_today)} USDT (${p.trades_today || 0} Trades) · gesamt ${signed(p.pnl_total)} USDT in ${p.trades_total || 0} Trades · Treffer ${p.trades_total ? Math.round(100 * p.wins / p.trades_total) : 0} %${p.evo ? ` · Einsatzfaktor ${p.mult ? '×' + String(p.mult).replace('.', ',') : '—'}` : ''}</span>
    ${chartControls()}
    <div id="botchart">${SKEL}</div>
    <span class="lbl">Frei verfügbar: ${nf(b.available)} USDT</span>
  </div>
  ${['1mbot', 'kbot'].includes(b.name) ? '' : einstFold(b.zwilling_von || b.name, Boolean(b.zwilling_von))}
  <h2>Kennzahlen <small>Zeitraum wie die Kurve · Papier</small></h2>
  <div class="card" id="botkpi">${SKEL}</div>
  <h2>Offene Positionen <small>${(p.positions || []).length} · Papier</small></h2>
  <div class="card" id="botpos"></div>
  <h2>Letzte Trades <small>${p.trades_total || 0} gesamt · antippen für Chart</small></h2>
  <div class="card tight" id="bottrades">${(p.letzte || []).length ? p.letzte.map((c) => `<div class="li">
    <span class="muted" style="width:86px">${c.ms ? timeStr(c.ms) : '—'}</span>
    <span class="grow">${esc(c.coin || '')} <span class="muted">${esc(c.art)}${c.grund ? ' · ' + esc(c.grund) : ''}</span></span>
    <b class="mono ${cls(c.usd)}">${signed(c.usd)}</b></div>`).join('')
    : '<div class="empty">Noch keine geschlossenen Trades</div>'}</div>
  <h2>Welche Coins bringen Geld? <small>90 Tage · Papier</small></h2>
  <div class="card" id="botcoins">${SKEL}</div>
  <h2>Gebühren <small>30 Tage · Papier, geschätzt</small></h2>
  <div class="card" id="botfees">${SKEL}</div>
  ${p.evo ? `<h2>FVG-Leiter <small>Schatten-Art · kein Kapital</small></h2>
  <div class="card">${(() => { const L = p.leiter || {}; const f = (g) => g && g.n ? `${g.n} abgeschlossen · Ø ${g.avg >= 0 ? '+' : ''}${g.avg.toFixed(2).replace('.', ',')} % je Ereignis` : 'noch keine abgeschlossen';
    return `<span class="lbl">Fiktive Kauf-Limits an den 3 nächsten offenen FVGs nach einem Aufzug runter. Bewertet wird nur das Bullenregime.</span>
    <span class="lbl">Bullenregime (Regel): <b>${f(L.bulle)}</b></span><span class="lbl">Bärenregime (nur Info): ${f(L.baer)}</span>
    ${(L.offen || []).length ? `<span class="lbl">Offen: ${L.offen.map((o) => esc(o.coin) + (o.bulle ? '' : ' (Bär)')).join(' · ')}</span>` : '<span class="lbl">Keine offenen Ansätze.</span>'}`; })()}</div>
  <h2>Evolution <small>Vorwärts-Selektion</small></h2>
  <div class="card">
    <div class="tiles">
      <div class="tile"><span class="lbl">Ahnen</span><b>${st.ahne || 0}</b></div>
      <div class="tile"><span class="lbl">Befördert</span><b>${st.aktiv || 0}</b></div>
      <div class="tile"><span class="lbl">Schatten</span><b>${st.schatten || 0}</b></div>
    </div>
    <span class="lbl">${e.geburten || 0} Mutanten geboren. Befördert wird nur, wer nach seiner Geburt ≥ 20 Ereignisse lang besser war als sein Elternteil (t &gt; 1,5, Ø &gt; 0).</span>
    ${(e.aktiv || []).length ? `<span class="lbl">Aktive Mutanten: ${e.aktiv.map(esc).join(' · ')}</span>` : ''}
  </div>
  <div class="card tight">${(e.ereignisse || []).length ? e.ereignisse.slice().reverse().map((x) => `<div class="li"><span class="mono">${dt(x.t)}</span>
    <span class="grow">${esc(was[x.was] || x.was)}</span><span class="muted">${esc(x.genom)}</span></div>`).join('')
    : '<div class="empty">noch keine Beförderung oder Herabstufung – Mutanten sammeln Ereignisse</div>'}</div>` : ''}`;
}

function viewBot(name) {
  const b = state.bots.find((x) => x.name === name);
  if (!b) return `${header('Nicht gefunden', '', true)}`;
  if (b.paper) return viewPaper(b);
  const protectedSyms = new Set(b.positions.map((p) => p.symbol));
  const otherOrders = b.orders.filter((o) => !(o.reduce && protectedSyms.has(o.symbol)) && o.kind !== 'tpsl');
  const status = b.running ? `läuft · letzter Lauf ${ago(b.last_activity)}` : `steht · letzter Lauf ${ago(b.last_activity)}`;
  return `${header(esc(b.name), `<span class="dot ${b.running ? 'on' : 'off'}" style="display:inline-block;width:8px;height:8px;margin-right:6px"></span>${status}`, true)}
  <div class="chips" id="botchips">${b.git ? `<span class="chip mono">${esc(b.git.hash)}</span>` : ''}</div>
  ${b.error ? `<div class="note">Bitget-Abfrage fehlgeschlagen: ${esc(b.error)}</div>` : ''}
  ${b.modus === 'echtgeld' ? `<div class="note">Echtgeld-Modus – echte Orders auf Bitget.
    ${twinOf(b.name) ? `<br>Kontroll-Zwilling läuft auf Papier daneben: <a href="#/bot/${encodeURIComponent(twinOf(b.name).name)}"><b>${esc(twinOf(b.name).name)}</b></a> · ${nf(twinOf(b.name).equity)} USDT.` : ''}</div>` : ''}
  ${b.shared_with.length ? `<div class="note">Gemeinsames Konto mit ${esc(b.shared_with.join(', '))} – Zahlen gelten für beide.</div>` : ''}
  <div class="card">
    <div style="display:flex;flex-direction:column;gap:2px"><span class="lbl">Kontostand (inkl. offener Positionen)</span><span class="mid" data-k="b:${esc(b.name)}:eq">${nf(b.equity)} USDT</span></div>
    ${pnlSplit(b.pnl_today, b.upnl, `b:${esc(b.name)}`)}
    ${chartControls()}
    <div id="botchart">${SKEL}</div>
    <div class="teaminfo" id="teaminfo" aria-live="polite"></div>
    ${marginBar(b)}
    <span class="lbl">Frei verfügbar: ${nf(b.available)} USDT · in Positionen gebunden: ${nf(marginInfo(b).used)} USDT</span>
  </div>
  ${einstFold(b.name)}
  <h2>Kennzahlen <small>Zeitraum wie die Kurve</small></h2>
  <div class="card" id="botkpi">${SKEL}</div>
  ${fold('teams', 'Teams', 'Strategien und Ergebnis je Team', '<div class="card tight" id="teamlist"></div>', true)}
  <h2>Offene Positionen <small>${b.positions.length}</small></h2>
  <div class="card" id="botpos"></div>
  ${otherOrders.length ? fold('orders', 'Wartende Orders', `${otherOrders.length} · ${[...new Set(otherOrders.map((o) => coin(o.symbol).split('/')[0]))].slice(0, 3).map(esc).join(', ')}`,
    `<div class="card tight">${moreList(otherOrders.map((o) => `<div class="li"><span class="grow">${esc(coin(o.symbol))}</span>
      <span class="muted">${o.kind === 'trail' ? 'Trailing' : o.kind === 'trigger' ? 'Trigger' : 'Limit'} ${esc(o.side || '')}</span>
      <span class="mono">${price(o.trigger || o.price)}</span></div>`))}</div>`, true) : ''}
  <h2>Letzte Trades <small>antippen für Chart</small></h2>
  <div class="card tight" id="bottrades">${SKEL}</div>
  <h2>Welche Coins bringen Geld? <small>90 Tage</small></h2>
  <div class="card" id="botcoins">${SKEL}</div>
  <h2>Gebühren <small>30 Tage</small></h2>
  <div class="card" id="botfees">${SKEL}</div>
  ${b.git ? `<div class="lbl" style="text-align:center">Version ${esc(b.git.hash)} · ${esc(b.git.subject)}</div>` : ''}`;
}

// Kopf der Bot-Seite: Ampel Live gegen Backtest, Version (die Bewertung kommt vom Botbarometer, baroChip)
function drawBotChips(box, b, trades, race, reports) {
  const rep = reportInfo(reports.find((x) => x.bot === b.name) || {});
  box.innerHTML = `<span class="chip"><span class="lamp ${rep.lamp}"></span>${rep.short}</span>
    ${b.git ? `<span class="chip mono">${esc(b.git.hash)}</span>` : ''}`;
}

// SL greift vor der Liquidation -> Abstand ist unkritisch, nur grau zeigen
function liqInfo(p) {
  const slFirst = Boolean(p.sl && p.liq && (p.side === 'long' ? p.sl > p.liq : p.sl < p.liq));
  const liqCol = p.liq_pct == null ? 'var(--muted)' : slFirst ? 'var(--dim)'
    : p.liq_pct < 8 ? 'var(--down)' : p.liq_pct < 15 ? 'var(--warn)' : 'var(--up)';
  return { slFirst, liqCol };
}

// Preisleiter: SL, Einstieg, Kurs, TP (und Liquidation, falls sie vor dem SL liegt) auf einer Achse
function ladder(p, slFirst, liqCol) {
  if (!p.mark || !p.entry) return '';
  const showLiq = p.liq && !slFirst;
  const trail = !p.tp && p.trail ? p.trail : null;
  const marks = [['S', p.sl, 'var(--down)', 0], ['T', p.tp, 'var(--up)', 0], ['A', trail, 'var(--up)', 0], ['E', p.entry, 'var(--muted)', 1], ['L', showLiq ? p.liq : null, 'var(--down)', 1],
    ['R', p.renko && !p.renko.done ? p.renko.px : null, 'var(--b4)', 0], ['X', p.aus ? p.aus.px : null, 'var(--b4)', 0]]
    .filter((m) => m[1]);
  const vals = [...marks.map((m) => m[1]), p.mark];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const tUp = trail && trail > p.entry;
  if (trail) { const ext = (hi - lo) * 0.2; if (tUp) hi += ext; else lo -= ext; }
  const X0 = 12, X1 = 308, x = (v) => (hi > lo ? X0 + (v - lo) / (hi - lo) * (X1 - X0) : (X0 + X1) / 2);
  const zone = (a, b, col) => (a && b ? `<rect x="${Math.min(x(a), x(b)).toFixed(1)}" y="25" width="${Math.abs(x(a) - x(b)).toFixed(1)}" height="8" fill="${col}" fill-opacity=".22"/>` : '');
  const tail = trail ? `<rect x="${Math.min(x(p.entry), x(trail)).toFixed(1)}" y="25" width="${Math.abs(x(p.entry) - x(trail)).toFixed(1)}" height="8" fill="var(--up)" fill-opacity=".12"/>
      <line x1="${x(trail).toFixed(1)}" x2="${tUp ? X1 - 2 : X0 + 2}" y1="29" y2="29" stroke="var(--up)" stroke-width="2" stroke-dasharray="4 3"/>
      <path d="M${tUp ? X1 : X0} 29 l${tUp ? -8 : 8} -6 v12 z" fill="var(--up)"/>` : '';
  const ticks = marks.map(([l, v, col, below]) => `<line x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="19" y2="39" stroke="${col}" stroke-width="2"${l === 'L' || l === 'A' ? ' stroke-dasharray="3 2"' : ''}/>
    <text x="${x(v).toFixed(1)}" y="${below ? 52 : 13}" text-anchor="middle" fill="${col}">${l}</text>`).join('');
  const pct = (v) => (v / p.mark - 1) * 100 * (p.side === 'short' ? -1 : 1);
  const toSl = p.sl ? Math.abs(p.mark / p.sl - 1) * 100 : null, toTp = p.tp ? Math.abs(p.tp / p.mark - 1) * 100 : null;
  return `<svg class="ladder" viewBox="0 0 320 58" role="img" aria-label="Preisleiter">
      <line x1="${X0}" x2="${X1}" y1="29" y2="29" stroke="var(--line)" stroke-width="2"/>
      ${zone(p.sl, p.entry, p.sl && (p.sl - p.entry) * (p.side === 'short' ? -1 : 1) > 0 ? 'var(--up)' : 'var(--down)')}${zone(p.entry, p.tp, 'var(--up)')}${tail}${ticks}
      <circle cx="${x(p.mark).toFixed(1)}" cy="29" r="6" fill="var(--text)" stroke="var(--card)" stroke-width="2.5"/></svg>
    <div class="ladtxt"><span><i style="background:var(--down)"></i>${p.nosl && !p.sl ? 'Kein Stop-Loss (Regel) – Verlustgrenze ist die Liquidation L'
      : `S = ${p.nosl ? 'Trailing-Stop' : 'Stop-Loss'}${toSl != null ? ` <b class="mono">${nf(toSl, 1)} %</b> entfernt` : ' <b class="warn">fehlt</b>'}`}</span>
      ${trail ? `<span><i style="background:var(--up)"></i>A = Trailing-Start <b class="mono">${nf(Math.abs(trail / p.mark - 1) * 100, 1)} %</b> entfernt</span>
        <span class="tnote">Ab ${price(trail)} folgt der Stop dem Kurs mit ${p.trail_cb != null ? nf(p.trail_cb, 1) + ' %' : 'festem'} Abstand. Kein festes Ziel (Pfeil).</span>`
        : p.renko && !p.tp ? '<span><i style="background:var(--b4)"></i>Kein festes Take-Profit – Ausstieg am Renko-Gegenstein R (siehe oben)</span>'
        : p.aus && !p.tp ? `<span><i style="background:var(--b4)"></i>X = Ausstieg bei Tagesschluss ${p.side === 'short' ? 'über' : 'unter'} <b class="mono">${nf(Math.abs(p.aus.px / p.mark - 1) * 100, 1)} %</b> entfernt</span>`
        : p.ziel && !p.tp ? '<span><i style="background:var(--up)"></i>Kein festes Take-Profit – Ausstieg siehe oben</span>'
        : `<span><i style="background:var(--up)"></i>T = Take-Profit${toTp != null ? ` <b class="mono">${nf(toTp, 1)} %</b> entfernt` : ' —'}</span>`}
      <span><i style="background:var(--muted)"></i>E = Einstieg · ● = Kurs <b class="mono ${cls(pct(p.entry) * -1)}">${signed(-pct(p.entry), 1)} %</b></span>
      ${p.liq ? `<span><i style="background:${liqCol}"></i>${showLiq ? 'L = ' : ''}Liquidation ${price(p.liq)} · <b class="mono" style="color:${liqCol}">${nf(p.liq_pct, 1)} %</b>${slFirst ? ' · SL greift vorher' : ''}</span>` : ''}</div>`;
}

// Lange Listen: zuerst n Zeilen, der Rest hinter "alle zeigen"
function moreList(rows, n = 5) {
  if (rows.length <= n) return rows.join('');
  return `${rows.slice(0, n).join('')}<div class="morebox" hidden>${rows.slice(n).join('')}</div>
    <button type="button" class="showmore">alle ${rows.length} zeigen</button>`;
}

const paperQ = (b) => (b && b.paper ? '&paper=1' : '');   // Papier-Trades nur auf Papier-Bot-Seiten mitladen

function tradeRows(trades, withBot) {
  if (!trades.length) return '<div class="empty">Noch keine geschlossenen Trades</div>';
  return moreList(trades.slice(0, 25).map((t) => `<a class="li" href="#/trade/${encodeURIComponent(t.pid)}">
    <span class="muted" style="width:86px">${timeStr(t.utime)}</span>
    <span class="grow">${t.bot && withBot ? `<i class="bdot" style="background:${botColor(t.bot)}"></i>` : ''}${esc(coin(t.symbol))} <span class="muted">${esc(t.side || '')}${withBot ? ' · ' + esc(t.bot || '') : ''}</span></span>
    <b class="mono ${cls(t.net)}">${signed(t.net)}</b>${icon.chev}</a>`));
}

// Papier-Bot: Trades aus der Trade-Tabelle (antippbar fuer den Chart), Art/Grund aus dem Papierkonto dazu
function paperTradeRows(trades, letzte) {
  const why = new Map((letzte || []).map((c) => [`${c.coin}|${c.ms}`, [c.art, c.grund].filter(Boolean).join(' · ')]));
  if (!trades.length) return '<div class="empty">Noch keine geschlossenen Trades</div>';
  return moreList(trades.slice(0, 25).map((t) => `<a class="li" href="#/trade/${encodeURIComponent(t.pid)}">
    <span class="muted" style="width:86px">${timeStr(t.utime)}</span>
    <span class="grow">${esc(coin(t.symbol))} <span class="muted">${esc(why.get(`${coin(t.symbol).split('/')[0]}|${t.utime}`) || t.side || '')}</span></span>
    <b class="mono ${cls(t.net)}">${signed(t.net)}</b>${icon.chev}</a>`));
}

const ALERT_FOLDS = ['al_crit', 'al_warn', 'al_info', 'al_hid', 'al_seen', 'al_tl'];
function viewAlerts() {
  const live = liveAlerts(), hid = state.alerts.filter((a) => a.hidden && !a.seen), seen = state.alerts.filter((a) => a.seen);
  const grp = (key, title, lvl, list, def, back) => {
    if (!list.length) return '';
    const g = groupAlerts(list);
    return fold(key, `${title} <span class="pill ${lvl}">${g.length}</span>`, [...new Set(list.map((x) => x.bot || 'alle'))].slice(0, 3).map(esc).join(', '),
      `<div class="alist">${g.map((x) => alertCard(x, back)).join('')}</div>`, def);
  };
  const open = ALERT_FOLDS.some((k) => !isFolded(k, ['al_info', 'al_hid', 'al_seen'].includes(k)));
  const n = groupAlerts(live.filter((a) => a.level !== 'info')).length;
  return `${header('Alarme', `${n} offen${seen.length ? ` · ${groupAlerts(seen).length} gesehen` : ''}${hid.length ? ` · ${hid.length} von ausgeblendeten Bots` : ''}`, linkBack())}
  <div class="row" style="justify-content:space-between;align-items:center"><span class="lbl">Gleiche Alarme sind zusammengefasst. „Gesehen“ gilt auf allen Geräten, bis sich etwas ändert.</span>
    <button class="btn ghost sm" id="foldall" type="button" style="flex:none">${open ? 'Alle einklappen' : 'Alle aufklappen'}</button></div>
  ${live.length ? '' : '<div class="ok">Alles in Ordnung – kein offener Alarm.</div>'}
  ${grp('al_crit', 'Kritisch', 'crit', live.filter((a) => a.level === 'crit'), false)}
  ${grp('al_warn', 'Warnung', 'warn', live.filter((a) => a.level === 'warn'), false)}
  ${grp('al_info', 'Hinweise', 'info', live.filter((a) => a.level === 'info'), true)}
  ${grp('al_hid', 'Ausgeblendete Bots', 'info', hid, true)}
  ${grp('al_seen', 'Gesehen', 'info', seen, true, true)}
  ${fold('al_tl', 'Was ist passiert?', 'letzte 7 Tage', `<div class="card" id="timeline">${SKEL}</div>`)}
  <div class="lbl" style="text-align:center">Geprüft: Bot läuft, Stop-Loss vorhanden, Abstand zur Liquidation, gleiche Coins in mehreren Bots, Orders ohne Position, Bitget erreichbar. Mitteilungen einstellen: unter System.</div>`;
}

function viewFlow() {
  return `${header('Geldfluss', 'Kapital rein / raus · nur Lagebild', true)}
  <div id="flowpage" style="display:flex;flex-direction:column;gap:14px"><div class="card">${SKEL}</div></div>`;
}
// Geldfluss laedt im Hintergrund (erster Abruf, alle 5 min neu): solange alle 15 s nachsehen
function loadFlow(id, draw) {
  cachedApi('/api/flow', 120000).then((d) => {
    const el = document.getElementById(id); if (!el) return;
    draw(el, d);
    if (d.laedt || !d.ts) { delete apiCache['/api/flow']; setTimeout(() => { if (document.getElementById(id)) loadFlow(id, draw); }, 15000); }
  }).catch(() => {});
}

// Gewinn-Anzeige: verdienen die Bots zusammen Geld? (Echtgeld + gewaehlte Papier-Bots)
const G_RNG = [['1', 'Heute'], ['7', '7 T'], ['30', '30 T'], ['90', '90 T'], ['from:2026-01-01', 'Ab 1.1.'], ['alles', 'Alles']];
const gRng = () => (G_RNG.some(([v]) => v === pref.grng) ? pref.grng : 'from:2026-01-01');
// Datenquelle: 'sim' = heutige Bots ab 01.01.2026 simuliert, ab dem Umschaltpunkt echte Kontodaten; 'echt' = nur echt
const G_Q = [['sim', 'Heutige Bots ab 1.1.'], ['echt', 'Nur echte Daten']];
const gQ = () => (pref.gq === 'echt' ? 'echt' : 'sim');
function viewGesamt() {
  const btns = G_RNG.map(([v, l]) => `<button type="button" data-grng="${v}" class="${gRng() === v ? 'on' : ''}">${l}</button>`).join('');
  const qb = G_Q.map(([v, l]) => `<button type="button" data-gq="${v}" class="${gQ() === v ? 'on' : ''}">${l}</button>`).join('');
  return `${header('Gewinn-Anzeige', 'Verdienen deine Bots zusammen Geld?', true)}
  <div class="ctrls"><div class="seg sm" role="group" aria-label="Zeitraum">${pref.from ? calBtn() : btns + calBtn()}</div></div>
  <div class="ctrls"><div class="seg sm" role="group" aria-label="Datenquelle">${qb}</div></div>
  <div id="gesamt" style="display:flex;flex-direction:column;gap:14px"><div class="card">${SKEL}</div></div>`;
}
async function gesamtToggle(c) {
  const err = document.getElementById('gselerr');
  c.disabled = true;
  try {
    await api('/api/gesamt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: c.dataset.gsel, an: c.checked }) });
    Object.keys(apiCache).filter((k) => k.startsWith('/api/gesamt')).forEach((k) => delete apiCache[k]);
    render();
  } catch (e) {
    c.checked = !c.checked; c.disabled = false;
    if (err) err.textContent = `Nicht gespeichert (${e.message}).`;
  }
}

function viewBaro() {
  return `${header('Botbarometer', 'alle im Cockpit eingeschalteten Bots', true)}
  <div id="baro" style="display:flex;flex-direction:column;gap:14px"><div class="card">${SKEL}</div></div>`;
}
// Chip "Barometer 64 Schön ↗" auf der Bot-Seite (Echtgeld und Papier)
function baroChip(box, name) {
  cachedApi('/api/barometer', 120000).then((d) => {
    const x = (d.bots || []).find((b) => b.name === name);
    if (!x || !box.isConnected) return;
    const tr = baroTrend(x.score, x.prev);
    box.insertAdjacentHTML('afterbegin', `<a class="chip" href="#/barometer" style="color:var(${baroVar(x.score)})">Barometer ${nf(x.score, 0)} · ${esc(x.label)} <span class="${tr.c}">${tr.a}</span></a>`);
  }).catch(() => {});
}

function viewTrade(pid) {
  return `<div class="head"><a class="round" href="#/" id="back" aria-label="Zurück">${icon.back}</a>
    <div class="t"><small>geschlossener Trade</small><h1 class="sm">Trade im Chart</h1></div><span></span></div>
  <div class="card"><div id="tradechart"><div class="empty">lädt Kerzen …</div></div></div>
  <div class="lbl" style="text-align:center">Kerzen von Bitgets öffentlichen Marktdaten, eine Abfrage beim Öffnen, ohne API-Schlüssel. Blau hinterlegt: Zeit im Trade.</div>`;
}

// ------------------------------------------------------------------ Mitteilungen (Web-Push, iOS ab 16.4 nur als App vom Home-Bildschirm)
const b64ToBytes = (b) => Uint8Array.from(atob((b + '='.repeat((4 - b.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function pushPanel(box) {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    box.innerHTML = `<div class="q">${standalone ? 'Dieses Gerät unterstützt keine Web-Mitteilungen (iOS 16.4 oder neuer nötig).'
      : 'Mitteilungen gehen auf dem iPhone nur, wenn das Cockpit vom <b>Home-Bildschirm</b> gestartet wird: Safari → Teilen → Zum Home-Bildschirm, dann von dort öffnen.'}</div>`;
    return;
  }
  const info = await api('/api/push/key');
  if (!info.key) { box.innerHTML = '<div class="q">Auf dem Server fehlt die Push-Bibliothek. Auf dem MINIPC <span class="mono">bash update.sh</span> ausführen.</div>'; return; }
  const reg = await navigator.serviceWorker.register('/sw.js');
  let sub = await reg.pushManager.getSubscription();
  const post = (path, body) => fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!sub || Notification.permission !== 'granted') {
    box.innerHTML = `<div class="q">Das Cockpit meldet sich von selbst, auch wenn die App zu ist: Bot steht, Position ohne Stop-Loss, Liquidationsgefahr, große Trades, Tagesabschluss.</div>
      <button class="btn" id="pushon" type="button">Mitteilungen einschalten</button><div class="err" id="pusherr" role="alert"></div>`;
    document.getElementById('pushon').addEventListener('click', async () => {
      try {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Mitteilungen wurden nicht erlaubt. Ändern unter iOS-Einstellungen → Mitteilungen → Cockpit.');
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(info.key) });
        const r = await post('/api/push/subscribe', { sub: sub.toJSON() });
        if (!r.ok) throw new Error('Server hat das Abo abgelehnt.');
        pushPanel(box);
      } catch (e) { document.getElementById('pusherr').textContent = e.message; }
    });
    return;
  }
  let prefs = (await api(`/api/push/prefs?endpoint=${encodeURIComponent(sub.endpoint)}`)).prefs;
  if (!prefs) prefs = (await (await post('/api/push/subscribe', { sub: sub.toJSON() })).json()).prefs;
  const hours = (sel) => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
  const mute = new Set(prefs.mute || []);
  const crit = (info.critical || []).map((k) => info.categories[k]).filter(Boolean).join(', ');
  box.innerHTML = `<div class="toggles">${Object.entries(info.categories).map(([k, l]) => `<label class="tg"><span>${esc(l)}</span>
      <input type="checkbox" class="sw" data-cat="${k}" ${prefs[k] ? 'checked' : ''}></label>`).join('')}</div>
    <h3 class="psub">Nachtruhe</h3>
    <label class="tg"><span class="tgl"><span>Nachtruhe</span><small>In dieser Zeit nur kritische Mitteilungen: ${esc(crit)}.</small></span>
      <input type="checkbox" class="sw" data-quiet ${prefs.quiet_on ? 'checked' : ''}></label>
    <div class="tg qrow"><span>von</span><select data-qf aria-label="Nachtruhe von">${hours(prefs.quiet_from)}</select>
      <span>bis</span><select data-qt aria-label="Nachtruhe bis">${hours(prefs.quiet_to)}</select></div>
    ${(info.bots || []).length ? `<h3 class="psub">Je Bot</h3>${info.bots.map((b) => `<label class="tg"><span style="color:${botColor(b)};font-weight:600">${esc(b)}</span>
      <input type="checkbox" class="sw" data-mute="${esc(b)}" ${mute.has(b) ? '' : 'checked'} aria-label="Mitteilungen von ${esc(b)}"></label>`).join('')}
      <span class="lbl">Aus = keine Mitteilungen dieses Bots (Tagesabschluss und Monatsrückblick kommen weiter).</span>` : ''}
    <div class="row" style="gap:8px;margin-top:10px"><button class="btn" id="pushtest" type="button">Test senden</button>
      <button class="btn ghost" id="pushoff" type="button">Ausschalten</button></div><div class="lbl" id="pushmsg"></div>`;
  const save = () => post('/api/push/subscribe', { sub: sub.toJSON(), prefs });
  box.querySelectorAll('[data-cat]').forEach((c) => c.addEventListener('change', () => { prefs[c.dataset.cat] = c.checked; save(); }));
  box.querySelector('[data-quiet]').addEventListener('change', (e) => { prefs.quiet_on = e.target.checked; save(); });
  box.querySelector('[data-qf]').addEventListener('change', (e) => { prefs.quiet_from = Number(e.target.value); save(); });
  box.querySelector('[data-qt]').addEventListener('change', (e) => { prefs.quiet_to = Number(e.target.value); save(); });
  box.querySelectorAll('[data-mute]').forEach((c) => c.addEventListener('change', () => {
    if (c.checked) mute.delete(c.dataset.mute); else mute.add(c.dataset.mute);
    prefs.mute = [...mute]; save();
  }));
  document.getElementById('pushtest').addEventListener('click', async () => {
    const r = await (await post('/api/push/test', { endpoint: sub.endpoint })).json();
    document.getElementById('pushmsg').textContent = r.sent ? 'Gesendet – kommt in wenigen Sekunden.' : 'Senden fehlgeschlagen. Mitteilungen einmal aus- und wieder einschalten.';
  });
  document.getElementById('pushoff').addEventListener('click', async () => {
    await post('/api/push/unsubscribe', { endpoint: sub.endpoint });
    await sub.unsubscribe();
    pushPanel(box);
  });
}

// ------------------------------------------------------------------ Auswertung in vier Bereichen (nur der gewaehlte wird geladen)
const GROUPS = [['ergebnis', 'Ergebnis'], ['bots', 'Bots'], ['trades', 'Trades'], ['markt', 'Markt']];
const curGroup = () => (GROUPS.some(([k]) => k === pref.atab) ? pref.atab : 'ergebnis');

function viewStats() {
  const g = curGroup(), nh = hiddenCount();
  return `${header('Auswertung', `${state.bots.length} angezeigte Bots`, linkBack())}
  <div class="tabseg" role="tablist" aria-label="Bereich">${GROUPS.map(([k, l]) => `<button type="button" role="tab" data-atab="${k}"
    aria-selected="${k === g}" class="${k === g ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${nh ? `<a class="hint" href="#/system"><span class="grow">Ohne ${nh} ausgeblendete${nh > 1 ? '' : 'n'} Bot${nh > 1 ? 's' : ''}</span><b>ändern ›</b></a>` : ''}
  <div class="rangebar"><span class="lbl">Zeitraum</span><div class="seg sm" role="group" aria-label="Zeitraum">
    ${pref.from ? '' : '<button type="button" class="on" aria-pressed="true">letzte 90 Tage</button>'}${calBtn()}</div></div>
  <div id="statsbody"><div class="card">${SKEL}</div></div>`;
}

// Ueberschrift mit i-Knopf; die Erklaerung steht in der Karte und ist nur auf Wunsch sichtbar
const viz = (id, title, sub, q) => `<h2>${title} <span class="h2r"><small>${sub}</small><button type="button" class="ibtn" aria-label="Erklärung: ${title}">i</button></span></h2>
  <div class="card"><p class="q"${pref.explain ? '' : ' hidden'}>${q}</p><div id="${id}">${SKEL}</div></div>`;

function goalCard() {
  const t = totals(state.bots), g = state.goal;
  const start = new Date(g.start).getTime(), end = new Date(g.end).getTime();
  const soll = Math.max(0, Math.min(100, (Date.now() - start) / (end - start) * 100));
  const ist = Math.min(100, t.equity / g.usdt * 100);
  return `<div class="card">
    <h2 style="margin:0">Ziel ${nf(g.usdt, 0)} USDT <small>bis ${new Date(g.end).toLocaleDateString('de-DE')} · <a class="linkbtn" href="#/system" data-foldopen="sys_goal">Ändern</a></small></h2>
    <div class="goalbar"><i style="width:${ist}%"></i><em style="left:${soll}%"></em></div>
    <div style="display:flex;justify-content:space-between;font-size:12px"><b style="color:var(--accent)">${nf(ist, 1)} % erreicht</b><span class="warn">Zeit vergangen: ${nf(soll, 0)} %</span></div>
    <span class="lbl">Kapital jetzt ${nf(t.equity)} USDT. Einzahlungen sind hier noch enthalten.</span>
  </div>`;
}

function calCard(s) {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const first = (new Date(y, m, 1).getDay() + 6) % 7;
  const daysIn = new Date(y, m + 1, 0).getDate();
  const byDay = Object.fromEntries(s.days.map((d) => [d.d, d.v]));
  const maxAbs = Math.max(1, ...s.days.map((d) => Math.abs(d.v)));
  let cells = '<span>Mo</span><span>Di</span><span>Mi</span><span>Do</span><span>Fr</span><span>Sa</span><span>So</span>';
  for (let i = 0; i < first; i++) cells += '<div class="blank"></div>';
  for (let d = 1; d <= daysIn; d++) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const v = byDay[key];
    let style = '';
    if (v != null && v !== 0) {
      const a = 0.25 + 0.6 * Math.min(1, Math.abs(v) / maxAbs);
      style = v > 0 ? `background:rgba(63,191,128,${a});color:#E9ECF1` : `background:rgba(242,118,127,${a});color:#FFE3E5`;
    }
    cells += `<div class="${d === now.getDate() ? 'today' : ''}" style="${style}">${d}${v != null ? `<small>${signed(v, 0)}</small>` : ''}</div>`;
  }
  return `<h2>${now.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })} <small>Gewinn pro Tag (USDT)</small></h2>
  <div class="card"><div class="cal">${cells}</div></div>`;
}

function groupBody(g, d) {
  if (g === 'ergebnis') return `${goalCard()}
  <h2>Monatsrückblick <small>zum Wischen</small></h2><div class="card"><div id="vizM">${SKEL}</div></div>
  ${calCard(d.stats)}
  ${viz('vizY', 'Gewinn pro Tag', '26 Wochen', 'Jedes Kästchen ein Tag (grün Gewinn, rot Verlust), darunter die Wochensumme. So siehst du gute und schlechte Phasen über ein halbes Jahr. Kästchen antippen zeigt Tag und Betrag.')}
  ${viz('vizA', 'Rückgang vom Höchststand', '90 Tage', 'Wie tief liege ich unter meinem besten Stand, und wie lange hat die Erholung gedauert?')}
  ${viz('vizP', 'Ziel-Prognose', 'bei gleichem Tempo', 'Wann wäre das Ziel erreicht, wenn es so weitergeht wie zuletzt?')}`;
  if (g === 'bots') return `<a class="card zlink" href="#/barometer"><div class="row2"><b>Botbarometer</b><span class="muted">öffnen ›</span></div>
    <span class="lbl">Alle eingeschalteten Bots automatisch bewertet und gewichtet, Echtgeld und Papier</span></a>
  <a class="card zlink" href="#/gesamt"><div class="row2"><b>Gewinn-Anzeige</b><span class="muted">öffnen ›</span></div>
    <span class="lbl">Verdienen die Bots zusammen Geld? Heutige Bots ab 1.1. (Simulation) oder nur echte Daten, BTC-Chart mit Bot-Oszillator</span></a>
  ${viz('vizS', 'Zeugnis &amp; Live gegen Backtest', 'Note je Bot', 'Welcher Bot läuft gut, welcher braucht Aufmerksamkeit? Die Note setzt sich aus Laufen, Live gegen Backtest, Gewinn, Rückgang und Gebühren zusammen. Zeile antippen zeigt die Begründung und den täglichen Live-Check des Bots.')}
  ${viz('vizB', 'Bot-Rennen', 'Start = 100', 'Welcher Bot entwickelt sich am besten, egal wie viel Geld auf seinem Konto liegt? Ein- und Auszahlungen zählen nicht als Gewinn oder Verlust: Sie sind herausgerechnet und mit einem kleinen Dreieck markiert (▲ Einzahlung, ▼ Auszahlung).')}
  ${viz('vizK', 'Welche Coins bringen Geld?', '90 Tage', 'Gewinn und Verlust je Coin, für jeden Bot einzeln.')}
  ${viz('vizU', 'Gebühren-Spiegel', '30 Tage', 'Wie viel zahlt jeder Bot an Gebühren, und wie viel wäre mit Limit-Orders sparbar?')}`;
  if (g === 'trades') return `${viz('vizC', 'Wohin das Geld geht', 'Zeitraum wählbar', 'Was bringen die Trades, und was fressen Gebühren und Funding wieder auf?')}
  ${viz('vizD', 'Jeder Trade ein Punkt', '90 Tage', 'Verlieren lange Trades öfter? Tragen wenige Ausreißer das Ergebnis? Punkt antippen.')}
  ${viz('vizE', 'Wann verdienen die Bots?', '90 Tage', 'Summe der Trades je Wochentag und Stunde, in der sie geschlossen wurden. Feld antippen.')}
  <h2>Letzte Trades <small>${d.stats.totals.count || 0} in 90 Tagen · antippen für Chart</small></h2>
  <div class="card tight">${tradeRows(d.stats.trades, true)}</div>`;
  const zc = (d.zones && d.zones.coins) || [], za = (art) => zc.filter((c) => c.art === art).length;
  return `<a class="card zlink" href="#/geldfluss"><div class="row2"><b>Geldfluss</b><span class="muted">öffnen ›</span></div>
    <span class="lbl">ETF-Zu- und Abflüsse, Liquidationen Long/Short, Futures-Geld – nur Lagebild</span></a>
  <a class="card zlink" href="#/zonen"><div class="row2"><b>Zonen: Treppe &amp; Aufzug</b><span class="muted">öffnen ›</span></div>
    <span class="lbl">${zc.length ? `${zc.length} Coins · Aufzug ${za('Aufzug')} · Treppe ${za('Treppe')} · Rückprall ${za('Rückprall')} · Stand ${ago(d.zones.ts)}`
      : 'wird berechnet …'}</span></a>
  ${viz('vizQ', 'Marktphase jetzt', 'BTC Tageschart', 'In welcher Phase ist der Markt, und wie schneiden deine Bots in genau dieser Phase ab?')}
  ${viz('vizO', 'Bots gegen BTC halten', 'beide ab 100', 'Hätten die Bots mehr gebracht, als das Geld einfach in BTC zu stecken? Finger über die Kurve.')}`;
}

const NEEDS = { ergebnis: ['stats', 'trades', 'dd'], bots: ['trades', 'tradesAll', 'race', 'reports'], trades: ['stats', 'trades'], markt: ['trades', 'dd', 'market', 'zones'] };
// Alles ab dem globalen Startdatum (fromQ); die Note im Zeugnis bleibt bei 30 Tagen (tradesAll)
const FETCH = {
  stats: () => api('/api/stats?bot=all'), trades: () => cachedApi('/api/trades?x=1' + fromQ()), tradesAll: () => cachedApi('/api/trades?x=1'),
  race: () => api('/api/race?range=Alles' + fromQ()),
  dd: () => api('/api/equity?bot=all&range=Alles&mode=gewinn' + fromQ()), reports: () => api('/api/reports'),
  market: () => api('/api/market').catch(() => null), zones: () => api('/api/zones').catch(() => null),
};

async function loadStats(el) {
  const g = curGroup(), keys = NEEDS[g];
  const vals = await Promise.all(keys.map((k) => FETCH[k]()));
  if (!el.isConnected || curGroup() !== g) return;
  const d = Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
  el.innerHTML = groupBody(g, d);
  const box = (id) => document.getElementById(id);
  if (g === 'ergebnis') {
    drawRecap(box('vizM'), d.trades, d.dd); drawYear(box('vizY'), d.stats.days); drawDrawdown(box('vizA'), d.dd); drawForecast(box('vizP'), d.dd, state.goal);
  } else if (g === 'bots') {
    drawGrades(box('vizS'), state.bots, d.tradesAll, d.race, d.reports); drawRace(box('vizB'), d.race);
    drawCoins(box('vizK'), d.trades); drawFees(box('vizU'), d.trades);
  } else if (g === 'trades') {
    drawCosts(box('vizC'), d.trades); drawScatter(box('vizD'), d.trades); drawHeatmap(box('vizE'), d.trades);
  } else {
    drawPhase(box('vizQ'), d.market, d.trades); drawVsBtc(box('vizO'), d.dd, d.market);
  }
}

// ------------------------------------------------------------------ System: alle Einstellungen an einem Ort
function viewSystem() {
  const s = state.server, g = state.goal, det = state.detected || [];
  const gb = (v) => v == null ? '—' : nf(v / 1073741824, 1);
  const bar = (used, total, label, txt) => {
    const pct = used != null && total ? used / total * 100 : null;
    const col = pct == null ? 'var(--dim)' : pct > 85 ? 'var(--down)' : pct > 65 ? 'var(--warn)' : 'var(--up)';
    return `<div class="li" style="border:0;padding:6px 0"><span style="width:76px">${label}</span>
      <div class="bar"><i style="width:${pct ?? 0}%;background:${col}"></i></div>
      <span class="mono muted" style="width:96px;text-align:right">${txt}</span></div>`;
  };
  const up = s.uptime_s ? `Server läuft seit ${Math.floor(s.uptime_s / 86400)} T ${Math.floor(s.uptime_s % 86400 / 3600)} h` : '';
  const nShown = det.filter((d) => d.shown).length;
  return `${header('System', up, linkBack())}
  <h2>Notaus <small>alle Echtgeld-Bots anhalten und glattstellen</small></h2>
  <div class="card nacard" id="notausbox">${SKEL}</div>
  ${fold('sys_act', 'Was der Server gerade macht', 'Masterrunner · Optimierung · Backtest', `<div class="card" id="actlist">${SKEL}</div>`)}
  <h2>Bots im Cockpit <small>${nShown} angezeigt · ${det.length - nShown} ausgeblendet</small></h2>
  <div class="card tight" id="botvis">
    <p class="lbl" style="margin:10px 0 4px;line-height:1.45">Automatisch erkannt: jeder Bot-Ordner auf dem Server mit <span class="mono">secret.json</span>, dazu Papierkonten.
      Ausgeblendete Bots zählen nirgends mit – nicht im Gesamtkapital, nicht bei Positionen und Alarmen, nicht in der Auswertung.
      Neu gefundene Bots starten ausgeblendet. An den Bots selbst ändert sich nichts.</p>
    ${det.map((d) => `<label class="tg"><span class="tgl"><span class="tgn"><b>${esc(d.name)}</b>${d.new && !d.zwilling_von ? '<span class="pill info">neu erkannt</span>' : ''}${d.zwilling_von ? `<span class="pill twin">Zwilling von ${esc(d.zwilling_von)}</span>` : d.paper ? '<span class="pill paper">Papier</span>' : ''}</span>
      <small>${!d.paper && !d.has_key ? 'kein API-Schlüssel · ' : ''}${d.running ? 'läuft' : 'steht'} · ${d.last_activity ? `letzter Lauf ${ago(d.last_activity)}` : 'kein Log gefunden'}${d.equity != null ? ` · ${nf(d.equity)} USDT` : ''}</small></span>
      <input type="checkbox" class="sw" data-vis="${esc(d.name)}"${d.shown ? ' checked' : ''} aria-label="${esc(d.name)} anzeigen"></label>`).join('')}
    <label class="tg"><span class="tgl"><span>Kritische Alarme ausgeblendeter Bots trotzdem melden</span>
      <small>Nur „kein Stop-Loss“ und Liquidationsgefahr. Dafür fragt das Cockpit diese Konten weiter bei Bitget ab (nur lesend).</small></span>
      <input type="checkbox" class="sw" id="crithid"${state.crit_hidden ? ' checked' : ''}></label>
    <div class="err" id="viserr" role="alert"></div>
  </div>
  <h2>Server</h2>
  <div class="card" style="gap:2px">
    ${bar(s.cpu_pct, 100, 'Prozessor', s.cpu_pct == null ? '—' : nf(s.cpu_pct, 0) + ' %')}
    ${bar(s.mem_used, s.mem_total, 'RAM', `${gb(s.mem_used)} / ${gb(s.mem_total)} GB`)}
    ${bar(s.disk_used, s.disk_total, 'Speicher', `${gb(s.disk_used)} / ${gb(s.disk_total)} GB`)}
  </div>
  <h2>Bots auf dem Server <small>angezeigte</small></h2>
  <div class="card tight">${state.bots.map((b) => `<div class="li" style="flex-direction:column;align-items:stretch;gap:4px">
    <div style="display:flex;align-items:center;gap:8px"><b class="grow">${esc(b.name)}</b>
      <span class="tag" style="${b.running ? 'color:var(--up);background:var(--up-bg)' : 'color:var(--down);background:var(--down-bg)'}">${b.running ? 'läuft' : 'steht'}</span></div>
    <div style="display:flex;flex-wrap:wrap;column-gap:12px;row-gap:2px;font-size:11px;white-space:nowrap" class="muted">
      <span class="mono">${b.git ? esc(b.git.hash) + ' · ' + new Date(b.git.date).toLocaleDateString('de-DE') : 'keine Git-Version'}</span>
      <span>letzter Lauf ${ago(b.last_activity)}</span>
      <span>alle ${b.cycle} min</span></div></div>`).join('')}</div>
  ${fold('sys_push', 'Mitteilungen', 'aufs iPhone', `<div class="card" id="pushbox">${SKEL}</div>`)}
  ${fold('sys_goal', 'Ziel', `${nf(g.usdt, 0)} USDT bis ${new Date(g.end).toLocaleDateString('de-DE')}`, `<div class="card">
    <form class="goalform" id="goalform" style="margin:0">
      <label>Ziel (USDT)<input type="number" id="g_usdt" inputmode="decimal" min="1" step="any" value="${g.usdt}" required></label>
      <label>Start<input type="date" id="g_start" value="${esc(g.start)}" required></label>
      <label>Bis<input type="date" id="g_end" value="${esc(g.end)}" required></label>
      <div class="row"><button class="btn" type="submit">Speichern</button></div>
      <div class="err" id="goalerr" role="alert"></div>
    </form></div>`, true)}
  ${fold('sys_view', 'Darstellung', 'Reihenfolge · Erklärtexte', `<div class="card tight">
    <div class="tg"><span>Reihenfolge der Bots</span>${sortSeg()}</div>
    <label class="tg"><span class="tgl"><span>Erklärtexte immer zeigen</span><small>Aus: nur nach Tippen auf i</small></span>
      <input type="checkbox" class="sw" id="explain"${pref.explain ? ' checked' : ''}></label>
    <div class="tg"><span class="tgl"><span>Auf- und zugeklappte Abschnitte</span><small>${Object.keys(pref.fold).length} gemerkt</small></span>
      <button class="btn ghost sm" id="foldreset" type="button">Zurücksetzen</button></div></div>`, true)}
  ${fold('sys_export', 'Trades exportieren', 'CSV für Excel / Steuer', exportCard(), true)}
  ${fold('sys_siri', 'Siri', '„Wie stehen meine Bots?“', `<div class="card" id="siribox">${SKEL}</div>`, true)}
  <div class="lbl" style="text-align:center">Bitget wird alle ${state.poll_seconds} s abgefragt – nur lesend.</div>`;
}

// ------------------------------------------------------------------ Notaus (schreibt: Crontab + Bitget-Orders)
// Ein Knopf: Cron-Zeilen der Echtgeld-Bots auskommentieren, laufende Durchgaenge abwarten, je Konto Einstiegs-Orders
// loeschen, Positionen per Market schliessen, Rest-Orders loeschen. Nur mit eigener PIN (data/notaus_pin).
let notausTimer = null;
const notausDirty = () => { const b = document.getElementById('notausbox');
  return Boolean(b && (b.querySelector('#napin')?.value || b.querySelector('#naok')?.checked || b.contains(document.activeElement))); };
const clockStr = (ts) => new Date(ts * 1000).toLocaleTimeString('de-DE');
function notausSteps(steps) {
  if (!steps.length) return '';
  return `<div class="nsteps">${steps.map((x) => `<div class="ns nl-${x.level}"><span class="mono">${clockStr(x.ts)}</span>
    <span>${x.bot ? `<b style="color:${botColor(x.bot)}">${esc(x.bot)}</b> ` : ''}${esc(x.text)}</span></div>`).join('')}</div>`;
}
async function notausPost(path, pin) {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
  if (r.status === 401) { showLogin(); throw new Error('login'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function notausPanel(box, note) {
  clearTimeout(notausTimer);
  const d = await api('/api/notaus');
  if (!box.isConnected) return;
  const pinField = (id) => `<label>Notaus-PIN<input type="password" id="${id}" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="PIN eingeben"></label>`;
  if (d.busy) {   // laeuft gerade: Protokoll live mitlesen
    box.innerHTML = `<div class="nhead busy"><span class="spin"></span><b>Notaus läuft …</b></div>${notausSteps(d.steps)}`;
    notausTimer = setTimeout(() => { if (box.isConnected) notausPanel(box).catch(() => {}); else refresh(); }, 2000);
    return;
  }
  if (d.active) {
    const left = d.left && Object.keys(d.left).length;
    const pbots = [...new Set(d.paused.map((p) => p.bot))];
    box.innerHTML = `<div class="nhead ${left ? 'err' : 'ok'}"><b>${left ? 'Notaus aktiv – nicht alles geschlossen' : 'Notaus aktiv – Bots angehalten'}</b>
        <small>ausgelöst ${new Date(d.started * 1000).toLocaleString('de-DE')}</small></div>
      <div class="lbl">${d.paused.length} Cron-Zeile${d.paused.length === 1 ? '' : 'n'} auskommentiert (${pbots.map(esc).join(', ') || '–'}).
        „Wieder starten“ schaltet genau diese Zeilen wieder ein, die Bots laufen ab ihrem nächsten Takt.</div>
      <details class="ndet"${left ? ' open' : ''}><summary>Protokoll (${d.steps.length} Schritte)</summary>${notausSteps(d.steps)}</details>
      <form class="goalform" id="naform" style="margin:0">${pinField('napin')}
        <div class="row"><button class="btn" type="submit">Wieder starten</button></div><div class="err" id="naerr" role="alert"></div></form>`;
    box.querySelector('#naform').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = box.querySelector('#naerr'); err.textContent = '';
      try {
        const j = await notausPost('/api/notaus/resume', box.querySelector('#napin').value);
        box.querySelector('#napin').value = '';
        await refresh();
        const nb = document.getElementById('notausbox');
        if (nb) await notausPanel(nb, `${j.lines} Cron-Zeile${j.lines === 1 ? '' : 'n'} wieder eingeschaltet`);
      } catch (e) { err.textContent = e.message; }
    });
    return;
  }
  // ausgeblendet + ohne Cron = stillgelegte Bots: Konto wird nur geprueft/geleert -> eine Sammelzeile statt vieler
  const quiet = d.bots.filter((b) => b.hidden && !b.cron);
  const rows = d.bots.filter((b) => !(b.hidden && !b.cron)).map((b) => `<div class="li"><b class="grow" style="color:${botColor(b.name)}">${esc(b.name)}${b.hidden ? ' <span class="pill paper">ausgeblendet</span>' : ''}</b>
      <span class="muted" style="font-size:11.5px;text-align:right">${b.cron ? `${b.cron} Cron-Zeile${b.cron === 1 ? '' : 'n'} → anhalten` : '<span class="warn">kein Cron → nur glattstellen</span>'}<br>
      ${b.shared ? 'gleiches Konto wie oben' : b.positions == null ? 'Konto nicht abgefragt' : `${b.positions} Pos. · ${b.orders} Orders`}</span></div>`).join('')
    + (quiet.length ? `<div class="li" style="flex-direction:column;align-items:stretch;gap:2px"><span class="muted" style="font-size:11.5px">Außerdem geprüft und geleert, falls dort etwas offen ist
      (ausgeblendet, laufen nicht per Cron):</span><span style="font-size:12px">${quiet.map((b) => esc(b.name)).join(', ')}</span></div>` : '');
  const npos = d.bots.reduce((a, b) => a + (b.shared ? 0 : b.positions || 0), 0);
  box.innerHTML = `${note ? `<div class="nhead ok"><b>${esc(note)}</b></div>` : ''}
    <div class="lbl" style="line-height:1.45">Hält alle Bots an, die mit echtem Geld handeln: ihre Cron-Zeilen werden auskommentiert, laufende Durchgänge abgewartet.
      Danach je Konto: Einstiegs-Orders löschen, <b>alle Positionen per Market schließen</b>, restliche Orders löschen, nachprüfen.
      Papier-Bots bleiben unberührt. Mitteilung und Zeitleiste bekommen jeden Schritt.</div>
    ${d.cron_error ? `<div class="err">Crontab nicht lesbar: ${esc(d.cron_error)} – Bots könnten nicht angehalten werden.</div>` : ''}
    <div class="card tight" style="background:var(--bg)">${rows || '<div class="empty">Kein Bot im Echtgeld-Modus.</div>'}</div>
    ${!d.pin_set ? '<div class="err">Keine Notaus-PIN auf dem Server. Anlegen: <span class="mono">echo 123456 &gt; ~/cockpit/data/notaus_pin</span></div>'
      : d.locked_min ? `<div class="err">Nach zu vielen falschen PINs gesperrt – noch ${d.locked_min} min.</div>` : `
    <form class="goalform" id="naform" style="margin:0">${pinField('napin')}
      <label class="tg" style="padding:2px 0"><span class="tgl"><span>Ja, alle Echtgeld-Positionen jetzt schließen</span><small>${npos} offene Position${npos === 1 ? '' : 'en'} laut letzter Abfrage</small></span>
        <input type="checkbox" class="sw" id="naok"></label>
      <div class="row"><button class="btn nbtn" type="submit" id="nago" disabled>Notaus auslösen</button></div>
      <div class="err" id="naerr" role="alert"></div></form>`}
    ${d.steps.length ? `<details class="ndet"><summary>Letztes Notaus${d.resumed ? ` · wieder gestartet ${new Date(d.resumed * 1000).toLocaleString('de-DE')}` : ''}</summary>${notausSteps(d.steps)}</details>` : ''}`;
  const form = box.querySelector('#naform');
  if (!form) return;
  const pin = form.querySelector('#napin'), ok = form.querySelector('#naok'), go = form.querySelector('#nago');
  const upd = () => { go.disabled = !(ok.checked && pin.value.trim().length >= 4); };
  pin.addEventListener('input', upd); ok.addEventListener('change', upd);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = form.querySelector('#naerr'); err.textContent = '';
    if (!confirm(`Notaus jetzt auslösen?\n\n${d.bots.map((b) => b.name).join(', ')} werden angehalten, alle Positionen per Market geschlossen.`)) return;
    go.disabled = true;
    try { await notausPost('/api/notaus/start', pin.value); pin.value = ''; ok.checked = false; await notausPanel(box); }
    catch (e) { err.textContent = e.message; upd(); }
  });
}

// ------------------------------------------------------------------ Bot-Einstellungen (settings.json der Bots)
// Abschnitt auf der Bot-Seite; auf der Seite eines Zwillings die Einstellungen des Echtgeld-Bots. Bleibt versteckt,
// wenn der Bot keine einstellbaren Felder hat.
let einstListe = null;   // letzte Antwort von /api/einstellungen: Abschnitt beim Neuzeichnen ohne Springen zeigen
function einstFold(name, fremd) {
  const da = Boolean(einstListe && einstListe.some((x) => x.bot === name));
  return `<div id="einstwrap"${da ? '' : ' hidden'}>${fold('einst', fremd ? `Einstellungen von ${esc(name)}` : 'Einstellungen', 'mit Notaus-PIN · wirkt ab dem nächsten Lauf',
    `<div class="card tight" id="einstbox" data-bot="${esc(name)}">${SKEL}</div>`)}</div>`;
}
// Nur die wichtigsten Felder; jede Aenderung mit Notaus-PIN. Die PIN bleibt 5 min im Speicher dieser Seite (nicht
// gespeichert), damit mehrere Schalter nacheinander gehen. Update.sh-Ruecksetzungen traegt der Server wieder ein.
let einstPin = '', einstPinTs = 0, einstNote = { text: '', ts: 0 };
const einstDirty = () => { const b = document.getElementById('einstbox');
  return Boolean(b && (b.contains(document.activeElement) || b.querySelector('.einum.chg'))); };
function einstPinNow() {
  if (Date.now() - einstPinTs > 300000) einstPin = '';
  return einstPin;
}
async function einstPost(body) {
  const r = await fetch('/api/einstellung', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) { showLogin(); throw new Error('login'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function einstPanel(box, d, note) {
  if (!d) d = await api('/api/einstellungen');
  einstListe = d.bots;
  if (!box.isConnected) return;
  const nur = box.dataset.bot;
  const wrap = document.getElementById('einstwrap');
  if (nur) d = { ...d, bots: d.bots.filter((x) => x.bot === nur) };
  if (wrap) wrap.hidden = !d.bots.length;
  if (!d.bots.length) return;
  if (!note && Date.now() - einstNote.ts < 10000) note = einstNote.text;   // Bestaetigung uebersteht das Neuzeichnen
  const hid = new Set(d.versteckt || []);
  const feld = (b, f) => {
    const key = esc(`${b.bot}|${f.id}`);
    const sub = `${f.gesperrt ? `<span class="warn">${esc(f.gesperrt)}</span>` : esc(f.hinweis || '')}${f.gemerkt ? ' · im Cockpit gesetzt' : ''}`;
    if (f.id === 'max_pos') {
      return `<div class="tg"><span class="tgl"><span>${esc(f.label)}</span><small>${sub}</small></span>
        <span class="einr"><input type="number" class="einum" data-ef="${key}" inputmode="numeric" min="${f.min}" max="${f.max}" step="1"
          value="${f.wert == null ? '' : f.wert}" placeholder="${f.leer_ok ? 'keine' : ''}" aria-label="${esc(b.bot)} ${esc(f.label)}">
        <button type="button" class="btn ghost sm" data-efsave="${key}" hidden>OK</button></span></div>`;
    }
    return `<label class="tg"><span class="tgl"><span>${esc(f.label)}</span><small>${sub}</small></span>
      <input type="checkbox" class="sw${f.id === 'echtgeld' ? ' swlive' : ''}" data-ef="${key}"${f.wert ? ' checked' : ''}${f.gesperrt && !f.wert ? ' disabled' : ''} aria-label="${esc(b.bot)} ${esc(f.label)}"></label>`;
  };
  box.innerHTML = `${note ? `<div class="nhead ok"><b>${esc(note)}</b></div>` : ''}
    <p class="lbl" style="margin:10px 0 4px;line-height:1.45">Schreibt direkt in <span class="mono">${esc(nur || 'die')}${nur ? '/' : ' '}settings.json</span> – wirksam ab dem nächsten Lauf.
      Jede Änderung braucht die Notaus-PIN und landet in der Zeitleiste. Setzt ein Update (<span class="mono">update.sh</span>) einen Wert zurück, trägt das Cockpit deinen Wert wieder ein und meldet es.</p>
    ${!d.pin_set ? '<div class="err">Keine Notaus-PIN auf dem Server – Einstellungen sind gesperrt.</div>'
      : d.locked_min ? `<div class="err">Nach zu vielen falschen PINs gesperrt – noch ${d.locked_min} min.</div>`
      : `<form class="goalform" id="einpinf" style="margin:4px 0" autocomplete="off"><label>Notaus-PIN<input type="password" id="einpin" inputmode="numeric" autocomplete="off" maxlength="12"
          placeholder="${einstPinNow() ? 'PIN gemerkt (5 min)' : 'PIN eingeben'}"></label></form>`}
    <div class="err" id="einerr" role="alert"></div>
    ${d.bots.map((b) => `<div class="einbot">${nur ? '' : `<div class="einh"><b style="color:${botColor(b.bot)}">${esc(b.bot)}</b>
        ${b.modus === 'papier' ? '<span class="pill paper">Papier</span>' : b.modus === 'echtgeld' ? '<span class="pill echt">Echtgeld</span>' : ''}
        ${hid.has(b.bot) ? '<span class="pill">ausgeblendet</span>' : ''}</div>`}
      ${b.felder.map((f) => feld(b, f)).join('')}</div>`).join('')}`;
  const err = box.querySelector('#einerr');
  const pinIn = box.querySelector('#einpin');
  if (pinIn) pinIn.addEventListener('input', () => { einstPin = pinIn.value.trim(); einstPinTs = Date.now(); });
  const lookup = (key) => { const [bn, fid] = key.split('|'); const b = d.bots.find((x) => x.bot === bn); return [b, b && b.felder.find((x) => x.id === fid)]; };
  const send = async (key, wert, undo) => {
    err.textContent = '';
    const [b, f] = lookup(key);
    const pin = einstPinNow();
    if (pin.length < 4) { undo(); err.textContent = 'Erst die Notaus-PIN eingeben.'; pinIn?.focus(); return; }
    if (f.id === 'echtgeld') {
      const txt = wert ? `${b.bot} auf ECHTGELD umschalten?\n\nAb dem nächsten Lauf handelt ${b.bot} mit echtem Geld auf Bitget (eigener API-Schlüssel).`
        : `${b.bot} auf PAPIER umschalten?\n\nAb dem nächsten Lauf keine echten Orders mehr. Offene Echtgeld-Positionen bei Bitget bitte selbst prüfen.`;
      if (!confirm(txt)) { undo(); return; }
    }
    box.querySelectorAll('[data-ef]').forEach((x) => { x.disabled = true; });
    try {
      const j = await einstPost({ bot: b.bot, feld: f.id, wert, pin });
      einstPinTs = Date.now();
      einstNote = { text: `${b.bot}: ${f.label} gespeichert`, ts: Date.now() };
      await refresh();
      const nb = document.getElementById('einstbox');
      if (nb && !nb.querySelector('.nhead')) await einstPanel(nb, j);
    } catch (e) {
      if (/PIN|gesperrt/.test(e.message)) { einstPin = ''; einstPinTs = 0; if (pinIn) pinIn.value = ''; }
      undo(); err.textContent = e.message;
      box.querySelectorAll('[data-ef]').forEach((x) => { const [, ff] = lookup(x.dataset.ef); x.disabled = Boolean(ff && ff.gesperrt && !ff.wert); });
    }
  };
  box.querySelectorAll('input.sw[data-ef]').forEach((c) => c.addEventListener('change', () => {
    send(c.dataset.ef, c.checked, () => { c.checked = !c.checked; });
  }));
  box.querySelectorAll('input.einum[data-ef]').forEach((n) => {
    const ok = box.querySelector(`[data-efsave="${CSS.escape(n.dataset.ef)}"]`);
    const alt = n.value;
    n.addEventListener('input', () => { const chg = n.value !== alt; n.classList.toggle('chg', chg); ok.hidden = !chg; });
    const go = () => { if (n.value === alt) return; send(n.dataset.ef, n.value === '' ? null : Number(n.value), () => { n.value = alt; n.classList.remove('chg'); ok.hidden = true; }); };
    ok.addEventListener('click', go);
    n.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
  });
  box.querySelector('#einpinf')?.addEventListener('submit', (ev) => ev.preventDefault());
}

// CSV-Export aller geschlossenen Trades (alle Bots, auch ausgeblendete) fuer ein Jahr oder einen Monat
function exportCard() {
  const now = new Date(), y = now.getFullYear();
  const months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  return `<div class="card">
    <div class="row" style="gap:8px">
      <label class="fld grow">Jahr<select id="exy">${[y, y - 1, y - 2].map((v) => `<option value="${v}">${v}</option>`).join('')}</select></label>
      <label class="fld grow">Monat<select id="exm"><option value="">ganzes Jahr</option>${months.map((m, i) => `<option value="${i + 1}"${i === now.getMonth() ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
    </div>
    <a class="btn" id="exbtn" href="/api/export.csv?year=${y}&month=${now.getMonth() + 1}" download>CSV herunterladen</a>
    <span class="lbl">Je Trade: Datum, Bot, Coin, Richtung, Menge, Ein- und Ausstieg, Kursgewinn, Gebühren, Funding, Netto – mit Summenzeile.
      Semikolon und Dezimalkomma, öffnet direkt in Excel/Numbers. Enthält alle Bots, auch ausgeblendete. Gespeichert sind Trades etwa ab Mitte August 2026.</span>
  </div>`;
}

// Anzeige ein-/ausblenden: gilt sofort fuer Uebersicht, Alarme und Auswertung (Server merkt es sich in data/bots.json)
async function saveVisibility() {
  const hidden = [...app.querySelectorAll('[data-vis]')].filter((c) => !c.checked).map((c) => c.dataset.vis);
  const crit = Boolean(document.getElementById('crithid')?.checked);
  const r = await fetch('/api/bots', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hidden, crit_hidden: crit }) });
  if (!r.ok) { const e = document.getElementById('viserr'); if (e) e.textContent = 'Speichern fehlgeschlagen.'; return; }
  await refresh();
  setTimeout(refresh, 8000);   // neu eingeblendete Bots: erste Bitget-Abfrage dauert ein paar Sekunden
}

// Siri-Kurzbefehl: Adresse mit eigenem Lese-Schluessel, Schritte zum Einrichten, Probe
async function siriPanel(box) {
  const url = location.origin + (await api('/api/siri')).path;
  box.innerHTML = `<div class="q">Mit der iOS-App <b>Kurzbefehle</b> liest Siri dir den Stand vor, ohne die App zu öffnen. So richtest du es einmal ein:</div>
    <ol class="steps">
      <li>Adresse kopieren: <button class="linkbtn" id="sicopy" type="button">Kopieren</button></li>
      <li>App <b>Kurzbefehle</b> → <b>+</b> → Aktion <b>„Inhalte von URL abrufen“</b> → die Adresse einfügen.</li>
      <li>Aktion <b>„Text sprechen“</b> darunter hinzufügen.</li>
      <li>Oben den Namen <b>„Wie stehen meine Bots“</b> eingeben, fertig. Dann: „Hey Siri, wie stehen meine Bots?“</li>
    </ol>
    <div class="mono siurl" id="siurl">${esc(url)}</div>
    <button class="btn ghost" id="sitest" type="button">Probe: so würde Siri antworten</button><div class="lbl" id="siout"></div>
    <div class="lbl">Die Adresse enthält einen eigenen Schlüssel. Er gibt nur diesen einen Satz frei, keine anderen Daten. Funktioniert nur, wenn Tailscale auf dem iPhone an ist.</div>`;
  box.querySelector('#sicopy').addEventListener('click', async (ev) => {
    try { await navigator.clipboard.writeText(url); ev.target.textContent = 'Kopiert'; } catch (e) {
      const r = document.createRange(); r.selectNodeContents(box.querySelector('#siurl')); getSelection().removeAllRanges(); getSelection().addRange(r);
      ev.target.textContent = 'Markiert – jetzt kopieren';
    }
  });
  box.querySelector('#sitest').addEventListener('click', async () => {
    box.querySelector('#siout').textContent = await (await fetch(url)).text();
  });
}

// ------------------------------------------------------------------ Zonen (Treppe/Aufzug, nur Anzeige)
function viewZones() {
  return `${header('Zonen', 'Treppe & Aufzug · Bitget 1h', true)}
  ${fold('z_info', 'So liest du die Zonen', 'Treppe · Aufzug · FVG-Leiter', `<div class="card"><span class="lbl">Jeder Coin ist gerade in einem Bein: langsam (<b>Treppe</b>), mindestens 3× schneller als das Bein davor
  (<b>Aufzug</b>) oder in der Gegenbewegung nach einem Aufzug (<b>Rückprall</b>). Gemessen in Tagesschwankungen σ.
  Das Band zeigt, wie weit solche Beine 2022–2026 typisch liefen (mittlere Hälfte, Strich = Median).
  <b>FVG-Leiter</b>: die nächsten offenen Fair Value Gaps (1D/4h) in Laufrichtung. Ein Aufzug endet in 41 % der Fälle in einer
  solchen Zone (Zufall 32 %); bricht er durch, fängt ihn die nächste überzufällig oft. Nur Orientierung: als Handelssignal war
  das 2025–26 nach Kosten nicht profitabel.</span></div>`, true)}
  <div id="zonen">${SKEL}</div>`;
}

// Auswahl bleibt beim Neuzeichnen erhalten (Filter, gewählter Coin, Kerzen-Cache)
const zoneUi = { sel: null, phase: 'alle', dir: 'alle', cd: {} };
function drawZones(el, z) {
  const lauf = z.laedt ? ` · berechnet ${z.fertig || 0}/${z.gesamt || '?'} Coins …` : '';
  if (!z.coins.length) { el.innerHTML = `<div class="empty">${z.laedt ? `Wird berechnet (${z.fertig || 0}/${z.gesamt || '?'} Coins, insgesamt 3–5 Minuten) …` : 'Keine Daten – Protokoll prüfen.'}</div>`; return; }
  const all = [...z.coins].sort((a, b) => b.fortschritt - a.fortschritt);
  const rows = all.filter((c) => (zoneUi.phase === 'alle' || c.art === zoneUi.phase) && (zoneUi.dir === 'alle' || c.richtung === zoneUi.dir));
  if (!rows.some((c) => c.coin === zoneUi.sel)) zoneUi.sel = rows.length ? rows[0].coin : null;
  const cur = rows.find((c) => c.coin === zoneUi.sel);
  el.innerHTML = `<div class="lbl" style="margin:4px 2px 8px">Stand ${ago(z.ts)} · ${all.length} Coins${lauf}</div>
    <div class="seg wrap" id="zph" role="group" aria-label="Phase"></div>
    <div class="seg wrap" id="zdi" role="group" aria-label="Richtung"></div>
    <div class="card"><h2 style="margin:0">Alle Coins <small>${rows.length} Coins</small></h2><div id="zall"></div></div>
    <div class="card" id="zcard">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px">
        <button class="btn ghost" id="zprev" type="button" aria-label="vorheriger Coin" style="min-width:44px">‹</button>
        <select id="zsel" aria-label="Coin wählen" style="flex:1;min-height:40px;border-radius:10px;background:var(--bg);color:var(--text);border:1px solid var(--line);padding:0 10px;font:inherit;font-weight:600">
          ${rows.map((c) => `<option value="${esc(c.coin)}"${c.coin === zoneUi.sel ? ' selected' : ''}>${esc(c.coin)} · ${c.richtung === 'hoch' ? '↗' : '↘'} ${esc(c.art)} · ${nf(100 * c.fortschritt, 0)} %</option>`).join('')}
        </select>
        <button class="btn ghost" id="znext" type="button" aria-label="nächster Coin" style="min-width:44px">›</button>
      </div>
      <div id="zchart">${cur ? '<div class="empty">Kerzen laden …</div>' : '<div class="empty">Kein Coin passt zum Filter.</div>'}</div>
      <span class="lbl">Punkt + senkrechte Linie: Start des aktuellen Beins. Blaues Band: wie weit solche Beine typisch laufen (gestrichelt = Median).
        Orange: offene FVG-Zonen in Laufrichtung (1 = nächste). Gepunktet: aktueller Kurs. Finger über den Chart: Kerzenwerte.</span>
    </div>
    <details class="card"><summary style="cursor:pointer;font-weight:600">Liste aller Coins (${rows.length})</summary>${zoneList(rows)}</details>`;
  const seg = (id, key, opts) => {
    const box = el.querySelector(id);
    opts.forEach(([v, l]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = l; b.className = zoneUi[key] === v ? 'on' : '';
      b.addEventListener('click', () => { zoneUi[key] = v; drawZones(el, z); });
      box.appendChild(b);
    });
  };
  const n = (art) => all.filter((c) => c.art === art).length;
  seg('#zph', 'phase', [['alle', `Alle ${all.length}`], ['Aufzug', `Aufzug ${n('Aufzug')}`], ['Treppe', `Treppe ${n('Treppe')}`], ['Rückprall', `Rückprall ${n('Rückprall')}`]]);
  seg('#zdi', 'dir', [['alle', 'beide Richtungen'], ['hoch', '↗ hoch'], ['runter', '↘ runter']]);
  const pick = (coin, scroll) => {
    zoneUi.sel = coin; drawZones(el, z);
    if (scroll) el.querySelector('#zcard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  drawZoneAll(el.querySelector('#zall'), rows, zoneUi.sel, (c) => pick(c, true));
  el.querySelector('#zsel').addEventListener('change', (e) => pick(e.target.value));
  const step = (d) => { const i = rows.findIndex((c) => c.coin === zoneUi.sel); if (rows.length) pick(rows[(i + d + rows.length) % rows.length].coin); };
  el.querySelector('#zprev').addEventListener('click', () => step(-1));
  el.querySelector('#znext').addEventListener('click', () => step(1));
  if (cur) zoneChart(el.querySelector('#zchart'), cur);
}

async function zoneChart(box, c) {
  const now = Date.now(), key = c.coin, hit = zoneUi.cd[key];
  try {
    let cd = hit && now - hit.t < 300000 && hit.start === c.start_ms ? hit.cd : null;
    if (!cd) {
      const from = Math.round(c.start_ms - Math.max(86400000, 0.35 * (now - c.start_ms)));
      cd = await api(`/api/candles?symbol=${encodeURIComponent(c.coin + '/USDT:USDT')}&from=${from}&to=${now}`);
      zoneUi.cd[key] = { t: now, start: c.start_ms, cd };
    }
    if (zoneUi.sel === c.coin && box.isConnected) drawZoneChart(box, c, cd);
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<div class="empty">Kerzen konnten nicht geladen werden (${esc(e.message)}).</div>`;
  }
}

function zoneList(rows) {
  const pz = (v) => v == null ? '—' : v < 0.01 ? Number(v).toPrecision(4).replace('.', ',') : price(v);
  const farbe = { Aufzug: 'var(--warn)', Treppe: 'var(--accent)', 'Rückprall': 'var(--up)' };
  return rows.map((c) => {
    const max = Math.max(c.q[2] * 1.35, c.gelaufen_sigma * 1.05), x = (v) => Math.min(100, 100 * v / max);
    const pfeil = c.richtung === 'hoch' ? '↗' : '↘';
    const ueber = c.gelaufen_sigma >= c.q[2] ? ' · über der Zone' : c.gelaufen_sigma >= c.q[0] ? ' · in der Zone' : '';
    return `<div class="pos" style="margin-bottom:8px">
      <div class="row" style="justify-content:space-between"><b>${esc(c.coin)}</b>
        <span style="color:${farbe[c.art]};font-weight:600">${pfeil} ${c.art} ${c.richtung}</span></div>
      <div style="position:relative;height:14px;border-radius:7px;background:var(--soft)" role="img"
        aria-label="${c.gelaufen_sigma} σ gelaufen, Zone ${c.q[0]} bis ${c.q[2]} σ">
        <div style="position:absolute;left:${x(c.q[0])}%;width:${x(c.q[2]) - x(c.q[0])}%;top:0;bottom:0;background:var(--accent-bg);border-radius:7px"></div>
        <div style="position:absolute;left:${x(c.q[1])}%;top:-2px;bottom:-2px;width:2px;background:var(--muted)"></div>
        <div style="position:absolute;left:0;width:${x(c.gelaufen_sigma)}%;top:4px;height:6px;border-radius:3px;background:${farbe[c.art]}"></div>
      </div>
      <div class="lbl">gelaufen <b>${nf(c.gelaufen_sigma, 1)} σ</b> (${nf(c.gelaufen_pct, 1)} %) in ${c.dauer_h} h · 1 σ = ${nf(c.sigma_pct, 1)} %${ueber}
        ${c.zurueck_sigma >= 0.5 ? ` · seit dem Extrem ${nf(c.zurueck_sigma, 1)} σ zurück` : ''}</div>
      <div class="lbl">typische Zone ${pz(c.zone[0])} – ${pz(c.zone[2])} (Median ${pz(c.zone[1])}) · Start ${pz(c.start)} · jetzt ${pz(c.preis)}</div>
      ${c.leiter && c.leiter.length ? `<div class="lbl">FVG-Leiter ${c.richtung === 'runter' ? 'darunter' : 'darüber'}: ${c.leiter.map((l, i) =>
        `<b>${i + 1}.</b> ${pz(l[0])} – ${pz(l[1])} <span style="color:var(--dim)">(${l[2]}, ${nf(100 * Math.abs((c.richtung === 'runter' ? l[1] : l[0]) / c.preis - 1), 1)} % entfernt)</span>`).join(' · ')}</div>` : ''}
    </div>`;
  }).join('');
}


// ------------------------------------------------------------------ Steuerung
function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const parts = h.split('/').filter(Boolean);
  const name = parts[0] === 'server' ? 'system' : parts[0] || 'home';   // alter Link #/server fuehrt zu System
  return { name, arg: parts[1] ? decodeURIComponent(parts[1]) : null, arg2: parts[2] ? decodeURIComponent(parts[2]) : null };
}

async function render() {
  if (!state) return;
  const r = route();
  tabs.hidden = false;
  const tab = { bot: 'home', trade: 'home', kpi: 'home', barometer: 'home', geldfluss: 'home', gesamt: 'auswertung', zonen: 'auswertung' }[r.name] || r.name;
  for (const a of tabs.querySelectorAll('a')) a.classList.toggle('on', a.dataset.tab === tab);
  const badge = document.getElementById('badge');
  const crit = groupAlerts(liveAlerts().filter((a) => a.level !== 'info')).length;
  badge.hidden = !crit; badge.textContent = crit;

  const html = r.name === 'bot' ? viewBot(r.arg) : r.name === 'trade' ? viewTrade(r.arg) : r.name === 'alarme' ? viewAlerts()
    : r.name === 'auswertung' ? viewStats() : r.name === 'system' ? viewSystem() : r.name === 'zonen' ? viewZones()
      : r.name === 'positionen' ? viewPositions() : r.name === 'kpi' ? viewKpi(r.arg, r.arg2)
        : r.name === 'barometer' ? viewBaro() : r.name === 'geldfluss' ? viewFlow() : r.name === 'gesamt' ? viewGesamt() : viewHome();
  app.innerHTML = html;
  updateMinibar();
  flashChanges();
  document.getElementById('reload')?.addEventListener('click', refresh);
  // Zurueck: in der App einen Schritt zurueck (dorthin, wo man herkam); direkt geoeffnet -> Uebersicht
  document.getElementById('back')?.addEventListener('click', (ev) => { if (navCount > 0) { ev.preventDefault(); history.back(); } });

  app.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { ui.range = b.dataset.range; setFrom(null); }));
  app.querySelectorAll('[data-from]').forEach((inp) => {
    inp.addEventListener('change', () => setFrom(inp.value || null));
    // Desktop: ganzer Knopf oeffnet den Kalender (iPhone oeffnet ihn beim Antippen ohnehin)
    inp.addEventListener('click', () => { try { inp.showPicker(); } catch (e) { /* nicht unterstuetzt */ } });
  });
  app.querySelectorAll('[data-fromclear]').forEach((b) => b.addEventListener('click', () => setFrom(null)));
  app.querySelectorAll('[data-grng]').forEach((b) => b.addEventListener('click', () => { pref.grng = b.dataset.grng; savePref(); render(); }));
  app.querySelectorAll('[data-gq]').forEach((b) => b.addEventListener('click', () => { pref.gq = b.dataset.gq; savePref(); render(); }));
  app.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { ui.mode = b.dataset.mode; render(); }));
  app.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => { pref.sort = b.dataset.sort; savePref(); render(); }));
  app.querySelectorAll('[data-atab]').forEach((b) => b.addEventListener('click', () => { pref.atab = b.dataset.atab; savePref(); render(); }));
  app.querySelectorAll('[data-vis]').forEach((c) => c.addEventListener('change', saveVisibility));
  document.getElementById('crithid')?.addEventListener('change', saveVisibility);
  document.getElementById('explain')?.addEventListener('change', (ev) => { pref.explain = ev.target.checked; savePref(); });
  document.getElementById('foldreset')?.addEventListener('click', () => { pref.fold = {}; savePref(); render(); });
  document.getElementById('foldall')?.addEventListener('click', () => {
    const open = [...app.querySelectorAll('[data-fold]')].some((s) => !s.classList.contains('closed'));
    ALERT_FOLDS.forEach((k) => { pref.fold[k] = open; });
    savePref(); render();
  });
  bindGoalForm();
  // CSV-Export: Link passt sich an Jahr/Monat an
  const exy = document.getElementById('exy'), exm = document.getElementById('exm'), exb = document.getElementById('exbtn');
  if (exy && exm && exb) [exy, exm].forEach((s) => s.addEventListener('change', () => { exb.href = `/api/export.csv?year=${exy.value}&month=${exm.value}`; }));
  const eq = (bot) => api(`/api/equity?bot=${encodeURIComponent(bot)}&range=${ui.range}&mode=${ui.mode}${fromQ()}`);
  const ap = document.getElementById('allpos'); if (ap) drawPositions(ap, allPositions(), true);
  const bp = document.getElementById('botpos');
  if (bp) { const bb = state.bots.find((x) => x.name === r.arg); drawPositions(bp, (bb.paper ? bb.paper.positions || [] : bb.positions).map((p) => ({ ...p, bot: bb.name })), false, 5); }
  try {
    if (r.name === 'home') {
      // Was der Server gerade tut: Karte oben + Markierung an den Bot-Zeilen
      api('/api/activity').then((a) => {
        const ab = document.getElementById('actbox'); if (ab) drawActivityCard(ab, a);
        app.querySelectorAll('[data-act]').forEach((s) => { s.innerHTML = actPill(a, s.dataset.act); });
      }).catch(() => {});
      // Gewinn-Anzeige als Karte: gleicher Zeitraum und gleiche Datenquelle wie die Seite (Standard: heutige Bots ab 1.1.)
      cachedApi(`/api/gesamt?range=${gRng()}&quelle=${gQ()}${fromQ()}`, 60000).then((d) => { const gx = document.getElementById('gesamtbox'); if (gx) drawGesamtCard(gx, d); }).catch(() => {});
      cachedApi('/api/barometer', 120000).then((d) => { const bx = document.getElementById('barobox'); if (bx) drawBaroCard(bx, d); }).catch(() => {});
      loadFlow('flowbox', drawFlowCard);
      const sbx = document.getElementById('sincebox');
      if (sbx) cachedApi(`/api/since?ts=${sinceTs}`, 60000).then((d) => { if (sbx.isConnected) drawSince(sbx, d); }).catch(() => sbx.remove());
      // Kurve + Markierungen (Trades, Ein-/Auszahlungen, inkl. offen) und Mini-Kurven je Bot
      const [pts, trades, transfers, open, race] = await Promise.all([eq('all'), cachedApi('/api/trades?x=1' + fromQ()).catch(() => []),
        cachedApi(`/api/transfers?bot=all&range=${ui.range}${fromQ()}`, 300000).catch(() => []),
        api(`/api/open?bot=all&range=${ui.range}${fromQ()}`).catch(() => []), cachedApi('/api/race?range=1W&paper=1', 300000).catch(() => null)]);
      const ex = { trades, transfers, open };
      const el = document.getElementById('homechart'); if (el) { el.innerHTML = chartWithSummary(pts, ex); bindScrub(el, pts, ex); }
      (race?.bots || []).forEach((s) => { const sp = app.querySelector(`[data-spark="${CSS.escape(s.name)}"]`); if (sp) sp.innerHTML = sparkSvg(s.v); });
    } else if (r.name === 'gesamt') {
      const el = document.getElementById('gesamt');
      const d = await cachedApi(`/api/gesamt?range=${gRng()}&quelle=${gQ()}${fromQ()}`, 60000).catch((e) => { if (el) el.innerHTML = `<div class="card"><div class="empty">Nicht ladbar (${esc(e.message)}).</div></div>`; return null; });
      if (d && el?.isConnected) drawGesamt(el, d, gesamtToggle);
    } else if (r.name === 'geldfluss') {
      loadFlow('flowpage', drawFlowPage);
    } else if (r.name === 'barometer') {
      const d = await cachedApi('/api/barometer', 120000);
      const el = document.getElementById('baro'); if (el) drawBarometer(el, d);
    } else if (r.name === 'positionen') {
      const ex = document.getElementById('expo'); if (ex) drawExposure(ex, state.bots);
      const [market, scen] = await Promise.all([api('/api/market').catch(() => null), cachedApi('/api/scenario', 600000).catch(() => null)]);
      const kn = document.getElementById('kanal');
      const kanal = (sc, kd) => { if (kn?.isConnected) drawKanal(kn, allPositions(), market, sc, kd, totals(state.bots).equity); };
      const kd = await api('/api/kanal').catch((e) => { if (kn) kn.innerHTML = `<div class="empty">BTC-Kerzen nicht ladbar (${esc(e.message)}).</div>`; return null; });
      if (kd) kanal(scen, kd);
      // Kursgeschichte laedt noch (erster Start, neuer Coin): nur den Kanal alle 20 s neu zeichnen, bis sie da ist
      if (kd && scen?.laedt) {
        delete apiCache['/api/scenario'];
        const again = async () => {
          if (route().name !== 'positionen') return;
          const s2 = await api('/api/scenario').catch(() => null);
          if (!s2) return;
          if (!s2.laedt) apiCache['/api/scenario'] = { t: Date.now(), d: s2 }; else setTimeout(again, 20000);
          if (!scrubbing) kanal(s2, kd);
        };
        setTimeout(again, 20000);
      }
      const f = document.getElementById('funding'); if (f) drawFunding(f, allPositions(), market);
    } else if (r.name === 'bot') {
      const b = state.bots.find((x) => x.name === r.arg);
      if (!b) return;
      const eb = document.getElementById('einstbox');
      if (eb) einstPanel(eb).catch((e) => { eb.innerHTML = `<div class="empty">Einstellungen nicht ladbar (${esc(e.message)}).</div>`; });
      const pcx = document.getElementById('barochip'); if (pcx) baroChip(pcx, b.name);
      const enc = encodeURIComponent(r.arg);
      const [pts, st, trades, tradesAll, race, reports, transfers, open, teams] = await Promise.all([eq(r.arg), api(`/api/stats?bot=${enc}`),
        cachedApi('/api/trades?x=1' + paperQ(b) + fromQ()), cachedApi('/api/trades?x=1' + paperQ(b)), b.paper ? null : cachedApi('/api/race?range=Alles', 300000),
        b.paper ? [] : api('/api/reports'),
        b.paper ? [] : cachedApi(`/api/transfers?bot=${enc}&range=${ui.range}${fromQ()}`, 300000).catch(() => []),
        b.paper ? [] : api(`/api/open?bot=${enc}&range=${ui.range}${fromQ()}`).catch(() => []),
        b.paper ? [] : cachedApi(`/api/teams?bot=${enc}`, 300000).catch(() => [])]);
      // teamTrades: alle gespeicherten Trades des Bots (fuer das Ergebnis je Team, unabhaengig vom Startdatum)
      const ex = { trades: trades.filter((x) => x.bot === r.arg), transfers, open, teams, teamTrades: tradesAll.filter((x) => x.bot === r.arg) };
      const c = document.getElementById('botchart'); if (c) { c.innerHTML = chartWithSummary(pts, ex); bindScrub(c, pts, ex); }
      const ti = document.getElementById('teaminfo'); if (ti) showTeam(ti, teams, null, ex.teamTrades);
      const tl = document.getElementById('teamlist'); if (tl) drawTeamList(tl, teams, ex.teamTrades);
      const kp = document.getElementById('botkpi'); if (kp) drawKpis(kp, ex.trades, pts, r.arg);
      const t = document.getElementById('bottrades'); if (t) t.innerHTML = b.paper ? paperTradeRows(st.trades, b.paper.letzte) : tradeRows(st.trades, false);
      const k = document.getElementById('botcoins'); if (k) drawCoins(k, trades, r.arg);
      const fe = document.getElementById('botfees'); if (fe) drawFees(fe, trades.filter((x) => x.bot === r.arg));
      // Note immer ueber die letzten 30 Tage, unabhaengig vom gewaehlten Startdatum
      const ch = document.getElementById('botchips');
      if (ch) {
        drawBotChips(ch, b, tradesAll, race, reports);
        baroChip(ch, b.name);
        // Laeuft gerade etwas fuer diesen Bot (Masterrunner, Optimierung, Backtest ...)?
        api('/api/activity').then((a) => { const g = actOf(a, b.name)[0]; if (g && ch.isConnected) ch.insertAdjacentHTML('afterbegin', `<span class="chip">${actPill(a, b.name)} seit ${durTxt(Date.now() / 1000 - g.start)}</span>`); }).catch(() => {});
      }
    } else if (r.name === 'kpi') {
      // Kennzahl im Verlauf: Kurve des Bots (fuer Rueckgang und Zeitraum) + Trades des Bots
      const [pts, trades] = await Promise.all([eq(r.arg), cachedApi('/api/trades?x=1' + paperQ(state.bots.find((x) => x.name === r.arg)) + fromQ())]);
      const kb = document.getElementById('kpibox');
      if (kb && KPI[r.arg2]) drawKpiDetail(kb, r.arg2, trades.filter((x) => x.bot === r.arg), pts);
    } else if (r.name === 'trade') {
      const box = document.getElementById('tradechart');
      const t = await api(`/api/trade?pid=${encodeURIComponent(r.arg)}`);
      try {
        // fibot: Kanal, A/B, Zone, Stop und Ziel nachgerechnet (beim ersten Oeffnen einige Sekunden, danach gespeichert)
        let cd = null, note = null;
        if (t.bot === 'fibot') {
          if (box && !box.querySelector('svg')) box.innerHTML = '<div class="empty">lädt Kerzen und rechnet Kanal, A und B nach …</div>';
          try { const s = await api(`/api/setup?pid=${encodeURIComponent(r.arg)}`); if (s && s.setup) cd = s; else note = s && s.error; }
          catch (e) { note = e.message; }
        }
        if (!cd) cd = await api(`/api/candles?symbol=${encodeURIComponent(t.symbol)}&from=${t.ctime}&to=${t.utime}`);
        if (box) drawTradeChart(box, t, cd, note);
      } catch (e) { if (box) box.innerHTML = `<div class="empty">Kerzen konnten nicht geladen werden (${esc(e.message)}).</div>`; }
    } else if (r.name === 'zonen') {
      const el = document.getElementById('zonen'); const z = await api('/api/zones');
      if (el) drawZones(el, z);
      if (z.laedt) setTimeout(() => { if (route().name === 'zonen') render(); }, 15000);
    } else if (r.name === 'system') {
      const al = document.getElementById('actlist');
      if (al) api('/api/activity').then((a) => { if (al.isConnected) drawActivity(al, a); }).catch(() => { al.innerHTML = ''; });
      const pb = document.getElementById('pushbox');
      if (pb) pushPanel(pb).catch((e) => { pb.innerHTML = `<div class="empty">Mitteilungen nicht verfügbar (${esc(e.message)}).</div>`; });
      const nb = document.getElementById('notausbox');
      if (nb) notausPanel(nb).catch((e) => { nb.innerHTML = `<div class="empty">Notaus-Status nicht ladbar (${esc(e.message)}).</div>`; });
      const sb = document.getElementById('siribox'); if (sb) await siriPanel(sb);
    } else if (r.name === 'alarme') {
      const tl = document.getElementById('timeline');
      const ev = await api('/api/events');
      if (tl) drawTimeline(tl, ev);
    } else if (r.name === 'auswertung') {
      const el = document.getElementById('statsbody');
      if (el) await loadStats(el);
    }
  } catch (e) { /* Login-Wechsel oder Netzwerk: naechster Refresh versucht es erneut */ }
}

function bindGoalForm() {
  const form = document.getElementById('goalform');
  if (!form) return;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const body = { usdt: Number(document.getElementById('g_usdt').value), start: document.getElementById('g_start').value,
      end: document.getElementById('g_end').value };
    const r = await fetch('/api/goal', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) { document.getElementById('goalerr').textContent = 'Ungültig: Betrag > 0 und „Bis“ nach „Start“.'; return; }
    state.goal = await r.json();
    render();
  });
}

async function refresh() {
  if (loading) return;
  loading = true;
  document.getElementById('reload')?.classList.add('spin');
  try {
    state = await api('/api/state');
    offline = false;
    cacheState(state);
    const y = window.scrollY;
    await render();
    window.scrollTo(0, y);
  } catch (e) {
    const cached = e.message !== 'login' && !state ? cachedState() : null;
    if (cached) {
      // ohne Verbindung: letzten gemerkten Stand zeigen, deutlich als offline markiert
      state = cached; offline = true;
      await render();
    } else if (e.message !== 'login' && !state) app.innerHTML = `<div class="note">Server nicht erreichbar (${esc(e.message)}). Ist Tailscale auf dem iPhone an?</div>`;
    else if (e.message !== 'login') {
      offline = true;
      // alter Stand bleibt sichtbar, aber deutlich als veraltet markiert
      const f = document.getElementById('fresh'); if (f) f.outerHTML = freshHtml(true);
      updateMinibar(true);
    }
  } finally {
    loading = false;
    document.getElementById('reload')?.classList.remove('spin');
  }
}

function showLogin() {
  state = null;
  tabs.hidden = true;
  app.innerHTML = `<form class="login" id="login">
    <h1>Bot-Cockpit</h1>
    <label>Passwort<input type="password" id="pw" autocomplete="current-password" required></label>
    <button class="btn" type="submit">Anmelden</button>
    <div class="err" id="err" role="alert"></div></form>`;
  document.getElementById('login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('pw').value }) });
    if (r.ok) refresh(); else document.getElementById('err').textContent = 'Passwort falsch.';
  });
}

// Ein Klick-Waechter fuer die ganze App: Abschnitte auf-/zuklappen, i-Erklaerungen, Spruenge mit Vorauswahl
app.addEventListener('click', (ev) => {
  const h = ev.target.closest('.foldh');
  if (h) {
    const sec = h.closest('[data-fold]');
    const closed = !sec.classList.contains('closed');
    sec.classList.toggle('closed', closed);
    h.setAttribute('aria-expanded', String(!closed));
    pref.fold[sec.dataset.fold] = closed;
    savePref();
    return;
  }
  const ib = ev.target.closest('.ibtn');
  if (ib) {
    const q = ib.closest('h2')?.nextElementSibling?.querySelector('.q');
    if (q) q.hidden = !q.hidden;
    return;
  }
  const sm = ev.target.closest('.showmore');
  if (sm) {
    const box = sm.previousElementSibling;
    if (box && box.classList.contains('morebox')) box.hidden = false;
    sm.remove();
    return;
  }
  const sb = ev.target.closest('.seenbtn');
  if (sb) { markSeen(sb); return; }
  if (ev.target.closest('[data-sinceclose]')) { sinceHidden = true; document.getElementById('sincebox')?.remove(); return; }
  const fo = ev.target.closest('[data-foldopen]');
  if (fo) { pref.fold[fo.dataset.foldopen] = false; savePref(); }
  const ag = ev.target.closest('[data-atabgo]');
  if (ag) { pref.atab = ag.dataset.atabgo; savePref(); }
});

// "Gesehen" / "Zurückholen": Server merkt es sich fuer alle Geraete
async function markSeen(btn) {
  btn.disabled = true;
  const r = await fetch('/api/alerts/seen', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keys: JSON.parse(btn.dataset.seen), seen: !btn.dataset.back }) }).catch(() => null);
  if (!r || !r.ok) { btn.disabled = false; btn.textContent = 'Fehler – nochmal'; return; }
  await refresh();
}

// Mitlaufende Kopfzeile: Gesamtkapital, heute, offene Alarme -- erscheint beim Herunterscrollen
const minibar = document.getElementById('minibar');
function updateMinibar(failed) {
  if (!minibar || !state) return;
  failed = failed || offline;
  const t = totals(state.bots), sum = (t.pnl || 0) + (t.upnl || 0);
  const n = groupAlerts(liveAlerts().filter((a) => a.level !== 'info')).length;
  const age = state.updated ? Date.now() / 1000 - state.updated : 0;
  const lvl = failed || age > 900 ? 'down' : age > 300 ? 'warn' : '';
  minibar.innerHTML = `<button type="button" aria-label="Nach oben"><b class="mono">${nf(t.equity)} USDT</b>
    <span class="mono ${cls(sum)}">${signed(sum)} heute</span>
    ${lvl ? `<span class="${lvl}">${failed ? 'offline' : 'alt'}</span>` : ''}
    ${n ? `<span class="pill crit">${n} Alarm${n > 1 ? 'e' : ''}</span>` : ''}</button>`;
  onScroll();
}
function onScroll() { if (minibar) minibar.classList.toggle('on', Boolean(state) && window.scrollY > 220); }
window.addEventListener('scroll', onScroll, { passive: true });
minibar?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

// Auswertung: waagerecht wischen wechselt den Bereich (nicht auf Diagrammen, die selbst auf den Finger reagieren)
let swipe = null;
app.addEventListener('touchstart', (e) => {
  swipe = route().name === 'auswertung' && !e.target.closest('svg, .scrub, .recap, .seg, .tabseg, input, .cal, .rank')
    ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
app.addEventListener('touchend', (e) => {
  if (!swipe) return;
  const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy)) return;
  const i = GROUPS.findIndex(([k]) => k === curGroup()), j = i + (dx < 0 ? 1 : -1);
  if (j < 0 || j >= GROUPS.length) return;
  pref.atab = GROUPS[j][0]; savePref();
  window.scrollTo(0, 0); render();
}, { passive: true });

tabs.addEventListener('click', (e) => { const a = e.target.closest('a'); if (a && a.getAttribute('href') !== (location.hash || '#/')) viaTab = true; });
window.addEventListener('hashchange', () => { navCount++; linkNav = !viaTab; viaTab = false; window.scrollTo(0, 0); render(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { markLeave(); return; }
  // zurueck in der App: nach mehr als 10 min wieder "Seit deinem letzten Besuch" zeigen
  if (pref.lastVisit && Date.now() / 1000 - pref.lastVisit > 600) { sinceTs = pref.lastVisit; sinceHidden = false; }
  refresh();
});
window.addEventListener('pagehide', markLeave);
// Eingabe im Ziel-Formular, Finger auf der Kurve oder eben angetippte Auswahl nicht durch den Auto-Refresh wegwischen
let lastTouch = 0;
document.addEventListener('pointerdown', () => { lastTouch = Date.now(); });
setInterval(() => {
  if (document.hidden || scrubbing || Date.now() - lastTouch < 45000 || document.activeElement?.closest?.('#goalform')) return;
  if (route().name === 'trade' || notausDirty() || einstDirty()) return;
  refresh();
}, 30000);
refresh();
