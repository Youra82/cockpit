'use strict';
// Grafiken der Seite Auswertung (A-F). Wird vor app.js geladen und nutzt dessen Helfer (nf, signed, esc, coin ...)
// erst beim Aufruf. Jede Funktion fuellt einen Container: oben ein Info-Feld, darunter ein antippbares SVG.

const SVGNS = 'http://www.w3.org/2000/svg';
const BOT_COLORS = ['--b1', '--b2', '--b3', '--b4', '--b5', '--b6'];
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const dayStr = (ms) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });

function svgEl(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function svgText(parent, x, y, txt, anchor = 'start', strong = false) {
  const t = svgEl('text', { x, y, 'text-anchor': anchor, class: strong ? 'strong' : '' }, parent);
  t.textContent = txt;
  return t;
}
// 3-4 runde Skalenwerte (Schritt 1, 2, 2,5 oder 5 x 10^n)
function niceTicks(lo, hi, n = 3) {
  if (!(hi > lo)) return [lo];
  const mag = 10 ** Math.floor(Math.log10((hi - lo) / n));
  const st = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => (hi - lo) / s <= n + 0.5);
  const t = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) t.push(Math.round(v / st) * st);
  return t;
}
function botColor(name) {
  const i = (state?.bots || []).findIndex((b) => b.name === name);
  return cssVar(BOT_COLORS[(i < 0 ? 0 : i) % BOT_COLORS.length]);
}
// Finger/Maus waagerecht ueber das SVG -> Index 0..n-1
function scrubX(svg, n, x0, x1, onPick, onLeave) {
  const pick = (ev) => {
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    const x = (ev.clientX - r.left) / r.width * vb.width;
    onPick(Math.max(0, Math.min(n - 1, Math.round((x - x0) / (x1 - x0) * (n - 1)))));
  };
  let down = false;
  svg.addEventListener('pointerdown', (e) => { down = true; scrubbing = true; svg.setPointerCapture?.(e.pointerId); pick(e); });
  svg.addEventListener('pointermove', (e) => { if (down || e.pointerType === 'mouse') pick(e); });
  const end = () => { down = false; scrubbing = false; onLeave(); };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') onLeave(); });
}
function chartShell(box, h, label) {
  box.innerHTML = `<div class="info"></div><svg class="viz" viewBox="0 0 360 ${h}" role="img" aria-label="${esc(label)}"></svg>`;
  const info = box.querySelector('.info');
  return { info, svg: box.querySelector('svg'), say: (html) => { info.innerHTML = html; } };
}
const tooFew = (box, txt) => { box.innerHTML = `<div class="empty">${txt}</div>`; };

// ------------------------------------------------------------------ A: Rueckgang vom Hoechststand
function drawDrawdown(box, points) {
  if (!points || points.length < 3) return tooFew(box, 'Noch zu wenig Verlauf.');
  let peak = -Infinity;
  const pts = points.map((p) => { peak = Math.max(peak, p.v); return { t: p.t * 1000, v: p.v, peak, dd: peak > 0 ? (p.v / peak - 1) * 100 : 0 }; });
  const N = pts.length, minI = pts.reduce((m, p, i) => (p.dd < pts[m].dd ? i : m), 0);
  const lo = Math.min(-1, Math.floor(pts[minI].dd / 5) * 5);
  const { svg, say } = chartShell(box, 170, 'Rückgang vom Höchststand');
  const X0 = 38, X1 = 352, Y0 = 10, Y1 = 150, x = (i) => X0 + i / (N - 1) * (X1 - X0), y = (v) => Y0 + v / lo * (Y1 - Y0);
  niceTicks(lo, 0, 3).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X0 - 6, y(v) + 3, `${nf(v, 0)} %`, 'end'); });
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.dd).toFixed(1)}`).join(' ');
  svgEl('path', { d: `${d} L${X1} ${Y0} L${X0} ${Y0} Z`, fill: cssVar('--down'), 'fill-opacity': 0.18 }, svg);
  svgEl('path', { d, fill: 'none', stroke: cssVar('--down'), 'stroke-width': 1.6 }, svg);
  svgEl('circle', { cx: x(minI), cy: y(pts[minI].dd), r: 4, fill: cssVar('--down') }, svg);
  svgText(svg, X0, 166, dayStr(pts[0].t));
  svgText(svg, X1, 166, 'heute', 'end');
  const vl = svgEl('line', { y1: Y0, y2: Y1, class: 'cursor', visibility: 'hidden' }, svg);
  const dot = svgEl('circle', { r: 4.5, class: 'cursordot', visibility: 'hidden' }, svg);
  const rec = pts.findIndex((p, i) => i > minI && p.dd > -0.05);
  const recTxt = rec > 0 ? `erholt nach ${Math.max(1, Math.round((pts[rec].t - pts[minI].t) / 864e5))} Tagen` : 'noch nicht wieder erreicht';
  const rest = () => say(`<span>Jetzt <b class="${pts[N - 1].dd < -0.05 ? 'down' : 'up'}">${nf(pts[N - 1].dd, 1)} %</b> unter dem Höchststand</span>
    <span>Tiefster Punkt ${dayStr(pts[minI].t)}: <b class="down">${nf(pts[minI].dd, 1)} %</b> · ${recTxt}</span>`);
  rest();
  scrubX(svg, N, X0, X1, (i) => {
    const p = pts[i];
    vl.setAttribute('x1', x(i)); vl.setAttribute('x2', x(i)); vl.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.dd)); dot.setAttribute('visibility', 'visible');
    say(`<span>${timeStr(p.t)} · Stand <b>${nf(p.v)} USDT</b></span>
      <span>Höchststand bis dahin ${nf(p.peak)} → <b class="${p.dd < -0.05 ? 'down' : 'up'}">${nf(p.dd, 1)} %</b></span>`);
  }, () => { vl.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); rest(); });
}

// ------------------------------------------------------------------ B: Bot-Rennen (alle starten bei 100)
let raceSel = null;   // angetippter Bot: seine Linie dick, die anderen treten zurueck
function drawRace(box, race) {
  // Jede Kurve ab ihrem ersten Wert > 0 auf 100 setzen
  const series = (race?.bots || []).map((b) => {
    const k = b.v.findIndex((v) => v != null && v > 0);
    // tr: Ein-/Auszahlungen [Rasterindex, USDT] -- vom Server schon herausgerechnet, hier nur markiert
    return { name: b.name, tr: (b.tr || []).filter(([i]) => i >= k), v: k < 0 ? [] : b.v.map((v, i) => (i < k || v == null ? null : v / b.v[k] * 100)) };
  }).filter((s) => s.v.length);
  if (!series.length || race.t.length < 3) return tooFew(box, 'Noch zu wenig Verlauf.');
  const N = race.t.length;
  box.innerHTML = `<div class="legend"></div>`;
  const leg = box.firstChild, inner = document.createElement('div');
  box.appendChild(inner);
  series.forEach((s) => {
    const bt = document.createElement('button');
    bt.type = 'button';
    bt.innerHTML = `<i style="background:${botColor(s.name)}"></i>${esc(s.name)}`;
    bt.addEventListener('click', () => { raceSel = raceSel === s.name ? null : s.name; mark(); draw(null); });
    leg.appendChild(bt);
  });
  const mark = () => leg.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(!raceSel || raceSel === series[k].name)));
  if (raceSel && !series.some((s) => s.name === raceSel)) raceSel = null;
  mark();
  const X0 = 32, X1 = 352, Y0 = 8, Y1 = 160;
  let svg, say;
  function draw(pick) {
    if (!svg) ({ svg, say } = chartShell(inner, 180, 'Bot-Rennen'));
    svg.innerHTML = '';
    // ausgewaehlter Bot zuletzt zeichnen, damit er oben liegt
    const act = [...series].sort((a, b) => (a.name === raceSel) - (b.name === raceSel));
    const all = act.flatMap((s) => s.v.filter((v) => v != null));
    const lo = Math.min(...all, 99), hi = Math.max(...all, 101);
    const x = (i) => X0 + i / (N - 1) * (X1 - X0), y = (v) => Y0 + (1 - (v - lo) / (hi - lo)) * (Y1 - Y0);
    niceTicks(lo, hi, 3).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X0 - 5, y(v) + 3, nf(v, 0), 'end'); });
    if (lo < 100 && hi > 100) svgEl('line', { x1: X0, x2: X1, y1: y(100), y2: y(100), class: 'zero' }, svg);
    act.forEach((s) => {
      const d = s.v.map((v, i) => (v == null ? '' : `${i && s.v[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join(' ');
      const on = !raceSel || raceSel === s.name;
      svgEl('path', { d, fill: 'none', stroke: botColor(s.name), 'stroke-width': raceSel === s.name ? 3.2 : raceSel ? 1.3 : 1.7,
        'stroke-opacity': on ? 1 : 0.22, 'stroke-linejoin': 'round' }, svg);
      const lastV = s.v[N - 1];
      if (lastV != null) svgEl('circle', { cx: X1, cy: y(lastV), r: raceSel === s.name ? 4.5 : 3, fill: botColor(s.name), 'fill-opacity': on ? 1 : 0.25 }, svg);
      // Einzahlung = Dreieck nach oben, Auszahlung = nach unten (zaehlt nicht als Gewinn/Verlust)
      s.tr.forEach(([j, a]) => {
        if (s.v[j] == null) return;
        const cx = x(j), cy = y(s.v[j]), d = a > 0 ? -1 : 1;
        svgEl('path', { d: `M${(cx - 4).toFixed(1)} ${(cy - d * 3).toFixed(1)} L${(cx + 4).toFixed(1)} ${(cy - d * 3).toFixed(1)} L${cx.toFixed(1)} ${(cy + d * 4).toFixed(1)} Z`,
          fill: cssVar('--card'), stroke: botColor(s.name), 'stroke-width': 1.5, 'stroke-opacity': on ? 1 : 0.25, 'fill-opacity': on ? 1 : 0.25 }, svg);
      });
    });
    svgText(svg, X0, 176, dayStr(race.t[0] * 1000));
    svgText(svg, X1, 176, 'heute', 'end');
    const i = pick ?? N - 1;
    if (pick != null) {
      svgEl('line', { x1: x(i), x2: x(i), y1: Y0, y2: Y1, class: 'cursor' }, svg);
      act.forEach((s) => s.v[i] != null && svgEl('circle', { cx: x(i), cy: y(s.v[i]), r: 3.5, fill: botColor(s.name), stroke: cssVar('--card'), 'stroke-width': 1.5 }, svg));
    }
    const rank = act.filter((s) => s.v[i] != null).sort((a, b) => b.v[i] - a.v[i]);
    const sel = rank.find((s) => s.name === raceSel);
    say(sel ? `<span>${pick != null ? timeStr(race.t[i] * 1000) : 'Heute'} · <b style="color:${botColor(sel.name)}">${esc(sel.name)}</b> steht bei <b class="${cls(sel.v[i] - 100)}">${nf(sel.v[i], 1)}</b></span>
        <span>Platz ${rank.indexOf(sel) + 1} von ${rank.length} · ${signed(sel.v[i] - 100, 1)} % seit Start${(() => {
          const inn = sel.tr.filter(([j, a]) => j <= i && a > 0).reduce((t, [, a]) => t + a, 0), out = sel.tr.filter(([j, a]) => j <= i && a < 0).reduce((t, [, a]) => t + a, 0);
          return inn || out ? ` · herausgerechnet: ${[inn ? `Einzahlungen ${signed(inn, 0)}` : '', out ? `Auszahlungen ${signed(out, 0)}` : ''].filter(Boolean).join(', ')} USDT` : '';
        })()} · Namen nochmal antippen zeigt wieder alle</span>`
      : `<span>${pick != null ? timeStr(race.t[i] * 1000) : 'Heute'} · Rangfolge (Start = 100) · Bot antippen hebt ihn hervor</span>
      <span>${rank.map((s) => `<span style="color:${botColor(s.name)}">${esc(s.name)}</span> <b class="sm">${nf(s.v[i], 1)}</b>`).join(' · ')}</span>`);
  }
  draw(null);
  scrubX(svg, N, X0, X1, (i) => draw(i), () => draw(null));
}

// ------------------------------------------------------------------ C: Wasserfall Kursgewinn -> Gebuehren -> Funding -> Netto
let costSel = 'alle', costPeriod = 'monat';
function drawCosts(box, trades) {
  // Zeitraum nach Schliesszeit der Trades: laufender Monat, Vormonat oder 90 Tage
  const now = new Date(), yr = now.getFullYear(), mo = now.getMonth();
  const monthName = (d) => d.toLocaleDateString('de-DE', { month: 'long' });
  const periods = {
    monat: { l: 'Dieser Monat', from: new Date(yr, mo, 1).getTime(), to: Infinity, name: monthName(now) },
    vormonat: { l: 'Letzter Monat', from: new Date(yr, mo - 1, 1).getTime(), to: new Date(yr, mo, 1).getTime(), name: monthName(new Date(yr, mo - 1, 1)) },
    t90: { l: '90 Tage', from: 0, to: Infinity, name: 'Letzte 90 Tage' },
  };
  const per = periods[costPeriod];
  const inPer = trades.filter((t) => t.utime >= per.from && t.utime < per.to);
  const bots = [...new Set(inPer.map((t) => t.bot))].sort();
  if (costSel !== 'alle' && !bots.includes(costSel)) costSel = 'alle';
  box.innerHTML = `<div class="seg wrap" role="group" aria-label="Zeitraum"></div><div class="seg wrap" role="group" aria-label="Bot"></div><div class="costbody"></div>`;
  const [segP, seg, body] = box.children;
  const btn = (parent, label, on, fn) => {
    const bt = document.createElement('button');
    bt.type = 'button'; bt.textContent = label; bt.className = on ? 'on' : '';
    bt.addEventListener('click', fn);
    parent.appendChild(bt);
  };
  Object.entries(periods).forEach(([k, p]) => btn(segP, p.l, k === costPeriod, () => { costPeriod = k; drawCosts(box, trades); }));
  if (!inPer.length) { seg.remove(); body.innerHTML = '<div class="empty">In diesem Zeitraum noch keine geschlossenen Trades.</div>'; return; }
  ['alle', ...bots].forEach((k) => btn(seg, k === 'alle' ? 'Alle' : k, k === costSel, () => { costSel = k; drawCosts(box, trades); }));
  const rows = costSel === 'alle' ? inPer : inPer.filter((t) => t.bot === costSel);
  const g = rows.reduce((s, t) => s + (t.pnl || 0), 0), f = rows.reduce((s, t) => s + (t.fees || 0), 0);
  const u = rows.reduce((s, t) => s + (t.funding || 0), 0), n = g + f + u;
  const steps = [
    { l: 'Kursgewinn', a: 0, b: g },
    { l: 'Gebühren', a: g, b: g + f },
    { l: 'Funding', a: g + f, b: g + f + u },
    { l: 'Netto', a: 0, b: n, total: true },
  ];
  const ends = steps.flatMap((s) => [s.a, s.b]), lo0 = Math.min(0, ...ends), hi0 = Math.max(0, ...ends);
  const pad = (hi0 - lo0) * 0.14 || 1, L = lo0 - pad, H = hi0 + pad;
  const { svg, say } = chartShell(body, 190, 'Kursgewinn, Gebühren, Funding, Netto');
  const X0 = 38, X1 = 352, Y0 = 8, Y1 = 160, y = (v) => Y0 + (1 - (v - L) / (H - L)) * (Y1 - Y0), bw = (X1 - X0) / 4;
  niceTicks(L, H, 3).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X0 - 5, y(v) + 3, nf(v, 0), 'end'); });
  svgEl('line', { x1: X0, x2: X1, y1: y(0), y2: y(0), class: 'zero' }, svg);
  const bars = [];
  const share = g > 0 ? Math.round(-(f + u) / g * 100) : null;
  const rest = () => {
    bars.forEach((r) => r.setAttribute('opacity', 1));
    say(`<span>${per.name}${costSel === 'alle' ? ', alle Bots' : `, ${esc(costSel)}`} · ${rows.length} Trades · Netto <b class="${cls(n)}">${signed(n)} USDT</b></span>
      <span>${share == null ? 'Kein Kursgewinn – die Kosten kommen obendrauf'
        : share > 200 ? `Gebühren und Funding sind <b>${nf(share / 100, 0)}-mal</b> so hoch wie der Kursgewinn`
        : `Gebühren und Funding fressen <b>${share} %</b> vom Kursgewinn`}</span>`);
  };
  steps.forEach((s, i) => {
    const xa = X0 + i * bw + 10, w = bw - 20, top = y(Math.max(s.a, s.b)), h = Math.max(2, Math.abs(y(s.a) - y(s.b)));
    const col = cssVar(s.b - s.a >= 0 ? '--up' : '--down');
    const r = svgEl('rect', { x: xa, y: top, width: w, height: h, rx: 4, fill: col, 'fill-opacity': s.total ? 1 : 0.75, class: 'hit' }, svg);
    bars.push(r);
    r.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      bars.forEach((q, k) => q.setAttribute('opacity', k === i ? 1 : 0.35));
      say(`<span>${s.l}${costSel === 'alle' ? ' · alle Bots' : ` · ${esc(costSel)}`}</span><span><b class="${cls(s.b - s.a)}">${signed(s.b - s.a)} USDT</b> · ${per.name}</span>`);
    });
    if (i < 3) svgEl('line', { x1: xa + w, x2: xa + bw, y1: y(s.b), y2: y(s.b), class: 'link' }, svg);
    const lblY = s.b - s.a >= 0 ? top - 4 : top + h + 11;
    svgText(svg, xa + w / 2, lblY, signed(s.b - s.a, Math.abs(s.b - s.a) < 10 ? 2 : 0), 'middle', true);
    svgText(svg, xa + w / 2, 180, s.l, 'middle');
  });
  svg.addEventListener('pointerdown', rest);
  rest();
}

// ------------------------------------------------------------------ D: Punktwolke Haltedauer x Ergebnis
function drawScatter(box, trades) {
  const pts = trades.filter((t) => t.utime && t.ctime && t.utime > t.ctime)
    .map((t) => ({ ...t, h: Math.max(0.05, (t.utime - t.ctime) / 36e5) }));
  if (pts.length < 3) return tooFew(box, 'Noch zu wenig Trades.');
  const { svg, say } = chartShell(box, 205, 'Haltedauer gegen Ergebnis');
  const X0 = 38, X1 = 352, Y0 = 8, Y1 = 170;
  const hs = pts.map((p) => p.h), hlo = Math.min(...hs) * 0.8, hhi = Math.max(...hs) * 1.25;
  let vlo = Math.min(0, ...pts.map((p) => p.net)), vhi = Math.max(0, ...pts.map((p) => p.net));
  const pad = (vhi - vlo) * 0.06 || 1; vlo -= pad; vhi += pad;
  const x = (h) => X0 + (Math.log(h) - Math.log(hlo)) / (Math.log(hhi) - Math.log(hlo)) * (X1 - X0);
  const y = (v) => Y0 + (1 - (v - vlo) / (vhi - vlo)) * (Y1 - Y0);
  niceTicks(vlo, vhi, 4).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X0 - 5, y(v) + 3, nf(v, 0), 'end'); });
  svgEl('line', { x1: X0, x2: X1, y1: y(0), y2: y(0), class: 'zero' }, svg);
  [[0.25, '15 min'], [1, '1 h'], [6, '6 h'], [24, '1 T'], [96, '4 T'], [336, '2 W']].filter(([h]) => h > hlo && h < hhi).forEach(([h, l]) => {
    svgEl('line', { x1: x(h), x2: x(h), y1: Y0, y2: Y1, class: 'grid dash' }, svg);
    svgText(svg, x(h), 186, l, 'middle');
  });
  svgText(svg, X1, 200, 'Haltedauer →', 'end');
  let sel = null;
  const wins = pts.filter((p) => p.net > 0).length, tot = pts.reduce((s, p) => s + p.net, 0);
  const top5 = [...pts].sort((a, b) => b.net - a.net).slice(0, 5).reduce((s, p) => s + p.net, 0);
  const rest = () => say(`<span>${pts.length} Trades in 90 Tagen · <b>${Math.round(wins / pts.length * 100)} %</b> im Plus · Summe <b class="${cls(tot)}">${signed(tot)}</b></span>
    <span>Die 5 besten Trades bringen zusammen <b class="${cls(top5)}">${signed(top5)} USDT</b></span>`);
  // Verlierer zuerst zeichnen, damit Gewinner obenauf liegen; grosse Treffer zuletzt
  [...pts].sort((a, b) => Math.abs(a.net) - Math.abs(b.net)).forEach((p) => {
    const c = svgEl('circle', { cx: x(p.h), cy: y(p.net), r: 3.4, fill: botColor(p.bot), 'fill-opacity': 0.8, class: 'hit' }, svg);
    c.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (sel) sel.setAttribute('r', 3.4);
      sel = c; c.setAttribute('r', 6.5);
      const dur = p.h < 1 ? `${Math.round(p.h * 60)} min` : p.h < 24 ? `${nf(p.h, 1)} h` : `${nf(p.h / 24, 1)} Tagen`;
      say(`<span><span style="color:${botColor(p.bot)}">${esc(p.bot)}</span> · ${esc(coin(p.sym))} ${esc(p.side || '')} · zu ${timeStr(p.utime)}</span>
        <span><b class="${cls(p.net)}">${signed(p.net)} USDT</b> nach ${dur} · davon Gebühren ${signed(p.fees)}</span>`);
    });
  });
  svg.addEventListener('pointerdown', () => { if (sel) sel.setAttribute('r', 3.4); sel = null; rest(); });
  rest();
}

// ------------------------------------------------------------------ E: Heatmap Wochentag x Uhrzeit (Ortszeit des Handys)
function drawHeatmap(box, trades) {
  if (trades.length < 3) return tooFew(box, 'Noch zu wenig Trades.');
  const days = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const sum = days.map(() => Array(24).fill(0)), cnt = days.map(() => Array(24).fill(0));
  trades.forEach((t) => { const d = new Date(t.utime), wd = (d.getDay() + 6) % 7, h = d.getHours(); sum[wd][h] += t.net; cnt[wd][h]++; });
  const max = Math.max(0.01, ...sum.flat().map(Math.abs));
  const { svg, say } = chartShell(box, 172, 'Ergebnis nach Wochentag und Uhrzeit');
  const X0 = 26, X1 = 354, Y0 = 4, ch = 19, cw = (X1 - X0) / 24;
  let sel = null;
  sum.forEach((row, d) => {
    svgText(svg, X0 - 6, Y0 + d * ch + ch / 2 + 3, days[d], 'end');
    row.forEach((v, h) => {
      const empty = !cnt[d][h];
      const r = svgEl('rect', { x: X0 + h * cw + 0.8, y: Y0 + d * ch + 0.8, width: cw - 1.6, height: ch - 1.6, rx: 2.5,
        fill: empty ? cssVar('--soft') : cssVar(v >= 0 ? '--up' : '--down'), 'fill-opacity': empty ? 1 : 0.18 + 0.82 * Math.abs(v) / max, class: 'hit' }, svg);
      r.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (sel) sel.setAttribute('stroke', 'none');
        sel = r; r.setAttribute('stroke', cssVar('--text')); r.setAttribute('stroke-width', 1.5);
        const hh = (k) => String(k).padStart(2, '0');
        say(`<span>${days[d]} ${hh(h)}–${hh(h + 1)} Uhr · ${cnt[d][h]} Trade${cnt[d][h] === 1 ? '' : 's'}</span>
          <span>Summe <b class="${cls(v)}">${signed(v)} USDT</b></span>`);
      });
    });
  });
  [0, 6, 12, 18, 23].forEach((h) => svgText(svg, X0 + h * cw + cw / 2, Y0 + 7 * ch + 13, String(h), 'middle'));
  svgText(svg, X1, Y0 + 7 * ch + 27, 'Uhrzeit →', 'end');
  const byH = Array.from({ length: 24 }, (_, h) => sum.reduce((s, r) => s + r[h], 0));
  const byD = sum.map((r) => r.reduce((s, v) => s + v, 0));
  const bh = byH.indexOf(Math.max(...byH)), wh = byH.indexOf(Math.min(...byH));
  const bd = byD.indexOf(Math.max(...byD)), wd = byD.indexOf(Math.min(...byD));
  const rest = () => say(`<span>Beste Stunde <b>${bh}–${bh + 1} Uhr</b> (${signed(byH[bh], 0)}) · schlechteste <b>${wh}–${wh + 1} Uhr</b> (${signed(byH[wh], 0)})</span>
    <span>Bester Tag <b>${days[bd]}</b> (${signed(byD[bd], 0)}) · schwächster <b>${days[wd]}</b> (${signed(byD[wd], 0)})</span>`);
  svg.addEventListener('pointerdown', () => { if (sel) sel.setAttribute('stroke', 'none'); sel = null; rest(); });
  rest();
}

// ------------------------------------------------------------------ F: Offene Positionen je Coin + Long/Short
// Je Coin ein Balken: Short nach links, Long nach rechts (statt Ring mit vielen duennen Stuecken). Zeile antippen zeigt die Bots.
let expoSel = null;
function drawExposure(box, bots) {
  const counted = new Set(), byCoin = {};
  for (const b of bots) {
    if (!b.has_key || b.shared_with.some((n) => counted.has(n))) continue;
    counted.add(b.name);
    for (const p of b.positions) {
      const c = coin(p.symbol), n = Math.abs(p.notional || 0);
      const r = (byCoin[c] ||= { c, L: 0, S: 0, bots: [] });
      if (p.side === 'short') r.S += n; else r.L += n;
      r.bots.push([b.name, p.side, n, p.upnl]);
    }
  }
  const rows = Object.values(byCoin).filter((r) => r.L + r.S > 0).sort((a, b) => (b.L + b.S) - (a.L + a.S));
  if (!rows.length) return tooFew(box, 'Gerade keine offene Position.');
  const tot = rows.reduce((s, r) => s + r.L + r.S, 0), L = rows.reduce((s, r) => s + r.L, 0), S = tot - L;
  const mx = Math.max(...rows.map((r) => Math.max(r.L, r.S)), 0.01);
  if (expoSel && !rows.some((r) => r.c === expoSel)) expoSel = null;
  const sel = rows.find((r) => r.c === expoSel);
  const pc = (v) => Math.round(v / tot * 100);
  box.innerHTML = `<div class="info">${sel
    ? `<span><b>${esc(sel.c)}</b> · ${nf(sel.L + sel.S, 0)} USDT · ${pc(sel.L + sel.S)} % von allem${sel.L && sel.S ? ' · <span class="warn">Long und Short gleichzeitig</span>' : ''}</span>
       <span>${sel.bots.map(([b, s, n, u]) => `<span style="color:${botColor(b)}">${esc(b)}</span> ${esc(s)} ${nf(n, 0)} (<span class="${cls(u)}">${signed(u)}</span>)`).join(' · ')}</span>`
    : `<span>${rows.length} Coins · ${nf(tot, 0)} USDT Positionsgröße · größter Brocken <b>${esc(rows[0].c)}</b> mit ${pc(rows[0].L + rows[0].S)} %</span>
       <span>Long <b class="up">${pc(L)} %</b> · Short <b class="down">${pc(S)} %</b> · Zeile antippen zeigt die Bots</span>`}</div>
    <div class="lsbar" aria-hidden="true">${L ? `<i style="flex:${L};background:var(--up)"></i>` : ''}${S ? `<i style="flex:${S};background:var(--down)"></i>` : ''}</div>
    <div class="erow ehead" aria-hidden="true"><span></span><span>◀ Short</span><span>Long ▶</span><span>USDT</span></div>
    ${rows.map((r) => `<button type="button" class="erow${r.c === expoSel ? ' on' : ''}" data-c="${esc(r.c)}" aria-pressed="${r.c === expoSel}">
      <b>${esc(r.c)}</b><span class="eh s"><i style="width:${(r.S / mx * 100).toFixed(1)}%"></i></span><span class="eh l"><i style="width:${(r.L / mx * 100).toFixed(1)}%"></i></span>
      <span class="mono">${nf(r.L + r.S, 0)}</span></button>`).join('')}`;
  box.querySelectorAll('.erow[data-c]').forEach((el) => el.addEventListener('click', () => {
    expoSel = expoSel === el.dataset.c ? null : el.dataset.c;
    drawExposure(box, bots);
  }));
}

// ------------------------------------------------------------------ K: Gewinn/Verlust je Coin
let coinSel = null;
function drawCoins(box, trades, fixedBot) {
  const bots = fixedBot ? [fixedBot] : [...new Set(trades.map((t) => t.bot))].sort();
  if (!bots.length || !trades.length) return tooFew(box, 'Noch keine geschlossenen Trades.');
  if (!fixedBot && !bots.includes(coinSel)) coinSel = bots[0];
  const bot = fixedBot || coinSel;
  box.innerHTML = fixedBot ? '<div class="rank"></div>' : '<div class="seg wrap" role="group" aria-label="Bot"></div><div class="rank"></div>';
  if (!fixedBot) {
    const seg = box.firstChild;
    bots.forEach((b) => {
      const bt = document.createElement('button');
      bt.type = 'button'; bt.textContent = b; bt.className = b === bot ? 'on' : '';
      bt.addEventListener('click', () => { coinSel = b; drawCoins(box, trades); });
      seg.appendChild(bt);
    });
  }
  const by = {};
  trades.filter((t) => t.bot === bot).forEach((t) => {
    const c = coin(t.sym).split('/')[0];
    by[c] = by[c] || { v: 0, n: 0, w: 0 };
    by[c].v += t.net; by[c].n++; if (t.net > 0) by[c].w++;
  });
  const rows = Object.entries(by).sort((a, b) => b[1].v - a[1].v);
  const rank = box.querySelector('.rank');
  if (!rows.length) { rank.innerHTML = '<div class="empty">Keine Trades in 90 Tagen.</div>'; return; }
  const m = Math.max(...rows.map(([, r]) => Math.abs(r.v)), 0.01);
  const shown = rows.length > 12 ? [...rows.slice(0, 6), null, ...rows.slice(-6)] : rows;
  rank.innerHTML = shown.map((r) => {
    if (!r) return `<div class="lbl" style="text-align:center">… ${rows.length - 12} Coins dazwischen …</div>`;
    const [c, x] = r, w = Math.abs(x.v) / m * 50;
    return `<div class="crow"><b>${esc(c)}</b><div class="cbar"><i style="${x.v >= 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`};background:var(${x.v >= 0 ? '--up' : '--down'})"></i></div>
      <span class="mono ${cls(x.v)}">${signed(x.v)}</span><small>${x.n} Tr. · ${Math.round(x.w / x.n * 100)} %</small></div>`;
  }).join('');
  const tot = rows.reduce((s, [, r]) => s + r.v, 0), worst = rows[rows.length - 1];
  rank.insertAdjacentHTML('beforeend', `<div class="lbl">Summe <b class="mono ${cls(tot)}">${signed(tot)} USDT</b>${rows.length > 1 && worst[1].v < 0
    ? ` · ohne ${esc(worst[0])} wären es <b class="mono ${cls(tot - worst[1].v)}">${signed(tot - worst[1].v)}</b>` : ''} · rechts: Anzahl Trades und Anteil im Plus</div>`);
}

// ------------------------------------------------------------------ M: Monatsrueckblick (zum Wischen)
let recapIdx = 0;
function drawRecap(box, trades, dd) {
  const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const months = {};
  trades.forEach((t) => { const k = monthKey(new Date(t.utime)); (months[k] = months[k] || []).push(t); });
  const keys = Object.keys(months).sort().reverse();
  if (!keys.length) return tooFew(box, 'Noch keine geschlossenen Trades.');
  recapIdx = Math.min(recapIdx, keys.length - 1);
  // Rueckgang je Monat aus der Gewinnkurve (Hoechststand laufend ueber alles davor)
  const ddByMonth = {}, eqStart = {};
  let peak = -Infinity;
  (dd || []).forEach((p) => {
    const k = monthKey(new Date(p.t * 1000));
    peak = Math.max(peak, p.v);
    if (!(k in eqStart)) eqStart[k] = p.v;
    ddByMonth[k] = Math.min(ddByMonth[k] ?? 0, peak > 0 ? (p.v / peak - 1) * 100 : 0);
  });
  box.innerHTML = '<div class="recap"></div><div class="pager"></div>';
  const card = box.firstChild, pg = box.lastChild;
  keys.forEach((k, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-label', k);
    b.addEventListener('click', () => { recapIdx = i; show(); });
    pg.appendChild(b);
  });
  function show() {
    const k = keys[recapIdx], rows = months[k];
    const [yy, mm] = k.split('-').map(Number);
    const name = new Date(yy, mm - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    const running = monthKey(new Date()) === k;
    const net = rows.reduce((s, t) => s + t.net, 0), gross = rows.reduce((s, t) => s + (t.pnl || 0), 0);
    const fees = rows.reduce((s, t) => s + (t.fees || 0), 0), wins = rows.filter((t) => t.net > 0).length;
    const by = {};
    rows.forEach((t) => { by[t.bot] = (by[t.bot] || 0) + t.net; });
    const ranked = Object.entries(by).sort((a, b) => b[1] - a[1]);
    const best = ranked[0], worst = ranked[ranked.length - 1];
    const top = rows.reduce((a, t) => (t.net > a.net ? t : a), rows[0]);
    const base = eqStart[k], pct = base ? net / base * 100 : null;
    let hl;
    if (net > 0 && best[1] > net) hl = `${esc(best[0])} verdient mehr als alle zusammen (${signed(best[1])}), die übrigen Bots kosten ${signed(net - best[1])}.`;
    else if (net > 0) hl = `${esc(best[0])} trägt ${Math.round(best[1] / net * 100)} % des Gewinns.`;
    else hl = `${esc(worst[0])} verliert am meisten (${signed(worst[1])}).`;
    hl += gross > 0 ? ` Gebühren fressen ${Math.round(-fees / gross * 100)} % vom Kursgewinn.`
      : ` Schon vor Gebühren im Minus (${signed(gross)}), die Gebühren kommen mit ${signed(fees)} dazu.`;
    card.innerHTML = `<div class="lbl" style="letter-spacing:.06em;text-transform:uppercase">Rückblick ${name}${running ? ' · läuft noch' : ''}</div>
      <div><span class="rbig ${cls(net)}">${signed(net)} USDT</span>${pct != null ? ` <span class="mono ${cls(net)}">${signed(pct, 1)} %</span>` : ''}</div>
      <div class="kv">
        <div>Bester Bot<b>${esc(best[0])} <span class="${cls(best[1])}">${signed(best[1], 0)}</span></b></div>
        <div>Schwächster Bot<b>${esc(worst[0])} <span class="${cls(worst[1])}">${signed(worst[1], 0)}</span></b></div>
        <div>Trades · im Plus<b>${rows.length} · ${Math.round(wins / rows.length * 100)} %</b></div>
        <div>Gebühren<b class="down">${signed(fees, 0)}</b></div>
        <div>Größter Trade<b class="sm">${esc(top.bot)} ${esc(coin(top.sym).split('/')[0])} <span class="${cls(top.net)}">${signed(top.net)}</span></b></div>
        <div>Tiefster Rückgang<b class="down">${ddByMonth[k] != null ? nf(ddByMonth[k], 1) + ' %' : '—'}</b></div>
      </div>
      <div class="hl">${hl}</div>`;
    [...pg.children].forEach((b, i) => b.classList.toggle('on', i === recapIdx));
  }
  let sx = null;
  card.addEventListener('pointerdown', (e) => { sx = e.clientX; });
  card.addEventListener('pointerup', (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) > 40) { recapIdx = Math.max(0, Math.min(keys.length - 1, recapIdx + (dx < 0 ? 1 : -1))); show(); }
  });
  show();
}

// ------------------------------------------------------------------ J: Zeitleiste
let feedSel = 'alle';
function drawTimeline(box, events) {
  const kinds = { alle: 'Alle', trade: 'Trades', open: 'Eröffnet', stop: 'Stops', geld: 'Ein-/Auszahlung', alarm: 'Alarme' };
  box.innerHTML = '<div class="seg wrap" role="group" aria-label="Filter"></div><div class="feed"></div>';
  const seg = box.firstChild, feed = box.lastChild;
  Object.entries(kinds).forEach(([k, l]) => {
    const bt = document.createElement('button');
    bt.type = 'button'; bt.textContent = l; bt.className = k === feedSel ? 'on' : '';
    bt.addEventListener('click', () => { feedSel = k; drawTimeline(box, events); });
    seg.appendChild(bt);
  });
  const list = events.filter((e) => feedSel === 'alle' || e.kind === feedSel);
  if (!list.length) { feed.innerHTML = '<div class="empty">Keine Einträge in den letzten 7 Tagen.</div>'; return; }
  const today = new Date().toDateString(), yest = new Date(Date.now() - 864e5).toDateString();
  const dur = (m) => (m < 60 ? `${Math.round(m)} min` : m < 2880 ? `${nf(m / 60, 1)} h` : `${nf(m / 1440, 1)} Tagen`);
  let day = '', html = '';
  list.forEach((e) => {
    const d = new Date(e.ts * 1000), ds = d.toDateString();
    const dl = ds === today ? 'Heute' : ds === yest ? 'Gestern' : d.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' });
    if (dl !== day) { html += `<div class="fday">${dl}</div>`; day = dl; }
    const col = e.kind === 'alarm' || e.kind === 'notaus' ? 'var(--down)' : e.kind === 'geld' ? 'var(--accent)' : e.bot ? botColor(e.bot) : 'var(--muted)';
    const sub = e.kind === 'trade' ? `<span class="${cls(e.net)}">${signed(e.net)} USDT</span> · nach ${dur(e.mins)}`
      : e.kind === 'geld' ? `<span class="${cls(e.net)}">${signed(e.net)} USDT</span>` : esc(e.text || '');
    html += `<div class="fev"><span class="ftm">${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span>
      <span class="fpt" style="background:${col}"></span>
      <div class="ftx"><b>${esc(e.title)}</b>${e.bot ? ` <span class="muted">· ${esc(e.bot)}</span>` : ''}<small>${sub}</small></div></div>`;
  });
  feed.innerHTML = html;
}

// ------------------------------------------------------------------ I: Trade im Kerzenchart
function drawTradeChart(box, t, data, note) {
  const ALL = (data && data.c) || [];
  if (ALL.length < 3) return tooFew(box, 'Keine Kerzen für diesen Zeitraum.');
  const S = data.setup;   // fibot: Kanal, A/B, Zone, Stop, Ziel (fibots Rechnung fuer die Fuell-Kerze)
  const H = S ? 270 : 230;
  const { svg, say } = chartShell(box, H, 'Kerzenchart des Trades');
  box.insertAdjacentHTML('beforeend', `<div class="seg" style="justify-content:space-between">
    <button data-z="out" aria-label="Rauszoomen">−</button><button data-z="in" aria-label="Reinzoomen">+</button>
    <button data-z="left" aria-label="Nach links">◀</button><button data-z="right" aria-label="Nach rechts">▶</button>
    <button data-z="trade">Trade</button><button data-z="all">Alles</button></div>
    <div class="lbl" style="text-align:center">Zwei Finger: zoomen und schieben · ein Finger: Kerze ablesen</div>`);
  // Papier-Trades ohne gespeicherten Kurs: Schlusskurs der Kerze zum Ein-/Ausstiegszeitpunkt
  const NA = ALL.length;
  const idxAll = (ms) => { let i = 0; while (i < NA - 1 && ALL[i + 1][0] <= ms) i++; return i; };
  t = { ...t, open_price: t.open_price ?? ALL[idxAll(t.ctime)][4], close_price: t.close_price ?? ALL[idxAll(t.utime)][4] };
  const tfms = Math.min(...ALL.slice(1, 12).map((k, i) => k[0] - ALL[i][0]).filter((d) => d > 0));
  const tfLab = (ms) => { const m = Math.round(ms / 60000); return m % 1440 === 0 ? `${m / 1440}d` : m >= 60 ? `${nf(m / 60, m % 60 ? 1 : 0)}h` : `${m}m`; };
  const chv = (ms, off) => S.ch.p0 + (S.ch.p1 - S.ch.p0) * (ms - S.ch.t0) / (S.ch.t1 - S.ch.t0) + off;
  const longT = t.side !== 'short';
  const X0 = 6, X1 = 296, Y0 = 8, Y1 = H - 34, MAXC = 150, MINC = 12;
  // Ansicht = Kerzen-Indizes [a, b] in ALL; Start = vom Server vorgeschlagener Ausschnitt (fibot: A bis Ausstieg), sonst alles
  const home = data.view ? [idxAll(data.view[0]), idxAll(data.view[1])] : [0, NA - 1];
  let a = home[0], b = home[1];
  const setView = (na, nb) => {
    let span = Math.max(MINC - 1, Math.min(NA - 1, nb - na));
    na = Math.max(0, Math.min(NA - 1 - span, na));
    a = Math.round(na); b = Math.round(na + span);
    queue();
  };
  const cid = 'tc' + Math.random().toString(36).slice(2, 8);
  let C = [], K = 1, T0 = 0, T1 = 1, vl = null;
  const xs = (ms) => X0 + (ms - T0) / (T1 - T0) * (X1 - X0);
  const draw = () => {
    svg.innerHTML = '';
    // Zu viele Kerzen fuer die Breite -> zu groesseren zusammenfassen (an festen Grenzen, damit nichts springt)
    K = Math.max(1, Math.ceil((b - a + 1) / MAXC));
    C = [];
    for (let g = Math.floor(a / K) * K; g <= b; g += K) {
      const grp = ALL.slice(Math.max(g, a), Math.min(g + K, b + 1));
      if (grp.length) C.push([ALL[g][0], grp[0][1], Math.max(...grp.map((k) => k[2])), Math.min(...grp.map((k) => k[3])), grp[grp.length - 1][4]]);
    }
    T0 = C[0][0]; T1 = C[C.length - 1][0] + K * tfms;
    const inV = (ms) => ms >= T0 && ms <= T1, overlap = (m0, m1) => m1 >= T0 && m0 <= T1;
    const cl = (ms) => Math.max(T0, Math.min(T1, ms));
    const tradeIn = overlap(t.ctime, t.utime);
    const vals = C.flatMap((k) => [k[2], k[3]]);
    if (tradeIn) vals.push(t.open_price, t.close_price);
    if (S) {
      if (tradeIn) vals.push(S.sl, S.tp, S.limit);
      [S.a, S.b].forEach((pt) => { if (inV(pt.ts)) vals.push(pt.price); });
      if (overlap(S.ch.t0, S.ch.t1)) [cl(S.ch.t0), cl(S.ch.t1)].forEach((ms) => vals.push(chv(ms, 0), chv(ms, S.ch.off)));
    }
    const lo0 = Math.min(...vals), hi0 = Math.max(...vals);
    const pad = (hi0 - lo0) * 0.08 || hi0 * 0.01, lo = lo0 - pad, hi = hi0 + pad;
    const y = (v) => Y0 + (1 - (v - lo) / (hi - lo)) * (Y1 - Y0);
    const cw = K * tfms / (T1 - T0) * (X1 - X0), cx = (k) => xs(k[0]) + cw / 2;
    const clip = svgEl('clipPath', { id: cid }, svgEl('defs', {}, svg));
    svgEl('rect', { x: X0, y: Y0, width: X1 - X0, height: Y1 - Y0 }, clip);
    const G = svgEl('g', { 'clip-path': `url(#${cid})` });
    if (tradeIn) svgEl('rect', { x: xs(cl(Math.floor(t.ctime / tfms) * tfms)), y: Y0, width: Math.max(cw, xs(cl(Math.floor(t.utime / tfms) * tfms + tfms)) - xs(cl(Math.floor(t.ctime / tfms) * tfms))), height: Y1 - Y0, fill: cssVar('--accent'), 'fill-opacity': 0.08 }, svg);
    const step = niceTicks(lo, hi, 4);
    const dec = step.length > 1 ? Math.max(0, Math.min(6, -Math.floor(Math.log10(step[1] - step[0])))) : 4;
    // fibot: Stop/Ziel stehen an der Preisachse -> Skalenwerte daneben weglassen
    const tags = S && tradeIn ? [S.limit, S.sl, S.tp].filter((v) => v != null).map(y) : [];
    step.forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); if (!tags.some((ty) => Math.abs(ty - y(v)) < 10)) svgText(svg, X1 + 4, y(v) + 3, nf(v, dec)); });
    if (tradeIn) [t.open_price, t.close_price].forEach((v) => svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'link' }, svg));
    svg.appendChild(G);
    if (S) {
      const chCol = cssVar('--b4'), zCol = cssVar('--warn');
      if (overlap(S.ch.t0, S.ch.t1)) {
        // Kanal: Band + Ankerlinie (durch A) + Gegenlinie
        const c0 = cl(S.ch.t0), c1 = cl(S.ch.t1);
        svgEl('path', { d: `M${xs(c0)} ${y(chv(c0, 0))} L${xs(c1)} ${y(chv(c1, 0))} L${xs(c1)} ${y(chv(c1, S.ch.off))} L${xs(c0)} ${y(chv(c0, S.ch.off))} Z`, fill: chCol, 'fill-opacity': 0.07 }, G);
        svgEl('line', { x1: xs(c0), y1: y(chv(c0, 0)), x2: xs(c1), y2: y(chv(c1, 0)), stroke: chCol, 'stroke-width': 1.6 }, G);
        svgEl('line', { x1: xs(c0), y1: y(chv(c0, S.ch.off)), x2: xs(c1), y2: y(chv(c1, S.ch.off)), stroke: chCol, 'stroke-width': 1, 'stroke-dasharray': '4 3' }, G);
      }
      // Fib-Zone vom Impuls-Ende B bis zur Fuell-Kerze
      const zx0 = xs(S.b.ts), zx1 = xs(S.fill_ts + tfms);
      svgEl('rect', { x: zx0, y: y(Math.max(S.fib.p_lo, S.fib.p_hi)), width: Math.max(1, zx1 - zx0), height: Math.abs(y(S.fib.p_lo) - y(S.fib.p_hi)),
        fill: zCol, 'fill-opacity': 0.16, stroke: zCol, 'stroke-opacity': 0.5, 'stroke-width': 0.6 }, G);
      // Impuls A -> B
      svgEl('line', { x1: xs(S.a.ts + tfms / 2), y1: y(S.a.price), x2: xs(S.b.ts + tfms / 2), y2: y(S.b.price), stroke: zCol, 'stroke-width': 1, 'stroke-dasharray': '2 2' }, G);
      // Stop und Ziel ab der Fuell-Kerze
      if (tradeIn) {
        const fx = Math.max(X0, xs(S.fill_ts));
        // Einstieg (blau) = Limit, liegt ab B in der Zone -> Linie ab B; Stop/Ziel ab der Fuell-Kerze
        const lx0 = Math.max(X0, xs(S.b.ts));
        const tagY = [];
        [[S.limit, '--accent', 'Einstieg', lx0, '6 3', 1.4], [S.sl, '--down', 'Stop', fx, '5 3', 1], [S.tp, '--up', 'Ziel', fx, '5 3', 1]].forEach(([v, c, lab, x0, dash, w]) => {
          if (v == null) return;
          svgEl('line', { x1: x0, x2: X1, y1: y(v), y2: y(v), stroke: cssVar(c), 'stroke-width': w, 'stroke-dasharray': dash }, G);
          let ty = y(v) + 3;
          while (tagY.some((o) => Math.abs(o - ty) < 11)) ty += y(v) < y(S.limit) ? -11 : 11;   // Beschriftungen nicht uebereinander
          tagY.push(ty);
          const tx = svgText(svg, X1 + 4, ty, lab, 'start', true); tx.setAttribute('style', `fill:${cssVar(c)}`);
        });
      }
    }
    C.forEach((k) => {
      const col = cssVar(k[4] >= k[1] ? '--up' : '--down');
      svgEl('line', { x1: cx(k), x2: cx(k), y1: y(k[2]), y2: y(k[3]), stroke: col }, G);
      svgEl('rect', { x: cx(k) - cw * 0.32, y: y(Math.max(k[1], k[4])), width: Math.max(0.6, cw * 0.64), height: Math.max(1, Math.abs(y(k[1]) - y(k[4]))), fill: col }, G);
    });
    if (S) {
      // Punkte A und B: Hoch -> Beschriftung darueber, Tief -> darunter
      const zCol = cssVar('--warn'), longS = S.side === 'long';
      [[S.a, 'A', !longS], [S.b, 'B', longS]].forEach(([pt, lab, above]) => {
        if (!inV(pt.ts)) return;
        const px = xs(pt.ts + tfms / 2);
        svgEl('circle', { cx: px, cy: y(pt.price), r: 3.2, fill: zCol, stroke: cssVar('--card'), 'stroke-width': 1 }, svg);
        const tx = svgText(svg, px, y(pt.price) + (above ? -7 : 14), lab, 'middle', true); tx.setAttribute('style', `fill:${zCol}`);
      });
    }
    const placed = [];
    const mark = (ms, v, label, below) => {
      if (!inV(ms)) return;
      const mx = xs(Math.floor(ms / tfms) * tfms + tfms / 2), yy = y(v), lx = Math.min(X1 - 24, Math.max(X0 + 24, mx));
      svgEl('path', { d: below ? `M${mx} ${yy + 4} l-5 9 h10 z` : `M${mx} ${yy - 4} l-5 -9 h10 z`, fill: cssVar('--text') }, svg);
      let ly = below ? yy + 24 : yy - 16;
      // Ein- und Ausstieg dicht beieinander (kurzer Trade): zweite Beschriftung weiter weg schieben
      while (placed.some(([px, py]) => Math.abs(px - lx) < 50 && Math.abs(py - ly) < 12)) ly += below ? 12 : -12;
      placed.push([lx, ly]);
      svgText(svg, lx, ly, label, 'middle', true);
    };
    mark(t.ctime, t.open_price, 'Einstieg', longT);
    mark(t.utime, t.close_price, 'Ausstieg', !longT);
    svgText(svg, X0, Y1 + 18, timeStr(T0));
    svgText(svg, X1, Y1 + 18, `${tfLab(K * tfms)}-Kerzen`, 'end');
    vl = svgEl('line', { y1: Y0, y2: Y1, class: 'cursor', visibility: 'hidden' }, svg);
  };
  let raf = 0;
  const queue = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  const mins = (t.utime - t.ctime) / 60000, move = (t.close_price / t.open_price - 1) * 100 * (longT ? 1 : -1);
  const durTxt = mins < 60 ? `${Math.round(mins)} min` : mins < 2880 ? `${nf(mins / 60, 1)} h` : `${nf(mins / 1440, 1)} Tage`;
  const rest = () => say(`<span>${esc(t.bot || '')} · ${esc(coin(t.symbol))} ${esc(t.side || '')} · ${price(t.open_price)} → ${price(t.close_price)} (<span class="${cls(move)}">${signed(move, 2)} %</span>)</span>
    <span>Ergebnis <b class="${cls(t.net)}">${signed(t.net)} USDT</b> · Gebühren ${signed(t.fees)} · Funding ${signed(t.funding)} · ${durTxt}</span>`);
  rest();
  draw();

  // ---- Bedienung: ein Finger/Maus ohne Taste = Kerze ablesen; zwei Finger = zoomen + schieben; Maus ziehen = schieben; Rad = zoomen
  const svgX = (ev) => { const r = svg.getBoundingClientRect(); return (ev.clientX - r.left) / r.width * 360; };
  const frac = (px) => Math.max(0, Math.min(1, (px - X0) / (X1 - X0)));
  const pick = (px) => {
    const i = Math.max(0, Math.min(C.length - 1, Math.floor(frac(px) * C.length)));
    const k = C[i], mx = xs(k[0]) + K * tfms / (T1 - T0) * (X1 - X0) / 2;
    vl.setAttribute('x1', mx); vl.setAttribute('x2', mx); vl.setAttribute('visibility', 'visible');
    say(`<span>${timeStr(k[0])} · ${tfLab(K * tfms)}-Kerze</span><span class="mono">E ${price(k[1])} · H ${price(k[2])} · T ${price(k[3])} · S <b class="${cls(k[4] - k[1])}">${price(k[4])}</b></span>`);
  };
  const unpick = () => { if (vl) vl.setAttribute('visibility', 'hidden'); rest(); };
  const zoomAt = (f, px) => {   // f < 1 = rein; die Kerze unter px bleibt an ihrer Stelle
    const span = b - a, at = a + frac(px) * span, ns = Math.max(MINC - 1, Math.min(NA - 1, span * f));
    setView(at - frac(px) * ns, at - frac(px) * ns + ns);
  };
  const P = new Map();
  let g0 = null, drag = null;
  const twoState = () => { const [p, q] = [...P.values()]; return { d: Math.max(10, Math.abs(p.x - q.x)), m: (p.x + q.x) / 2 }; };
  svg.addEventListener('pointerdown', (e) => {
    P.set(e.pointerId, { x: svgX(e) });
    try { svg.setPointerCapture(e.pointerId); } catch (_) { /* Zeiger schon weg */ }
    if (P.size === 2) { unpick(); const s0 = twoState(); g0 = { ...s0, a, b, at: a + frac(s0.m) * (b - a) }; scrubbing = true; }
    else if (P.size === 1 && e.pointerType === 'mouse') { drag = { x: svgX(e), a, b }; svg.style.cursor = 'grabbing'; }
    else if (P.size === 1) { scrubbing = true; pick(svgX(e)); }
  });
  svg.addEventListener('pointermove', (e) => {
    if (P.has(e.pointerId)) P.get(e.pointerId).x = svgX(e);
    if (P.size >= 2 && g0) {
      const s1 = twoState(), ns = Math.max(MINC - 1, Math.min(NA - 1, (g0.b - g0.a) * g0.d / s1.d));
      const na = g0.at - frac(s1.m) * ns;
      setView(na, na + ns);
    } else if (drag) {
      const dx = (svgX(e) - drag.x) / (X1 - X0) * (drag.b - drag.a);
      setView(drag.a - dx, drag.b - dx);
    } else if (P.size === 1 || e.pointerType === 'mouse') pick(svgX(e));
  });
  const up = (e) => {
    P.delete(e.pointerId);
    if (P.size < 2) g0 = null;
    if (!P.size) { drag = null; scrubbing = false; svg.style.cursor = ''; unpick(); }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag) unpick(); });
  // iPhone: zwei Finger auf dem Chart sollen nicht die ganze Seite zoomen/scrollen
  svg.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  svg.addEventListener('gesturestart', (e) => e.preventDefault());
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
      const d = (e.shiftKey ? e.deltaY : e.deltaX) / 300 * (b - a);
      setView(a + d, b + d);
    } else zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, svgX(e));
  }, { passive: false });
  box.querySelectorAll('[data-z]').forEach((btn) => btn.addEventListener('click', () => {
    const z = btn.dataset.z, span = b - a;
    if (z === 'in') zoomAt(1 / 1.6, (X0 + X1) / 2);
    else if (z === 'out') zoomAt(1.6, (X0 + X1) / 2);
    else if (z === 'left') setView(a - span * 0.4, b - span * 0.4);
    else if (z === 'right') setView(a + span * 0.4, b + span * 0.4);
    else if (z === 'trade') setView(home[0], home[1]);
    else setView(0, NA - 1);
  }));
  if (S) box.insertAdjacentHTML('beforeend', setupText(t, S, data));
  else if (note) box.insertAdjacentHTML('beforeend', `<div class="lbl">Randbedingungen nicht verfügbar: ${esc(note)}</div>`);
}
// Warum der fibot-Trade kam: Kanal, Impuls A->B, Zone, Limit, Stop, Ziel in Worten
function setupText(t, S, data) {
  const longS = S.side === 'long', pct = (v) => nf(v * 100, 1).replace(/,0$/, '');
  const sw = (c) => `<i style="display:inline-block;width:10px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px;background:${cssVar(c)}"></i>`;
  const ziel = S.tp_mode === 'b' ? `B (${price(S.tp)})` : `gegenüberliegende Kanallinie (${price(S.tp)})`;
  return `<div class="setup" style="display:flex;flex-direction:column;gap:5px;font-size:13px;line-height:1.35">
    <div class="lbl">Warum der Trade kam · fibots Rechnung für die Einstiegskerze (${esc(data.strategy_tf || data.tf)}-Strategie)</div>
    <div>${sw('--b4')}<b>Kanal</b>: ${longS ? 'Linie durch die Tiefs' : 'Linie durch die Hochs'} ab ${timeStr(S.ch.t0)}, gestrichelt die parallele Gegenlinie.</div>
    <div>${sw('--warn')}<b>A</b> = letzte Berührung der Kanallinie (${price(S.a.price)}, ${timeStr(S.a.ts)}), <b>B</b> = ${longS ? 'höchstes Hoch' : 'tiefstes Tief'} danach (${price(S.b.price)}, ${timeStr(S.b.ts)}).</div>
    <div>${sw('--warn')}<b>Zone</b> (gelb) = ${pct(S.fib.lo)}–${pct(S.fib.hi)} % Rücklauf von B Richtung A.</div>
    <div>${sw('--accent')}<b>Einstieg</b> = Limit, wo die Kanallinie die Zone schneidet: ${price(S.limit)}${S.diff_pct > 0.05 ? ` (gefüllt ${price(t.open_price)})` : ''}.</div>
    <div>${sw('--down')}<b>Stop</b> ${price(S.sl)} = ${pct(S.fib.sl)} %-Marke plus Puffer · ${sw('--up')}<b>Ziel</b> = ${ziel} · Chance/Risiko ${nf(S.rr, 1)}</div>
  </div>`;
}

// ------------------------------------------------------------------ L: Live gegen Backtest (Ergebnis der Bot-eigenen Checks)
// Lampe, Kurztext und Einzelheiten eines Berichts -- fuer das Zeugnis und den Kopf der Bot-Seite
function reportInfo(r) {
  const label = { green: ['g', 'Live = Backtest'], yellow: ['y', 'Live ≈ Backtest'], red: ['r', 'Live ≠ Backtest'] };
  const stale = r.ts && (Date.now() / 1000 - r.ts) / 3600 > 36;
  const [lamp, short] = !r.status ? ['n', 'kein Live-Bericht'] : stale ? ['n', 'Live-Bericht veraltet'] : label[r.status] || ['n', '?'];
  const det = !r.status ? 'Der Bot hat noch keine Ergebnisdatei geschrieben. Sie entsteht beim nächsten täglichen Check (ab 08:00 UTC).'
    : `Gleiche Einstiege <b>${r.same}/${r.sim_n}</b> · fehlt live <b>${r.missing}</b> · nur live <b>${r.extra}</b> · Ausstieg abweichend <b>${r.exit_dev}</b><br>
       Live <b class="${cls(r.live_pnl)}">${signed(r.live_pnl)}</b> · Simulator <b class="${cls(r.sim_pnl)}">${signed(r.sim_pnl)}</b> USDT · letzte ${r.days} Tage<br>
       ${(r.flags || []).length ? `Hinweise: ${r.flags.map(esc).join(' · ')}<br>` : ''}
       Stand ${timeStr(r.ts * 1000)}${stale ? ' (älter als 36 h)' : ''}${r.html ? ` · <a href="/api/report?bot=${encodeURIComponent(r.bot)}" target="_blank" rel="noopener">Bericht öffnen</a>` : ''}`;
  return { lamp, short, det };
}

// ------------------------------------------------------------------ Offene Positionen als kompakte Liste (Übersicht: alle Bots, Bot-Seite: ein Bot)
let posSort = 'gefahr';
const posOpen = new Set();
let posAll = false;   // "alle zeigen" bei begrenzter Liste (Bot-Seite)
function drawPositions(box, rows, withBot, limit) {
  if (!rows.length) { box.innerHTML = '<div class="empty">Keine offene Position</div>'; return; }
  // Ohne Stop-Loss (evobot-Papier): Verlustgrenze ist die Liquidation
  const stopOf = (p) => p.sl || (p.nosl ? p.liq : null);
  const toSl = (p) => (!p.sl && p.nosl ? p.liq_pct ?? null   // Weg bis zur Liquidation, bezogen auf den Kurs
    : stopOf(p) && p.mark ? Math.abs(p.mark / stopOf(p) - 1) * 100 : null);
  const sorts = {
    gefahr: ['Gefahr zuerst', (a, b) => (toSl(a) ?? -1) - (toSl(b) ?? -1)],
    verlust: ['Verlust zuerst', (a, b) => (a.upnl || 0) - (b.upnl || 0)],
    gewinn: ['Gewinn zuerst', (a, b) => (b.upnl || 0) - (a.upnl || 0)],
  };
  if (withBot) sorts.bot = ['Nach Bot', (a, b) => a.bot.localeCompare(b.bot) || (toSl(a) ?? -1) - (toSl(b) ?? -1)];
  if (!sorts[posSort]) posSort = 'gefahr';
  const tot = rows.reduce((s, p) => s + (p.upnl || 0), 0), plus = rows.filter((p) => p.upnl > 0).length;
  const danger = rows.filter((p) => toSl(p) == null || toSl(p) < 2).length, longs = rows.filter((p) => p.side !== 'short').length;
  box.innerHTML = `<div class="psum"><div>Offen zusammen<b class="${cls(tot)}">${signed(tot)}</b></div>
      <div>Im Plus<b>${plus} / ${rows.length}</b></div><div>Nah am SL<b class="${danger ? 'down' : ''}">${danger}</b></div></div>
    <div class="pls"><div class="bar"><i style="flex:${longs};background:var(--up)"></i><i style="flex:${rows.length - longs};background:var(--down)"></i></div>
      <div><span>${longs} Long</span><span>${rows.length - longs} Short</span></div></div>
    <div class="seg wrap" role="group" aria-label="Sortierung"></div><div class="plist"></div>
    <div class="lbl">Balken: links der Stop, rechts das Ziel (Take-Profit oder Trailing-Start; evobot hat keinen TP, siehe unten), Strich = Einstieg, Punkt = Kurs. Gefärbt ist, wie weit der Kurs schon gelaufen ist. Rechts der Abstand zum Stop-Loss: rot unter 2 %, gelb unter 5 %. Antippen zeigt die genaue Preisleiter.</div>
    ${rows.some((p) => p.aus) ? `<div class="lbl"><b class="rk">Gestrichelte lila Marke</b> (evobot) = <b>kein Take-Profit</b>: Sie löst beim Berühren nicht aus. Geprüft wird nur einmal am Tag um ${ausUhr(rows.find((p) => p.aus).aus)} Uhr mit dem Tagesschluss – liegt er jenseits der Marke, steigt der Bot beim Tageswechsel aus. Ausschläge im Tagesverlauf zählen nicht. Die Marke wandert täglich mit dem gleitenden Schnitt. <b class="down">Roter Strich</b> = mitlaufender Trailing-Stop des BTC-Shorts (8 % über dem Tief seit Einstieg, greift auf der 1h-Kerze). Ohne festen Stop-Loss zeigt der Balken nur den Bereich um Einstieg, Kurs und Marken.</div>` : ''}
    ${rows.some((p) => p.renko) ? '<div class="lbl"><b class="rk">Lila Marke</b> = nächster Renko-Gegenstein: schließt eine Kerze jenseits davon, steigt der Bot beim nächsten Lauf aus. Sie rückt nach, sobald ein neuer Stein in Gewinnrichtung entsteht.</div>' : ''}
    ${rows.some((p) => p.nosl) ? '<div class="lbl">Ohne Stop-Loss (Regel): rot ist dann die Liquidation, rechts „Liq“ = Abstand dorthin. Ausstieg nach Zeit, Trend oder Ziel – antippen zeigt, wann.</div>' : ''}`;
  const seg = box.querySelector('.seg');
  Object.entries(sorts).forEach(([k, [l]]) => {
    const bt = document.createElement('button');
    bt.type = 'button'; bt.textContent = l; bt.className = k === posSort ? 'on' : '';
    bt.addEventListener('click', () => { posSort = k; drawPositions(box, rows, withBot, limit); });
    seg.appendChild(bt);
  });
  // Fortschritt statt Preisleiter: links Stop (bzw. Liquidation), rechts Ziel (TP oder Trailing-Start), Strich = Einstieg, Punkt = Kurs
  const prog = (p) => {
    let stop = stopOf(p);
    const goal = p.tp || p.trail || null, rk = p.renko || p.aus;
    if (!stop || !p.mark || !p.entry || stop === p.entry) return { html: '', say: '' };
    let end = goal || p.entry + (p.entry - stop);   // ohne Ziel: gleich weit wie der Stop, rechts offen
    if (p.aus && (!p.sl || p.nosl) && !goal) {   // evobot ohne festen SL: Balken nur um Einstieg, Kurs, Ausstieg (und Trailing-Stop)
      const v = [p.entry, p.mark, p.aus.px, ...(p.sl ? [p.sl] : [])], dir = p.side === 'short' ? -1 : 1;
      const lossX = dir > 0 ? Math.min(...v) : Math.max(...v), gainX = dir > 0 ? Math.max(...v) : Math.min(...v);
      const pad = Math.max(Math.abs(gainX - lossX), p.entry * 0.01) * 0.15;
      stop = lossX - dir * pad; end = gainX + dir * pad;
    }
    // Ohne festes Ziel: rechts bis hinter den Kurs, damit Kurs und Renko-Marke nicht am Rand kleben
    if (!goal && rk && (p.mark - end) * (end - stop) > -1e-12) end = p.mark + (p.mark - stop) * 0.15;
    const f = (v) => Math.max(0, Math.min(1, (v - stop) / (end - stop)));
    const e = f(p.entry), c = f(p.mark), good = c >= e;
    const fill = good ? `left:${(e * 100).toFixed(1)}%;width:${((c - e) * 100).toFixed(1)}%` : `left:${(c * 100).toFixed(1)}%;width:${((e - c) * 100).toFixed(1)}%`;
    const share = Math.round((good ? (c - e) / (1 - e || 1) : (e - c) / (e || 1)) * 100);
    const say = p.renko ? renkoSay(p) : p.aus ? ausSay(p)
      : good ? (goal ? `${share} % des Wegs zum ${p.tp ? 'Ziel' : 'Trailing-Start'}` : 'im Plus · kein festes Ziel')
      : `${share} % des Wegs zum ${p.sl ? 'Stop' : 'Liquidationspreis'}`;
    const rx = rk && !rk.done ? f(rk.px) : null, sx = p.aus && p.sl ? f(p.sl) : null;
    return {
      good: rk ? (rk.stop ? rk.stop_pnl ?? 0 : rk.done || rk.jenseits ? p.upnl ?? 0 : rk.pnl ?? 0) >= 0 : good, say,
      html: `<div class="ptrack" aria-hidden="true"><i class="pfill ${good ? 'up' : 'down'}" style="${fill}"></i><i class="pent" style="left:${(e * 100).toFixed(1)}%"></i>
        ${rx != null ? `<i class="pren${p.aus ? ' paus' : ''}${rk.ab_ms ? ' pend' : ''}" style="left:${(rx * 100).toFixed(1)}%"></i>` : ''}${sx != null ? `<i class="pstp" style="left:${(sx * 100).toFixed(1)}%"></i>` : ''}<i class="pcur" style="left:${(c * 100).toFixed(1)}%"></i>${goal || rk ? '' : '<i class="popen"></i>'}</div>`,
    };
  };  const list = box.querySelector('.plist');
  const sorted = [...rows].sort(sorts[posSort][1]);
  const cut = limit && !posAll && sorted.length > limit ? limit : sorted.length;
  if (cut < sorted.length) {
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'showmore'; more.textContent = `alle ${sorted.length} zeigen`;
    more.addEventListener('click', (e) => { e.stopPropagation(); posAll = true; drawPositions(box, rows, withBot, limit); });
    list.after(more);
  }
  sorted.slice(0, cut).forEach((p) => {
    const id = `${p.bot}|${p.symbol}|${p.side}${p.art ? '|' + p.art + '|' + p.opened : ''}`, d = toSl(p), open = posOpen.has(id);
    const dc = d == null || d < 2 ? 'r' : d < 5 ? 'y' : 'g';
    const { slFirst, liqCol } = liqInfo(p), pr = prog(p);
    const row = document.createElement('div');
    row.className = 'prow'; row.tabIndex = 0; row.setAttribute('role', 'button'); row.setAttribute('aria-expanded', String(open));
    row.innerHTML = `<div class="pwho">${withBot ? `<span class="pdot" style="background:${botColor(p.bot)}"></span>` : ''}<b>${esc(coin(p.symbol).split('/')[0])}</b>
        <span class="side ${p.side === 'short' ? 'short' : 'long'}">${esc((p.side || '').toUpperCase())}</span>
        <span class="pbot">${p.leverage ? nf(p.leverage, 0) + '×' : ''}${p.art ? ` · ${esc(p.art)}` : ''}${withBot ? ` · ${esc(p.bot)}` : ''}</span></div>
      <div class="ppnl mono ${cls(p.upnl)}">${signed(p.upnl)}</div>
      <div class="pmini">${pr.html}<span class="pdist ${dc}">${d == null ? 'kein SL' : `${p.sl ? 'SL' : 'Liq'} ${nf(d, 1)} %`}</span></div>${pr.say ? `<div class="psay ${pr.good ? 'up' : 'down'}">${pr.say}</div>` : ''}
      ${open ? `<div class="pdet"><div class="grid4"><span>Einstieg<b>${price(p.entry)}</b></span><span>Aktuell<b>${price(p.mark)}</b></span>
          ${p.nosl && !p.sl ? `<span>Stop-Loss<b class="muted">keiner · Liq ${price(p.liq)}</b></span>` : `<span>${p.nosl ? 'Trailing-Stop' : 'SL'}<b class="${p.sl ? 'down' : 'warn'}">${p.sl ? price(p.sl) : 'FEHLT'}</b></span>`}${!p.tp && p.renko ? `<span>Renko-Ausstieg<b class="rk">${p.renko.done ? 'jetzt' : price(p.renko.px)}</b></span>`
            : !p.tp && p.aus ? `<span>Ausstieg (${esc(p.aus.regel)})<b class="rk">${price(p.aus.px)}</b></span>`
            : `<span>${!p.tp && p.trail ? 'Trailing ab' : 'TP'}<b class="${p.tp || p.trail ? 'up' : 'muted'}">${p.tp ? price(p.tp) : p.trail ? price(p.trail) : '—'}</b></span>`}</div>
        ${p.ziel ? `<div class="lbl">Ausstieg: <b>${esc(zielText(p.ziel))}</b></div>` : ''}${p.renko ? renkoDetail(p) : ''}${p.aus ? ausDetail(p) : ''}
        ${ladder(p, slFirst, liqCol)}
        <div class="lbl">Größe ${nf(p.notional || 0)} USDT · Margin ${nf(p.margin || 0)} USDT${p.opened ? ` · offen seit ${timeStr(p.opened)}` : ''}</div>
        ${withBot ? `<a class="pgo" href="#/bot/${encodeURIComponent(p.bot)}">zur ${esc(p.bot)}-Seite ›</a>` : ''}</div>` : ''}`;
    const toggle = (ev) => {
      if (ev.target.closest('a, .pdet')) return;  // in den aufgeklappten Details nicht wieder zuklappen
      open ? posOpen.delete(id) : posOpen.add(id);
      drawPositions(box, rows, withBot, limit);
    };
    row.addEventListener('click', toggle);
    row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(ev); } });
    list.appendChild(row);
  });
}

// Tagesschluss-Ausstieg (evobot BTC-Trend / Unlock-Short): Satz unter dem Balken und Absatz in den Details
// Pruefzeit des Tagesschlusses (Ortszeit) und Restzeit bis dahin
function ausUhr(a) { return new Date(a.close_at * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }
function ausBis(a) {
  const m = Math.max(0, Math.round((a.close_at * 1000 - Date.now()) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
function ausSay(p) {
  const a = p.aus, ueber = p.side === 'short' ? 'über' : 'unter', dt = (ms) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const res = a.pnl != null ? ` ${signed(a.pnl)}` : '', um = `Prüfung ${ausUhr(a)} (in ${ausBis(a)})`;
  if (a.stop) return `Trailing-Stop ${price(a.stop)} (${nf(Math.abs(a.stop / p.mark - 1) * 100, 1)} %) → ${signed(a.stop_pnl)} · sonst Tagesschluss ${ueber} ${price(a.px)}, ${um}`;
  if (a.frist) return `Frist endet heute · Ausstieg um ${ausUhr(a)} (in ${ausBis(a)}, jetzt ${signed(p.upnl)})`;
  if (a.ab_ms) return `Ziel-Regel ab ${dt(a.ab_ms)} · heute wäre es Schluss ${ueber} ${price(a.px)} →${res}`;
  if (a.jenseits) return `Kurs schon ${ueber} ${price(a.px)} · ${um}: schließt der Tag so → Ausstieg (jetzt ${signed(p.upnl)})`;
  return `Tagesschluss ${ueber} ${price(a.px)} (${nf(Math.abs(a.px / p.mark - 1) * 100, 1)} %) · ${um} → Ausstieg${res}`;
}
function ausDetail(p) {
  const a = p.aus, short = p.side === 'short', hm = ausUhr(a);
  const was = a.regel === 'SMA10' ? 'Tages-SMA10 (Schnitt der 9 Vortage)'
    : `${short ? 'niedrigeren' : 'höheren'} von SMA50 (${price(a.sma50)}) und SMA200 (${price(a.sma200)}) – jetzt ${esc(a.welche)}`;
  return `<div class="lbl rkbox"><b class="rk">Ausstieg nach Tagesschluss (kein Take-Profit):</b> schließt der Tag (um ${hm}, in ${ausBis(a)}) ${short ? 'über' : 'unter'} <b class="mono">${price(a.px)}</b>,
      steigt ${esc(p.bot || 'der Bot')} beim Tageswechsel aus – Ergebnis dann etwa <b class="mono ${cls(a.pnl)}">${a.pnl != null ? signed(a.pnl) : '–'} USDT</b>.
      Schwelle = ${was}, Tageskerzen von ${esc(a.quelle)}.
      ${a.ab_ms ? `<br><b>Gilt erst ab dem Schluss am ${new Date(a.ab_ms).toLocaleDateString('de-DE')}</b> (Tag nach dem Unlock) – bis dahin zählt nur die Frist.` : ''}
      ${a.frist ? '<br><b>Heute ist Tag +14:</b> beim Tageswechsel schließt die Position auf jeden Fall.' : ''}
      ${a.stop ? `<br><b class="down">Vorher greift meist der Trailing-Stop:</b> steigt eine 1h-Kerze bis <b class="mono">${price(a.stop)}</b> (8 % über dem Tief seit Einstieg), schließt ${esc(p.bot || 'der Bot')} den Short beim nächsten Lauf – Ergebnis etwa <b class="mono ${cls(a.stop_pnl)}">${signed(a.stop_pnl)} USDT</b>. Der Stop wandert mit jedem neuen Tief nach unten.` : ''}
    <br><span class="muted">Zählt nur der Tagesschluss; die Schwelle wandert täglich mit dem Schnitt. Ausstieg per Market-Order.</span></div>`;
}

// Renko-Ausstieg (zerobot): Satz unter dem Balken und Absatz in den Details
function renkoSay(p) {
  const r = p.renko;
  if (r.done) return 'Gegenstein ist da · Ausstieg beim nächsten Lauf';
  const dist = Math.abs(r.px / p.mark - 1) * 100;
  return `Gegenstein ${p.side === 'short' ? 'über' : 'unter'} ${price(r.px)} (${nf(dist, 1)} %) → Ausstieg ${r.pnl != null ? signed(r.pnl) : ''}`;
}
function renkoDetail(p) {
  const r = p.renko, short = p.side === 'short', at = new Date(r.close_at * 1000);
  const hm = at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return `<div class="lbl rkbox">${r.done ? `<b class="rk">Gegenstein ist schon entstanden</b> – ${esc(p.bot || 'der Bot')} schließt beim nächsten Lauf.`
    : `<b class="rk">R = Renko-Ausstieg:</b> schließt die ${esc(r.tf)}-Kerze (um ${hm}) ${short ? 'über' : 'unter'} <b class="mono">${price(r.px)}</b>,
      entsteht ein Gegenstein und ${esc(p.bot || 'der Bot')} steigt beim nächsten Lauf aus – Ergebnis dann etwa <b class="mono ${cls(r.pnl)}">${r.pnl != null ? signed(r.pnl) : '–'} USDT</b>.
      Je nach Unruhe der Kerze liegt die Schwelle zwischen ${price(r.lo)} und ${price(r.hi)}.`}
    ${r.next && !r.done ? `<br>Nächster Stein in Gewinnrichtung ab ${price(r.next)} – dann rückt die Schwelle nach.` : ''}
    <br><span class="muted">Zählt nur der Kerzenschluss; Ausstieg per Market-Order, kann also etwas weiter weg liegen.</span></div>`;
}

// ------------------------------------------------------------------ Rechnung fuer den BTC-Kanal
// Jede Position bewegt sich um (Schluss, Tief, Hoch) %. Zuerst zaehlt der Stop (ohne SL: Liquidation, Margin weg),
// dann das Ziel (TP), sonst ist sie zum neuen Kurs noch offen. by = Ergebnis je Bot.
const posDir = (p) => (p.side === 'short' ? -1 : 1);
const posAtStop = (p) => (p.sl ? (p.sl - p.entry) * p.size * posDir(p) : -(p.margin || 0));
function playPositions(rows, mv) {
  let res = 0; const hits = [], tps = [], by = {};
  rows.forEach((p) => {
    const d = posDir(p), [c, lo, hi] = mv(p);
    const worst = p.mark * (1 + (d > 0 ? lo : hi) / 100), best = p.mark * (1 + (d > 0 ? hi : lo) / 100), np = p.mark * (1 + c / 100);
    const hitSl = p.sl && (d > 0 ? worst <= p.sl : worst >= p.sl), hitLiq = !p.sl && p.liq && (d > 0 ? worst <= p.liq : worst >= p.liq);
    const hitTp = !hitSl && !hitLiq && p.tp && (d > 0 ? best >= p.tp : best <= p.tp);
    let v;
    if (hitSl || hitLiq) { v = posAtStop(p); hits.push(p); } else if (hitTp) { v = (p.tp - p.entry) * p.size * d; tps.push(p); } else v = (np - p.entry) * p.size * d;
    res += v; by[p.bot] = (by[p.bot] || 0) + v;
  });
  return { res, hits, tps, by };
}
// Beta eines Coins zu BTC: getrennt fuer BTC faellt / steigt (2 Jahre), sonst 30 Tage, sonst 1
const betaFor = (scen, market) => (sym, m) => { const b = scen?.beta?.[sym]; return (m < 0 ? b?.down : b?.up) ?? market?.beta?.[sym] ?? 1; };
// Echte Tage seit 2020, an denen BTC um etwa m % lief (± 15 %, mindestens ± 1 Punkt, wenigstens die 8 naechsten):
// die tatsaechliche Tagesbewegung jedes offenen Coins (Schluss, Tief, Hoch) auf die Positionen gespielt
function similarDays(rows, scen, beta, m) {
  const B = scen?.btc || [];
  if (!B.length) return null;
  const w = Math.max(1, Math.abs(m) * 0.15);
  let idx = B.map((_, i) => i).filter((i) => Math.abs(B[i] - m) <= w);
  if (idx.length < 8) idx = B.map((_, i) => i).sort((a, b) => Math.abs(B[a] - m) - Math.abs(B[b] - m)).slice(0, 8);
  const fb = new Set();
  const days = idx.map((i) => ({ i, r: playPositions(rows, (p) => {
    const c = scen.coins?.[p.symbol];
    if (c && c.c[i] != null) return [c.c[i], c.l[i], c.h[i]];
    fb.add(coin(p.symbol)); const r = B[i] * beta(p.symbol, B[i]); return [r, r, r];
  }) }));
  return { days, fallback: [...fb], btcLo: Math.min(...idx.map((i) => B[i])), btcHi: Math.max(...idx.map((i) => B[i])) };
}

// ------------------------------------------------------------------ BTC-Kanal: bei welchem BTC-Kurs welcher Bot wie viel im Plus/Minus steht
// Ein Modell (Beta) zeichnet alles: Streifen, Nulllinie, Stops, Ziele, Betrag an der BTC-Marke. Die echten aehnlichen
// Tage liefern nur die Streuung um diesen Betrag (Band im Chart, Spanne im Ergebnis) -- keine zweite Zahl.
let kanalSel = 'alle', kanalProbe = null;
function drawKanal(box, rows, market, scen, kd, equity) {
  if (!rows.length) return tooFew(box, 'Keine offene Position.');
  const C = (kd?.c || []).slice(-60);
  if (C.length < 10 || !kd?.now) return tooFew(box, 'BTC-Kerzen gerade nicht verfügbar.');
  const NOW = kd.now, beta = betaFor(scen, market), PMIN = NOW * 0.8, PMAX = NOW * 1.2;
  const at = (pr) => playPositions(rows, (p) => { const m = (pr / NOW - 1) * 100, r = m * beta(p.symbol, m); return [r, r, r]; });
  // BTC-Kurs, bei dem der Coin einer Position den Zielkurs erreicht (Beta je nach Richtung)
  const btcAt = (p, target) => {
    if (!target || !p.mark) return null;
    const cm = (target / p.mark - 1) * 100;
    for (const s of [1, -1]) { const b = beta(p.symbol, s); if (Math.abs(b) < 0.05) continue; const m = cm / b; if (m * s > 0) return NOW * (1 + m / 100); }
    return null;
  };
  const nearest = (xs, ref = NOW) => xs.reduce((a, x) => (!a || Math.abs(x.b - ref) < Math.abs(a.b - ref) ? x : a), null);
  const scan = [];
  for (let i = 0; i <= 400; i++) { const pr = NOW * (0.78 + 0.44 * i / 400); scan.push([pr, at(pr)]); }
  // Kurs naechst ref, an dem f(Ergebnis) den Wert t kreuzt
  const cross = (f, t = 0, ref = NOW) => {
    let best = null;
    for (let i = 1; i < scan.length; i++) {
      const a = f(scan[i - 1][1]) - t, b = f(scan[i][1]) - t;
      if (a === b || a * b > 0) continue;
      const pr = scan[i - 1][0] + (scan[i][0] - scan[i - 1][0]) * (-a) / (b - a);
      if (best == null || Math.abs(pr - ref) < Math.abs(best - ref)) best = pr;
    }
    return best;
  };
  const bots = [...new Set(rows.map((p) => p.bot))];
  if (kanalSel !== 'alle' && !bots.includes(kanalSel)) kanalSel = 'alle';
  const info = bots.map((name) => {
    const ps = rows.filter((p) => p.bot === name), dirs = new Set(ps.map(posDir));
    const stops = ps.map((p) => ({ p, b: btcAt(p, p.sl || p.liq), liq: !p.sl })).filter((x) => x.b);
    const side = dirs.size > 1 ? 'gemischt' : dirs.has(1) ? 'Long' : 'Short';
    return {
      name, n: ps.length, side, maxLoss: ps.reduce((s, p) => s + posAtStop(p), 0),
      be: cross((r) => r.by[name] || 0), stop: nearest(stops), tp: nearest(ps.map((p) => ({ p, b: btcAt(p, p.tp) })).filter((x) => x.b)),
      // alle Stops: der am weitesten entfernte Stop in Verlustrichtung (nur bei reiner Long- oder Short-Seite eindeutig)
      allStops: side === 'gemischt' || stops.length < 2 ? null : stops.reduce((a, x) => ((side === 'Long' ? x.b < a.b : x.b > a.b) ? x : a)),
      opened: Math.min(...ps.map((p) => p.opened || Date.now())),
    };
  });
  const sel = kanalSel, show = sel === 'alle' ? info : info.filter((i) => i.name === sel);
  const val = (r) => (sel === 'alle' ? r.res : r.by[sel] || 0);
  const mine = (list) => list.filter((p) => sel === 'alle' || p.bot === sel).map((p) => `${coin(p.symbol)}${sel === 'alle' ? ` (${p.bot})` : ''}`);
  const maxLoss = show.reduce((s, i) => s + i.maxLoss, 0), vNow = val(at(NOW));
  const up = cssVar('--up'), down = cssVar('--down'), f = (v) => v.toFixed(1);
  const W = 340, H = 300, PW = 266, cw = PW / C.length, t0 = C[0][0];
  const tx = (t) => Math.max(0, Math.min(PW, (t - t0) / 3600000 * cw));
  if (kanalProbe == null || kanalProbe < PMIN || kanalProbe > PMAX) kanalProbe = Math.round(NOW * 1.01);
  const stepIn = Math.max(1, Math.round(NOW / 2000));

  box.innerHTML = `<div class="seg wrap" role="group" aria-label="Bot wählen">${['alle', ...bots].map((b) => `<button type="button" data-ks="${esc(b)}" class="${b === sel ? 'on' : ''}"${b !== 'alle' ? ` style="color:${botColor(b)}"` : ''}>${b === 'alle' ? 'Alle Bots' : esc(b)}</button>`).join('')}</div>
    <div class="nbox" style="gap:2px"><span class="lbl">Wenn alle ${sel === 'alle' ? rows.length : show[0].n} Stop-Losses gleichzeitig greifen${sel === 'alle' ? '' : ` (${esc(sel)})`}</span>
      <div><span class="mono ${cls(maxLoss)}" style="font-size:18px;font-weight:700">${signed(maxLoss)} USDT</span>
      <span class="mono ${cls(maxLoss)}">${equity && sel === 'alle' ? signed(maxLoss / equity * 100, 1) + ' % vom Konto' : ''}</span>
      <span class="lbl">· gegenüber jetzt ${signed(maxLoss - vNow)}</span></div></div>
    <div class="row2 lbl"><span>BTC-Kurs · 1h-Kerzen, ${C.length} h</span><span>${sel === 'alle' ? 'alle zusammen' : esc(sel)}: USDT</span></div>
    <div id="kchart"></div>
    <div class="row2 lbl" style="width:${(PW / W * 100).toFixed(1)}%"><span>vor ${C.length} h</span><span>vor ${Math.round(C.length / 2)} h</span><span>jetzt</span></div>
    <label class="lbl" style="display:grid;gap:6px"><span class="row2"><span>BTC-Marke – in den Chart tippen oder schieben (±20 %)</span><b class="mono" id="kpct"></b></span>
      <input type="range" id="kslider" min="${Math.ceil(PMIN)}" max="${Math.floor(PMAX)}" step="${stepIn}" value="${Math.round(kanalProbe)}" aria-label="BTC-Kurs für die Rechnung"></label>
    <div class="nbox" id="kread"></div>
    <div class="rank" id="krows"></div>
    <div class="lbl">Grün = bei diesem BTC-Kurs im Plus, rot = im Minus, je kräftiger, desto mehr. Gestrichelt = Nulllinie (dort stünde der Bot bei ±0).
      Modell: jeder Coin bewegt sich mit seinem Beta zu BTC (getrennt für BTC fällt/steigt, 2 Jahre), Stops und Ziele greifen genau am Kurs, ohne Gebühren.
      Graues Band = Streuung an echten Tagen seit 2020, an denen BTC ähnlich lief (echte Tagesbewegung jedes Coins, Stops schon beim Tagestief/-hoch):
      schmal = Zahl verlässlich, breit = es kann deutlich anders kommen. Linien beginnen bei der ältesten offenen Position.</div>`;

  const sl = box.querySelector('#kslider'), chart = box.querySelector('#kchart');
  let lo, hi, Y, Pr, svg, g;
  // Chart zeichnen; der Kursbereich umfasst Kerzen, Linien und die BTC-Marke (zoomt mit, wenn der Regler weiter geht)
  const drawChart = () => {
    lo = Math.min(NOW, kanalProbe, ...C.map((c) => c[3])); hi = Math.max(NOW, kanalProbe, ...C.map((c) => c[2]));
    show.forEach((i) => [i.be, i.stop?.b, i.tp?.b, i.allStops?.b].forEach((v) => { if (v && Math.abs(v / NOW - 1) < 0.22) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    Y = (pr) => (hi - pr) / (hi - lo) * H; Pr = (y) => hi - y / H * (hi - lo);
    const strip = [];
    for (let y = 0; y < H; y += 5) strip.push([y, val(at(Pr(y + 2.5)))]);
    const vmax = Math.max(0.01, ...strip.map((s) => Math.abs(s[1])));
    const stripes = strip.map(([y, v]) => `<rect x="0" y="${y}" width="${PW}" height="5" fill="${v >= 0 ? up : down}" fill-opacity="${(0.04 + 0.3 * Math.min(1, Math.abs(v) / vmax)).toFixed(3)}"/>`).join('');
    const r0 = (hi - lo) / 7, m10 = 10 ** Math.floor(Math.log10(r0)), st = [1, 2, 2.5, 5, 10].map((k) => k * m10).find((s) => s >= r0);
    let grid = '';
    const yN = Y(NOW);
    for (let pr = Math.ceil(lo / st) * st; pr <= hi; pr += st) {
      const y = Y(pr), v = val(at(pr));
      if (Math.abs(y - yN) < 13) { grid += `<line x1="0" x2="${PW}" y1="${f(y)}" y2="${f(y)}" stroke="var(--text)" stroke-opacity=".08"/><text x="3" y="${f(y - 3)}" class="kax">${nf(pr, 0)}</text>`; continue; }   // neben dem jetzt-Schild
      grid += `<line x1="0" x2="${PW}" y1="${f(y)}" y2="${f(y)}" stroke="var(--text)" stroke-opacity=".08"/>
        <text x="3" y="${f(y - 3)}" class="kax">${nf(pr, 0)}</text>
        <text x="${PW + 6}" y="${f(Math.max(10, Math.min(H - 3, y + 3.5)))}" class="kru" fill="${v > 0.005 ? up : v < -0.005 ? down : 'var(--muted)'}">${signed(v, 1)}</text>`;
    }
    let lines = '';
    const placed = [];   // Beschriftungen, die schon stehen: naechste weicht nach rechts aus, statt zu ueberlappen
    const hline = (x, pr, color, dash, label, above) => {
      const y = Y(pr);
      if (y < 0 || y > H) return '';
      const w = label.length * 6 + 6, ty = above ? y - 4 : y + 11;
      let lx = Math.min(x + 2, PW - w);
      for (let k = 0; k < 8; k++) {
        const hit = placed.find((q) => Math.abs(q.y - ty) < 11 && lx < q.x + q.w && lx + w > q.x);
        if (!hit) break;
        lx = hit.x + hit.w + 4;
        if (lx + w > PW) { lx = Math.max(0, hit.x - w - 4); break; }
      }
      placed.push({ x: lx, y: ty, w });
      return `<line x1="${f(x)}" x2="${PW}" y1="${f(y)}" y2="${f(y)}" stroke="${color}" stroke-width="${dash ? 2 : 1.2}"${dash === 'dot' ? ' stroke-dasharray="2 2"' : dash ? ' stroke-dasharray="5 3"' : ''}/>
        <rect x="${f(lx - 2)}" y="${f(ty - 9)}" width="${f(w)}" height="12" rx="3" fill="var(--card)" fill-opacity=".85"/>
        <text x="${f(lx)}" y="${f(ty)}" class="klab" fill="${color}">${esc(label)}</text>`;
    };
    const past = (b) => b + (b - NOW) * 0.0005;   // knapp hinter Stop/Ziel auswerten, damit er sicher greift
    show.forEach((i) => {
      const col = botColor(i.name), x = tx(i.opened);
      if (i.be) lines += hline(x, i.be, col, true, sel === 'alle' ? i.name : '±0', true);
      if (sel !== 'alle') {
        if (i.tp) lines += hline(x, i.tp.b, up, false, `Ziel ${signed(val(at(past(i.tp.b))))}`, i.tp.b > NOW);
        if (i.stop) lines += hline(x, i.stop.b, down, false, `${i.stop.liq ? 'Liq' : '1. Stop'} ${signed(val(at(past(i.stop.b))))}`, i.stop.b > NOW);
        if (i.allStops && i.stop && Math.abs(i.allStops.b / i.stop.b - 1) > 0.001) lines += hline(x, i.allStops.b, down, 'dot', `alle Stops ${signed(i.maxLoss)}`, i.allStops.b > NOW);
      }
    });
    const candles = C.map((c, i) => {
      const x = (i + 0.5) * cw, [, o, h, l, cl] = c;
      return `<line x1="${f(x)}" x2="${f(x)}" y1="${f(Y(h))}" y2="${f(Y(l))}" stroke="#5D6573"/>
        <rect x="${f(x - Math.max(1, cw * 0.32))}" y="${f(Y(Math.max(o, cl)))}" width="${f(Math.max(2, cw * 0.64))}" height="${f(Math.max(1.2, Y(Math.min(o, cl)) - Y(Math.max(o, cl))))}" fill="${cl >= o ? '#C9CED6' : '#5D6573'}" rx="0.6"/>`;
    }).join('');
    chart.innerHTML = `<svg class="kanal" viewBox="0 0 ${W} ${H}" role="img" aria-label="BTC-Kerzen mit Plus/Minus der Bots je Kurs">
      ${stripes}${grid}${lines}${candles}
      <line x1="0" x2="${PW}" y1="${f(yN)}" y2="${f(yN)}" stroke="var(--btc)" stroke-dasharray="1.5 2.5"/>
      <rect x="${PW + 2}" y="${f(yN - 8)}" width="${W - PW - 2}" height="16" rx="4" fill="var(--btc)"/>
      <text x="${PW + 6}" y="${f(yN + 3.5)}" class="kru" fill="#0D1015">${signed(vNow, 1)} jetzt</text>
      <g id="kprobe"></g></svg>`;
    svg = chart.querySelector('svg'); g = chart.querySelector('#kprobe');
    const fromEv = (e) => { const rc = svg.getBoundingClientRect(); upd(Pr((e.clientY - rc.top) / rc.height * H), true); };
    svg.addEventListener('pointerdown', (e) => { scrubbing = true; svg.setPointerCapture(e.pointerId); fromEv(e); });
    svg.addEventListener('pointermove', (e) => { if (e.buttons) fromEv(e); });
    const end = () => { scrubbing = false; };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  };

  const who = sel === 'alle' ? 'alle Bots zusammen' : sel;
  const fmtD = (ms) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  // inChart: Marke kommt aus dem Chart selbst -> bleibt im sichtbaren Bereich, kein Neuzeichnen
  const upd = (pr, inChart) => {
    kanalProbe = pr = Math.max(PMIN, Math.min(PMAX, pr));
    if (!inChart && (pr < lo || pr > hi)) drawChart();
    sl.value = Math.round(pr);
    const r = at(pr), v = val(r), y = Y(pr), pct = (pr / NOW - 1) * 100;
    box.querySelector('#kpct').innerHTML = `<span class="${cls(pct)}">${signed(pct, 1)} %</span>`;
    // Streuung echter aehnlicher Tage -> als Band: BTC-Kurse, bei denen das Modell diese Betraege ergaebe
    const sd = similarDays(rows, scen, beta, pct);
    let band = '', spread = '';
    if (sd) {
      const vals = sd.days.map((d) => ({ ...d, v: val(d.r) })).sort((a, b) => a.v - b.v);
      const q = (fr) => vals[Math.min(vals.length - 1, Math.max(0, Math.round(fr * (vals.length - 1))))].v;
      const q1 = q(0.1), q9 = q(0.9), wd = vals[0];
      const edge = (t) => { const c = cross(val, t, pr); if (c != null) return c; return Math.abs(val(at(lo)) - t) < Math.abs(val(at(hi)) - t) ? lo : hi; };
      const yA = Y(Math.max(lo, Math.min(hi, edge(q1)))), yB = Y(Math.max(lo, Math.min(hi, edge(q9))));
      const yT = Math.min(yA, yB), yU = Math.max(yA, yB);
      band = `<rect x="0" y="${f(yT)}" width="${PW}" height="${f(Math.max(2, yU - yT))}" fill="var(--text)" fill-opacity=".13"/>
        <line x1="0" x2="${PW}" y1="${f(yT)}" y2="${f(yT)}" stroke="var(--text)" stroke-opacity=".55" stroke-dasharray="3 3"/>
        <line x1="0" x2="${PW}" y1="${f(yU)}" y2="${f(yU)}" stroke="var(--text)" stroke-opacity=".55" stroke-dasharray="3 3"/>`;
      const pp = (x) => (x > 0.05 ? '+' : x < -0.05 ? '−' : '') + nf(Math.abs(x), 1);
      spread = `<span class="lbl">Echte ähnliche Tage (${vals.length} seit ${new Date((scen.t || [])[0]).getFullYear()}, BTC ${pp(sd.btcLo)} bis ${pp(sd.btcHi)} %):
          ${vals.length >= 10 ? 'in 8 von 10 Fällen' : 'Spanne'} zwischen <b class="${cls(q1)}">${signed(q1)}</b> und <b class="${cls(q9)}">${signed(q9)}</b> USDT ·
          schlechtester ${fmtD(scen.t[wd.i])} (BTC ${signed(scen.btc[wd.i], 1)} %) <b class="${cls(wd.v)}">${signed(wd.v)}</b>${mine(wd.r.hits).length ? ` · Stops: ${esc(mine(wd.r.hits).join(', '))}` : ''}</span>`
        + (sd.fallback.length ? `<span class="lbl">Ohne Kursgeschichte an manchen Tagen, dort Beta: ${esc(sd.fallback.join(', '))}</span>` : '');
    } else spread = `<span class="lbl">${scen?.laedt ? 'Kursgeschichte seit 2020 wird geladen … dann erscheint die Streuung echter Tage.' : 'Keine Kursgeschichte – nur Modell.'}</span>`;
    const txt = `BTC ${nf(pr, 0)} → ${signed(v)} USDT`, ty = Math.max(2, Math.min(H - 22, y - 24));
    g.innerHTML = `${band}<line x1="0" x2="${W}" y1="${f(y)}" y2="${f(y)}" stroke="var(--text)" stroke-width="1.5"/>
      <rect x="4" y="${f(ty)}" width="${txt.length * 6.3 + 12}" height="20" rx="6" fill="var(--text)"/>
      <text x="10" y="${f(ty + 14)}" class="kpr" fill="#0D1015">${txt}</text>`;
    const hs = mine(r.hits), ts = mine(r.tps);
    box.querySelector('#kread').innerHTML = `<span class="lbl">Wenn BTC auf ${nf(pr, 0)} geht (${signed(pct, 1)} % von jetzt) – ${esc(who)}:</span>
      <div><span class="nbig ${cls(v)}">${signed(v)} USDT</span> <span class="mono ${cls(v - vNow)}">${signed(v - vNow)} gegenüber jetzt</span></div>
      <span class="lbl">${hs.length || ts.length ? [hs.length ? `Stop greift: ${esc(hs.join(', '))}` : '', ts.length ? `Ziel greift: ${esc(ts.join(', '))}` : ''].filter(Boolean).join(' · ') : 'Kein Stop und kein Ziel greift – alle Positionen bleiben offen.'}</span>
      ${spread}`;
    const rn = at(NOW);
    box.querySelector('#krows').innerHTML = `<div class="crow fhead" style="grid-template-columns:minmax(0,1fr) 64px 76px"><span></span><span style="text-align:right">jetzt</span><span style="text-align:right">bei ${nf(pr, 0)}</span></div>`
      + info.map((i) => {
        const a = rn.by[i.name] || 0, b = r.by[i.name] || 0;
        return `<button type="button" class="crow krow" data-ks="${esc(i.name)}" style="grid-template-columns:minmax(0,1fr) 64px 76px">
          <span><b style="color:${botColor(i.name)}">${esc(i.name)}</b><small class="kmeta">${i.side} · ${i.n} Pos.${i.be ? ` · ±0 bei ${nf(i.be, 0)}` : ''} · alle Stops ${signed(i.maxLoss)}</small></span>
          <span class="mono ${cls(a)}">${signed(a)}</span><span class="mono kpill ${cls(b)}">${signed(b)}</span></button>`;
      }).join('');
  };
  sl.addEventListener('input', () => upd(Number(sl.value)));
  sl.addEventListener('pointerdown', () => { scrubbing = true; });
  sl.addEventListener('change', () => { scrubbing = false; });
  box.onclick = (e) => {   // Zuweisung statt addEventListener: beim Neuzeichnen ersetzt, nicht gestapelt
    const b = e.target.closest('[data-ks]');
    if (!b) return;
    const k = b.dataset.ks;
    kanalSel = b.classList.contains('krow') && kanalSel === k ? 'alle' : k;
    drawKanal(box, rows, market, scen, kd, equity);
  };
  drawChart();
  upd(kanalProbe, true);
}

// ------------------------------------------------------------------ R: Funding-Uhr
let fundTimer = null;
function drawFunding(box, rows, market) {
  if (fundTimer) { clearInterval(fundTimer); fundTimer = null; }
  if (!rows.length) return tooFew(box, 'Keine offene Position.');
  if (!market?.funding) return tooFew(box, 'Funding-Raten gerade nicht verfügbar.');
  const list = rows.map((p) => {
    const f = market.funding[p.symbol] || {}, rate = f.rate ?? 0;
    return { ...p, rate, next: f.next, pay: (p.side === 'short' ? 1 : -1) * rate * (p.notional || 0) };
  });
  const next = Math.min(...list.map((p) => p.next).filter((v) => v));
  const due = list.filter((p) => p.next === next), sumDue = due.reduce((s, p) => s + p.pay, 0);
  box.innerHTML = `<div class="nbox"><div class="row2"><span class="lbl">Nächste Zahlung in</span><span class="fclock" id="fclock">–</span></div>
      <div class="row2"><span>Fällig dann (${due.length} Position${due.length === 1 ? '' : 'en'})</span><b class="mono ${cls(sumDue)}">${signed(sumDue, 4)} USDT</b></div></div>
    <div class="rank">${[...list].sort((a, b) => a.pay - b.pay).map((p) => `<div class="crow" style="grid-template-columns:64px minmax(0,1fr) 66px">
      <b style="color:${botColor(p.bot)}">${esc(p.bot)}</b><span class="lbl">${esc(coin(p.symbol).split('/')[0])} ${esc(p.side)} · Rate ${signed(p.rate * 100, 4)} %${p.next && p.next !== next ? ` · ${timeStr(p.next).split(', ')[1]}` : ''}</span>
      <span class="mono ${cls(p.pay)}">${signed(p.pay, 4)}</span></div>`).join('')}</div>
    <div class="lbl">Long zahlt bei positiver Rate, Short bekommt sie (und umgekehrt). Betrag = Rate × Positionsgröße.</div>`;
  const clock = box.querySelector('#fclock');
  const tick = () => {
    if (!document.body.contains(clock)) { clearInterval(fundTimer); return; }
    const s = Math.max(0, Math.round((next - Date.now()) / 1000));
    clock.textContent = [s / 3600, (s % 3600) / 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
  };
  tick();
  fundTimer = setInterval(tick, 1000);
}

// ------------------------------------------------------------------ O: Bots gegen BTC halten
let vsSpan = 90;
function drawVsBtc(box, pts, market) {
  if (!pts || pts.length < 3 || !market?.btc?.length) return tooFew(box, 'Noch zu wenig Daten.');
  box.innerHTML = '<div class="seg wrap" role="group" aria-label="Zeitraum"></div><div class="vsbody"></div>';
  const seg = box.firstChild, body = box.lastChild;
  [30, 60, 90].forEach((d) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = `${d} T`; b.className = d === vsSpan ? 'on' : '';
    b.addEventListener('click', () => { vsSpan = d; drawVsBtc(box, pts, market); });
    seg.appendChild(b);
  });
  const since = Date.now() / 1000 - vsSpan * 86400, P = pts.filter((p) => p.t >= since);
  if (P.length < 3) return tooFew(body, 'Noch zu wenig Daten.');
  const btcAt = (t) => { let c = market.btc[0][1]; for (const [ts, v] of market.btc) { if (ts / 1000 <= t) c = v; else break; } return c; };
  const b = P.map((p) => p.v / P[0].v * 100), c0 = btcAt(P[0].t), c = P.map((p) => btcAt(p.t) / c0 * 100), N = P.length;
  const { svg, say } = chartShell(body, 172, 'Bots gegen BTC halten');
  const lo = Math.min(...b, ...c), hi = Math.max(...b, ...c), X0 = 32, X1 = 352, Y0 = 8, Y1 = 150;
  const x = (i) => X0 + i / (N - 1) * (X1 - X0), y = (v) => Y0 + (1 - (v - lo) / (hi - lo || 1)) * (Y1 - Y0);
  niceTicks(lo, hi, 3).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X0 - 5, y(v) + 3, nf(v, 0), 'end'); });
  svgEl('path', { d: c.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' '), fill: 'none', stroke: 'var(--btc)', 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }, svg);
  svgEl('path', { d: b.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2 }, svg);
  svgText(svg, X0, 168, dayStr(P[0].t * 1000)); svgText(svg, X1, 168, 'heute', 'end');
  const vl = svgEl('line', { y1: Y0, y2: Y1, class: 'cursor', visibility: 'hidden' }, svg);
  const d1 = svgEl('circle', { r: 4, fill: 'var(--accent)', visibility: 'hidden' }, svg), d2 = svgEl('circle', { r: 4, fill: 'var(--btc)', visibility: 'hidden' }, svg);
  const show = (i, pick) => {
    const d = b[i] - c[i];
    say(`<span><b style="color:var(--accent)">━ Bots</b> ${signed(b[i] - 100, 1)} % · <b style="color:var(--btc)">┅ BTC halten</b> ${signed(c[i] - 100, 1)} %</span>
      <span>${pick ? timeStr(P[i].t * 1000) : `Letzte ${vsSpan} Tage`} · Bots ${d >= 0 ? 'vorn' : 'hinten'}: <b class="${cls(d)}">${signed(d, 1)} Punkte</b></span>`);
  };
  show(N - 1, false);
  scrubX(svg, N, X0, X1, (i) => {
    [vl].forEach((l) => { l.setAttribute('x1', x(i)); l.setAttribute('x2', x(i)); l.setAttribute('visibility', 'visible'); });
    d1.setAttribute('cx', x(i)); d1.setAttribute('cy', y(b[i])); d1.setAttribute('visibility', 'visible');
    d2.setAttribute('cx', x(i)); d2.setAttribute('cy', y(c[i])); d2.setAttribute('visibility', 'visible');
    show(i, true);
  }, () => { [vl, d1, d2].forEach((e) => e.setAttribute('visibility', 'hidden')); show(N - 1, false); });
}

// ------------------------------------------------------------------ P: Ziel-Prognose
let fcSpan = 30;
function drawForecast(box, pts, goal) {
  if (!pts || pts.length < 3) return tooFew(box, 'Noch zu wenig Verlauf.');
  const nowT = pts[pts.length - 1].t, nowV = pts[pts.length - 1].v;
  const valueAt = (t) => { let v = pts[0].v; for (const p of pts) { if (p.t <= t) v = p.v; else break; } return v; };
  const rate = (k) => { const v0 = valueAt(nowT - k * 86400); return v0 > 0 ? Math.pow(nowV / v0, 1 / k) - 1 : null; };
  box.innerHTML = '<div class="seg wrap" role="group" aria-label="Tempo"></div><div class="nbox fcbox"></div><svg class="viz" viewBox="0 0 360 124" aria-label="Prognose"></svg><div class="lbl">Tempo = durchschnittliches Wachstum pro Tag im gewählten Zeitraum, hochgerechnet mit Zinseszins. Eine Rechnung, keine Vorhersage.</div>';
  const seg = box.querySelector('.seg'), info = box.querySelector('.fcbox'), svg = box.querySelector('svg');
  [7, 30, 90].forEach((k) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = `Tempo ${k} Tage`; b.className = k === fcSpan ? 'on' : '';
    b.addEventListener('click', () => { fcSpan = k; drawForecast(box, pts, goal); });
    seg.appendChild(b);
  });
  const r = rate(fcSpan), endDate = new Date(goal.end), daysLeft = (endDate.getTime() / 1000 - nowT) / 86400;
  if (r == null || r <= 0) {
    info.innerHTML = `<div class="row2"><span class="lbl">Tempo der letzten ${fcSpan} Tage</span><b class="mono down">${r == null ? '—' : signed(r * 100, 2) + ' % pro Tag'}</b></div>
      <div style="font-size:15px">Bei diesem Tempo wird das Ziel von ${nf(goal.usdt, 0)} USDT <b class="down">nicht erreicht</b>.</div>`;
    svg.remove();  // ohne Zieldatum gibt es nichts zu zeichnen
    return;
  }
  const days = Math.log(goal.usdt / nowV) / Math.log(1 + r), when = new Date((nowT + days * 86400) * 1000);
  const diff = Math.round(days - daysLeft), year = Math.pow(1 + r, 365) - 1;
  info.innerHTML = `<div class="row2"><span class="lbl">Tempo der letzten ${fcSpan} Tage</span><b class="mono up">${signed(r * 100, 2)} % pro Tag</b></div>
    <div style="font-size:15px">Ziel ${nf(goal.usdt, 0)} USDT am <b>${when.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}</b></div>
    <div class="row2"><span class="lbl">${nf(year * 100, 0)} % pro Jahr</span><span class="lbl ${diff <= 0 ? 'up' : 'down'}">${Math.abs(diff)} Tage ${diff <= 0 ? 'vor' : 'nach'} deinem Zieldatum</span></div>`;
  const maxD = Math.max(days, daysLeft) * 1.05, X0 = 8, X1 = 352, Y0 = 10, Y1 = 104;
  const lo = Math.log10(nowV), hi = Math.log10(goal.usdt) + 0.15, x = (d) => X0 + d / maxD * (X1 - X0), y = (v) => Y0 + (1 - (v - lo) / (hi - lo)) * (Y1 - Y0);
  svgEl('line', { x1: X0, x2: X1, y1: y(Math.log10(goal.usdt)), y2: y(Math.log10(goal.usdt)), stroke: 'var(--up)', 'stroke-dasharray': '4 3' }, svg);
  svgText(svg, X0, y(Math.log10(goal.usdt)) - 4, `Ziel ${nf(goal.usdt, 0)}`);
  if (daysLeft > 0) {
    svgEl('line', { x1: x(daysLeft), x2: x(daysLeft), y1: Y0, y2: Y1, stroke: 'var(--warn)', 'stroke-dasharray': '3 3' }, svg);
    svgText(svg, x(daysLeft) - 4, Y1 - 4, 'dein Zieldatum', 'end');
  }
  const path = Array.from({ length: 60 }, (_, i) => { const d = i / 59 * maxD; return `${i ? 'L' : 'M'}${x(d).toFixed(1)} ${y(Math.min(hi, lo + d * Math.log10(1 + r))).toFixed(1)}`; }).join(' ');
  svgEl('path', { d: path, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2 }, svg);
  svgText(svg, X0, 120, 'heute'); svgText(svg, X1, 120, `+${Math.round(maxD)} Tage (log. Skala)`, 'end');
}

// ------------------------------------------------------------------ Q: Marktphase (BTC Tageschart, 50-Tage-Schnitt)
function btcPhases(btc) {
  const closes = btc.map((r) => r[1]), out = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < 59) { out.push(null); continue; }
    const sma = (k) => closes.slice(k - 49, k + 1).reduce((s, v) => s + v, 0) / 50;
    const m = sma(i), slope = m - sma(i - 10);
    out.push(closes[i] > m && slope > 0 ? 'auf' : closes[i] < m && slope < 0 ? 'ab' : 'seit');
  }
  return out;
}
function drawPhase(box, market, trades) {
  const btc = market?.btc || [];
  if (btc.length < 70) return tooFew(box, 'BTC-Daten gerade nicht verfügbar.');
  const ph = btcPhases(btc), name = { auf: 'Aufwärtstrend', ab: 'Abwärtstrend', seit: 'Seitwärts' }, col = { auf: '--up', ab: '--down', seit: '--muted' };
  const cur = ph[ph.length - 1];
  let n = 0; for (let i = ph.length - 1; i >= 0 && ph[i] === cur; i--) n++;
  const dayPhase = {}; btc.forEach((r, i) => { dayPhase[Math.floor(r[0] / 864e5)] = ph[i]; });
  const stat = {};
  trades.forEach((t) => {
    const p = dayPhase[Math.floor(t.utime / 864e5)];
    if (!p) return;
    const s = (stat[t.bot] = stat[t.bot] || { auf: [0, 0], ab: [0, 0], seit: [0, 0] });
    s[p][0] += t.net; s[p][1]++;
  });
  const rows = Object.entries(stat).map(([b, s]) => [b, s[cur][1] ? s[cur][0] / s[cur][1] : null, s[cur][1], s]).sort((a, b) => (b[1] ?? -1e9) - (a[1] ?? -1e9));
  const max = Math.max(...rows.map((r) => Math.abs(r[1] || 0)), 0.01);
  const last = btc.slice(-120), lp = ph.slice(-120);
  box.innerHTML = `<div class="nbox"><div class="row2"><span class="lbl">BTC Tageschart · Phase jetzt</span><b style="color:var(${col[cur]})">${name[cur]}</b></div>
      <svg class="viz" viewBox="0 0 360 90" aria-hidden="true"></svg><span class="lbl">Seit ${n} Tag${n === 1 ? '' : 'en'}. Regel: Kurs über/unter dem 50-Tage-Schnitt und Schnitt steigt/fällt, sonst seitwärts.</span></div>
    <span class="lbl">Deine Trades der letzten 90 Tage, die in einer Phase „${name[cur]}“ geschlossen wurden: Ø Ergebnis je Trade</span>
    <div class="rank">${rows.map(([b, v, cnt, s]) => `<div class="crow" style="grid-template-columns:64px minmax(0,1fr) 64px 54px">
      <b style="color:${botColor(b)}">${esc(b)}</b><div class="cbar"><i style="${(v || 0) >= 0 ? `left:50%;width:${Math.abs(v || 0) / max * 50}%` : `right:50%;width:${Math.abs(v) / max * 50}%`};background:var(${(v || 0) >= 0 ? '--up' : '--down'})"></i></div>
      <span class="mono ${cls(v)}">${v == null ? '—' : signed(v)}</span><small>${cnt} Tr.</small></div>`).join('')}</div>
    <div class="lbl">Wenige Trades je Phase sind Zufall. Erst ab etwa 30 Trades sagt die Zahl etwas.</div>`;
  const svg = box.querySelector('svg'), closes = last.map((r) => r[1]), lo = Math.min(...closes), hi = Math.max(...closes);
  const x = (i) => 2 + i / (last.length - 1) * 356, y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * 78;
  lp.forEach((p, i) => { if (p) svgEl('rect', { x: x(i) - 1.5, y: 0, width: 356 / last.length + 0.5, height: 90, fill: `var(${col[p]})`, 'fill-opacity': p === 'seit' ? 0.04 : 0.09 }, svg); });
  const all = btc.map((r) => r[1]), off = btc.length - last.length;
  const sma = last.map((_, i) => { const k = off + i; return k < 49 ? null : all.slice(k - 49, k + 1).reduce((s, v) => s + v, 0) / 50; });
  svgEl('path', { d: sma.map((v, i) => (v == null ? '' : `${i && sma[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join(' '), fill: 'none', stroke: 'var(--muted)', 'stroke-dasharray': '3 3' }, svg);
  svgEl('path', { d: closes.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' '), fill: 'none', stroke: 'var(--btc)', 'stroke-width': 1.6 }, svg);
}

// ------------------------------------------------------------------ S: Bot-Zeugnis
const gradeOpen = new Set();
function gradeItems(bots, trades, race, reports) {
  const now = Date.now(), since = now - 30 * 864e5;
  return bots.filter((b) => b.has_key).map((b) => {
    const rep = reports.find((r) => r.bot === b.name) || {};
    const t30 = trades.filter((t) => t.bot === b.name && t.utime >= since);
    const net = t30.reduce((s, t) => s + t.net, 0), gross = t30.reduce((s, t) => s + (t.pnl || 0), 0), fees = t30.reduce((s, t) => s + (t.fees || 0), 0);
    const ser = (race?.bots || []).find((r) => r.name === b.name)?.v.filter((v) => v != null) || [];
    const peak = Math.max(...ser, 0), dd = ser.length && peak > 0 ? (ser[ser.length - 1] / peak - 1) * 100 : 0;
    const pct = b.equity ? net / b.equity * 100 : 0;
    const stale = rep.ts && (now / 1000 - rep.ts) > 36 * 3600;
    const alerts = state.alerts.filter((a) => a.bot === b.name && a.title !== 'Bot läuft nicht' && a.level === 'crit').length
      + state.alerts.filter((a) => a.bot === b.name && a.title === 'Order ohne Position').length;
    const c = [
      ['läuft', b.running ? 20 : 0, b.running ? 'läuft' : 'steht', b.running ? 'Der Bot läuft im erwarteten Takt.' : 'Der Bot hat zu lange nichts ins Log geschrieben.'],
      ['Live = BT', !rep.status || stale ? 10 : { green: 20, yellow: 12, red: 0 }[rep.status], !rep.status ? 'kein Bericht' : stale ? 'Bericht alt' : { green: 'Live = BT', yellow: 'Live ≈ BT', red: 'Live ≠ BT' }[rep.status],
        !rep.status || stale ? 'Kein aktueller Live-gegen-Backtest-Bericht (zählt halb).' : { green: 'Live macht genau, was der Backtest sagt.', yellow: 'Einstiege gleich, aber Ausstieg weicht ab oder es gibt Hinweise.', red: 'Live fehlen Trades oder es gibt Trades ohne Backtest-Signal.' }[rep.status]],
      ['Gewinn', pct >= 5 ? 20 : pct >= 0 ? 14 : pct >= -5 ? 7 : 0, `${signed(pct, 0)} % 30 T`, `In 30 Tagen ${signed(net)} USDT (${signed(pct, 1)} % vom Konto).`],
      ['Rückgang', dd >= -10 ? 20 : dd >= -20 ? 12 : dd >= -30 ? 6 : 0, `Rückgang ${nf(-dd, 0)} %`, `Liegt ${nf(-dd, 1)} % unter seinem Höchststand der letzten 90 Tage.`],
      ['Gebühren', gross > 0 ? (-fees / gross < 0.25 ? 20 : -fees / gross < 0.5 ? 12 : 4) : 2, gross > 0 ? `Gebühren ${nf(-fees / gross * 100, 0)} %` : 'Kurs negativ',
        gross > 0 ? `Gebühren fressen ${nf(-fees / gross * 100, 0)} % vom Kursgewinn (30 Tage).` : `Schon vor Gebühren im Minus (${signed(gross)}), Gebühren ${signed(fees)}.`],
    ];
    const pen = Math.min(20, alerts * 10), pts = Math.max(0, c.reduce((s, x) => s + x[1], 0) - pen);
    const grade = pts >= 85 ? 'A' : pts >= 70 ? 'B' : pts >= 50 ? 'C' : pts >= 30 ? 'D' : 'E';
    return { b, c, pts, grade, pen, alerts, rep };
  }).sort((a, b) => b.pts - a.pts);
}

// Zeugnis und Live gegen Backtest in einer Tabelle: Lampe je Bot, aufgeklappt Begruendung + Bericht des Bots
function drawGrades(box, bots, trades, race, reports) {
  const items = gradeItems(bots, trades, race, reports);
  if (!items.length) return tooFew(box, 'Keine Bots mit Schlüssel.');
  const gcol = { A: '--up', B: '--up', C: '--warn', D: '--down', E: '--down' };
  box.innerHTML = items.map(({ b, c, pts, grade, pen, alerts, rep }) => {
    const open = gradeOpen.has(b.name), ri = reportInfo(rep);
    const chip = (x) => `<span class="${x[1] >= 16 ? 'ok' : x[1] >= 8 ? 'mid' : 'bad'}">${esc(x[2])}</span>`;
    return `<div class="grade" role="button" tabindex="0" data-bot="${esc(b.name)}" aria-expanded="${open}">
      <span class="gl" style="color:var(${gcol[grade]});background:color-mix(in srgb, var(${gcol[grade]}) 16%, transparent)">${grade}</span>
      <div><b style="color:${botColor(b.name)}">${esc(b.name)}</b><div class="lbl mono"><span class="lamp ${ri.lamp}" title="${esc(ri.short)}"></span>${pts} / 100</div></div>
      <div class="gchips">${c.map(chip).join('')}${pen ? `<span class="bad">${alerts} Alarm${alerts > 1 ? 'e' : ''}</span>` : ''}</div><span class="muted">${open ? '▾' : '›'}</span>
      ${open ? `<div class="gdet">${c.map((x) => `<div><b class="mono">${x[1]}/20</b> ${esc(x[0])}: ${esc(x[3])}</div>`).join('')}${pen ? `<div><b class="mono">−${pen}</b> Abzug für ${alerts} offene Alarme (z. B. Position ohne SL, Order ohne Position).</div>` : ''}
        <div class="gsub"><span class="lamp ${ri.lamp}"></span>${esc(ri.short)} – täglicher Check des Bots</div><div>${ri.det}</div></div>` : ''}</div>`;
  }).join('') + `<div class="lbl">Je Kriterium bis 20 Punkte. A ab 85, B ab 70, C ab 50, D ab 30. Lampe = Live gegen Backtest:
    grün alle Einstiege gleich, gelb Einstiege gleich aber Ausstieg weicht ab oder Hinweise, rot Einstiege fehlen live oder gibt es nur live.</div>`;
  box.querySelectorAll('.grade').forEach((g) => {
    const t = (e) => {
      if (e && e.target.closest('a')) return;   // "Bericht öffnen" soll nicht zuklappen
      const n = g.dataset.bot; gradeOpen.has(n) ? gradeOpen.delete(n) : gradeOpen.add(n); drawGrades(box, bots, trades, race, reports);
    };
    g.addEventListener('click', t);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t(); } });
  });
}

// ------------------------------------------------------------------ U: Gebühren-Spiegel (30 Tage)
function drawFees(box, trades) {
  const since = Date.now() - 30 * 864e5, by = {};
  trades.filter((t) => t.utime >= since).forEach((t) => {
    const r = (by[t.bot] = by[t.bot] || { fees: 0, turn: 0, gross: 0, n: 0 });
    r.fees += -(t.fees || 0); r.gross += t.pnl || 0; r.n++;
    r.turn += (t.size || 0) * ((t.open || 0) + (t.close || 0));
  });
  const rows = Object.entries(by).sort((a, b) => b[1].fees - a[1].fees);
  if (!rows.length) return tooFew(box, 'In 30 Tagen keine Trades.');
  const MAKER = 0.0002, TAKER = 0.0006;
  rows.forEach(([, r]) => {
    const rate = r.turn ? r.fees / r.turn : TAKER;
    r.taker = Math.max(0, Math.min(1, (rate - MAKER) / (TAKER - MAKER)));
    r.save = Math.max(0, r.fees - MAKER * r.turn);
  });
  const tot = rows.reduce((s, [, r]) => s + r.fees, 0), save = rows.reduce((s, [, r]) => s + r.save, 0), max = Math.max(...rows.map(([, r]) => r.fees), 0.01);
  box.innerHTML = `<div class="nbox"><div class="row2"><span class="lbl">Gebühren letzte 30 Tage</span><b class="mono down">${signed(-tot)} USDT</b></div>
      <div class="row2"><span class="lbl">Möglich mit nur Limit-Orders</span><b class="mono up">${nf(save)} USDT gespart</b></div></div>
    <div class="rank"><div class="crow fhead" style="grid-template-columns:64px minmax(0,1fr) 62px 62px"><span>Bot</span><span>Gebühren · Taker-Anteil dunkel</span><span>Kurs</span><span>sparbar</span></div>
    ${rows.map(([b, r]) => `<div class="crow" style="grid-template-columns:64px minmax(0,1fr) 62px 62px">
      <b style="color:${botColor(b)}">${esc(b)}</b>
      <div class="cbar fee"><i style="left:0;width:${r.fees / max * 100}%;background:var(--down);opacity:.4"></i><i style="left:0;width:${r.fees * r.taker / max * 100}%;background:var(--down)"></i></div>
      <span class="mono ${cls(r.gross)}">${signed(r.gross, 1)}</span><span class="mono up">${nf(r.save)}</span></div>`).join('')}</div>
    <div class="lbl">Rot = Gebühren in USDT (${rows.map(([b, r]) => `${esc(b)} ${nf(r.fees)}`).join(' · ')}). „Kurs“ = Kursgewinn vor Gebühren. Taker-Anteil geschätzt aus der Gebührenhöhe je Umsatz (Standard: Taker 0,06 %, Maker 0,02 %).</div>`;
}

// ------------------------------------------------------------------ Z: Treppe/Aufzug – alle Coins auf einen Blick
// x = gelaufene Strecke im Verhältnis zum Median der typischen Zone (0 = Start, 1 = Median). Je Phase eine Bahn,
// Farbe = Richtung. Antippen wählt den Coin für den Kerzenchart.
function drawZoneAll(box, coins, sel, onPick) {
  if (!coins.length) return tooFew(box, 'Kein Coin passt zum Filter.');
  const X0 = 10, X1 = 330, XM = 2.2, x = (v) => X0 + Math.min(XM, Math.max(0, v)) / XM * (X1 - X0);
  const lanes = ['Aufzug', 'Treppe', 'Rückprall'].map((art) => ({ art, cs: coins.filter((c) => c.art === art) })).filter((l) => l.cs.length);
  const band = [0, 2].map((j) => coins.reduce((s, c) => s + c.q[j] / c.q[1], 0) / coins.length);
  // Beschriftungen ohne Überlappung: je Bahn Unterzeilen, ein Name kommt in die erste freie Zeile
  let y = 22;
  lanes.forEach((l) => {
    const ends = [];
    l.pos = [...l.cs].sort((a, b) => a.fortschritt - b.fortschritt).map((c) => {
      const px = x(c.fortschritt), w = c.coin.length * 6.2 + 12, left = px + w > 356;   // am rechten Rand: Name links vom Punkt
      const a = left ? px - w : px - 4;
      let r = ends.findIndex((e) => e < a);
      if (r < 0) { r = ends.length; ends.push(0); }
      ends[r] = left ? px + 6 : px + w;
      return { c, px, r, left };
    });
    l.y0 = y; l.h = Math.max(1, ends.length) * 13 + 16; y += l.h + 6;
  });
  const H = y + 16;
  box.innerHTML = `<div class="info"></div><svg class="viz" viewBox="0 0 360 ${H}" role="img" aria-label="Alle Coins nach Phase und Fortschritt"></svg>`;
  const svg = box.querySelector('svg'), info = box.querySelector('.info');
  const say = (c) => {
    info.innerHTML = c ? `<span><b>${esc(c.coin)}</b> ${c.richtung === 'hoch' ? '↗' : '↘'} ${esc(c.art)} ${esc(c.richtung)} · gelaufen <b>${nf(c.gelaufen_sigma, 1)} σ</b> (${nf(c.gelaufen_pct, 1)} %)</span>
      <span>${nf(100 * c.fortschritt, 0)} % des Medians · typische Zone ${nf(c.q[0], 1)}–${nf(c.q[2], 1)} σ · antippen für den Chart</span>`
      : '<span>Punkt = Coin, Farbe = Richtung (grün hoch, rot runter). Rechts vom hellen Band: weiter gelaufen als üblich.</span><span>Antippen öffnet den Kerzenchart darunter.</span>';
  };
  svgEl('rect', { x: x(band[0]), y: 14, width: x(band[1]) - x(band[0]), height: H - 30, fill: cssVar('--accent'), 'fill-opacity': 0.1, rx: 4 }, svg);
  svgEl('line', { x1: x(1), x2: x(1), y1: 14, y2: H - 16, stroke: cssVar('--muted'), 'stroke-dasharray': '3 3' }, svg);
  svgText(svg, x(0), 10, 'Start'); svgText(svg, x(1), 10, 'Median', 'middle'); svgText(svg, X1, 10, '2× Median+', 'end');
  svgText(svg, (x(band[0]) + x(band[1])) / 2, H - 4, 'typische Zone', 'middle');
  lanes.forEach((l) => {
    svgEl('line', { x1: X0, x2: X1, y1: l.y0 + l.h, y2: l.y0 + l.h, class: 'grid' }, svg);
    svgText(svg, X0, l.y0 + 9, `${l.art} (${l.cs.length})`, 'start', true);
    l.pos.forEach(({ c, px, r, left }) => {
      const cy = l.y0 + 22 + r * 13, col = cssVar(c.richtung === 'hoch' ? '--up' : '--down'), on = c.coin === sel;
      const g = svgEl('g', { style: 'cursor:pointer', role: 'button', tabindex: 0, 'aria-label': `${c.coin} ${c.art} ${c.richtung}` }, svg);
      svgEl('rect', { x: left ? px - c.coin.length * 6.2 - 10 : px - 6, y: cy - 9, width: c.coin.length * 6.2 + 16, height: 13, fill: 'transparent' }, g);
      svgEl('circle', { cx: px, cy: cy - 3, r: on ? 5 : 3.6, fill: col, stroke: on ? cssVar('--text') : cssVar('--card'), 'stroke-width': on ? 2 : 1.5 }, g);
      const t = svgText(g, left ? px - 7 : px + 7, cy + 0.5, c.coin, left ? 'end' : 'start', on);
      if (!on) t.setAttribute('style', `fill:${cssVar('--muted')}`);
      g.addEventListener('pointerenter', () => say(c)); g.addEventListener('pointerleave', () => say(null));
      g.addEventListener('click', () => onPick(c.coin));
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter') onPick(c.coin); });
    });
  });
  say(null);
}

// ------------------------------------------------------------------ Z: Kerzenchart eines Coins mit Start, typischer Zone und FVG-Leiter
function drawZoneChart(box, c, data) {
  const C = (data && data.c) || [];
  if (C.length < 3) return tooFew(box, 'Keine Kerzen geladen.');
  const { svg, say } = chartShell(box, 250, `Kerzenchart ${c.coin} mit Zone`);
  const lad = (c.leiter || []).slice(0, 3);
  const vals = [...C.map((k) => k[2]), ...C.map((k) => k[3]), c.start, c.zone[0], c.zone[2], ...lad.map((l) => l[0]), ...lad.map((l) => l[1])];
  const lo0 = Math.min(...vals), hi0 = Math.max(...vals), pad = (hi0 - lo0) * 0.06, lo = lo0 - pad, hi = hi0 + pad;
  const X0 = 6, X1 = 300, Y0 = 8, Y1 = 214, N = C.length, cw = (X1 - X0) / N;
  const x = (i) => X0 + i * cw + cw / 2, y = (v) => Y0 + (1 - (v - lo) / (hi - lo)) * (Y1 - Y0);
  const idx = (ms) => { let i = 0; while (i < N - 1 && C[i + 1][0] <= ms) i++; return i; };
  const iS = idx(c.start_ms), dec = Math.max(0, Math.min(6, 3 - Math.floor(Math.log10(Math.abs(c.preis) || 1))));
  const pz = (v) => v < 0.01 ? Number(v).toPrecision(4).replace('.', ',') : price(v);
  const colText = (t, v) => { t.setAttribute('style', `fill:${cssVar(v)}`); return t; };
  niceTicks(lo, hi, 4).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X1 + 4, y(v) + 3, nf(v, dec)); });
  // typische Zone ab dem Start des Beins
  const zA = y(Math.max(c.zone[0], c.zone[2])), zB = y(Math.min(c.zone[0], c.zone[2]));
  svgEl('rect', { x: x(iS), y: zA, width: X1 - x(iS), height: Math.max(2, zB - zA), fill: cssVar('--accent'), 'fill-opacity': 0.16 }, svg);
  svgEl('line', { x1: x(iS), x2: X1, y1: y(c.zone[1]), y2: y(c.zone[1]), stroke: cssVar('--accent'), 'stroke-dasharray': '4 3' }, svg);
  colText(svgText(svg, X1 - 2, c.richtung === 'runter' ? zB + 11 : zA - 4, 'typische Zone', 'end'), '--accent');
  // FVG-Leiter in Laufrichtung
  lad.forEach((l, i) => {
    const a = y(Math.max(l[0], l[1])), b = y(Math.min(l[0], l[1]));
    svgEl('rect', { x: X0, y: a, width: X1 - X0, height: Math.max(2, b - a), fill: cssVar('--warn'), 'fill-opacity': 0.16, stroke: cssVar('--warn'), 'stroke-opacity': 0.45 }, svg);
    colText(svgText(svg, X0 + 3, b - a > 11 ? b - 3 : a - 3, `FVG ${i + 1} · ${l[2]}`), '--warn');
  });
  // Kerzen
  C.forEach((k, i) => {
    const col = cssVar(k[4] >= k[1] ? '--up' : '--down');
    svgEl('line', { x1: x(i), x2: x(i), y1: y(k[2]), y2: y(k[3]), stroke: col }, svg);
    svgEl('rect', { x: x(i) - cw * 0.32, y: y(Math.max(k[1], k[4])), width: Math.max(1, cw * 0.64), height: Math.max(1, Math.abs(y(k[1]) - y(k[4]))), fill: col }, svg);
  });
  // Start des Beins und aktueller Kurs
  svgEl('line', { x1: x(iS), x2: x(iS), y1: Y0, y2: Y1, class: 'link' }, svg);
  svgEl('circle', { cx: x(iS), cy: y(c.start), r: 4, fill: cssVar('--text'), stroke: cssVar('--card'), 'stroke-width': 2 }, svg);
  svgText(svg, Math.max(X0 + 14, x(iS)), c.richtung === 'runter' ? y(c.start) - 8 : y(c.start) + 15, 'Start', 'middle', true);
  svgEl('line', { x1: X0, x2: X1, y1: y(c.preis), y2: y(c.preis), stroke: cssVar('--text'), 'stroke-opacity': 0.5, 'stroke-dasharray': '1 3' }, svg);
  svgText(svg, X0, 232, timeStr(C[0][0])); svgText(svg, X1, 232, `${data.tf}-Kerzen`, 'end');
  const vl = svgEl('line', { y1: Y0, y2: Y1, class: 'cursor', visibility: 'hidden' }, svg);
  const rest = () => say(`<span><b>${esc(c.coin)}</b> ${c.richtung === 'hoch' ? '↗' : '↘'} ${esc(c.art)} ${esc(c.richtung)} · gelaufen <b>${nf(c.gelaufen_sigma, 1)} σ</b> (${nf(c.gelaufen_pct, 1)} %) in ${c.dauer_h} h</span>
    <span>Start ${pz(c.start)} → jetzt ${pz(c.preis)} · Zone ${pz(Math.min(c.zone[0], c.zone[2]))}–${pz(Math.max(c.zone[0], c.zone[2]))}${lad.length ? ` · nächste FVG ${pz(lad[0][0])}–${pz(lad[0][1])}` : ''}</span>`);
  rest();
  scrubX(svg, N, X0 + cw / 2, X1 - cw / 2, (i) => {
    const k = C[i];
    vl.setAttribute('x1', x(i)); vl.setAttribute('x2', x(i)); vl.setAttribute('visibility', 'visible');
    say(`<span>${timeStr(k[0])} · ${data.tf}-Kerze</span><span class="mono">E ${pz(k[1])} · H ${pz(k[2])} · T ${pz(k[3])} · S <b class="${cls(k[4] - k[1])}">${pz(k[4])}</b></span>`);
  }, () => { vl.setAttribute('visibility', 'hidden'); rest(); });
}

// Ausstieg einer evobot-Papierposition in Worten (Regeln ohne festes TP)
function zielText(z) {
  const tag = (ms) => (ms ? new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
  if (z.typ === 'zeit') return `Verkauf nach Haltezeit am ${timeStr(z.ms)}`;
  if (z.typ === 'trend') return `hält, solange der Trend besteht – raus beim ersten Tagesschluss ${z.seite === -1 ? 'über' : 'unter'} SMA50 oder SMA200`;
  if (z.typ === 'unlock') return `erster Tagesschluss über SMA10 nach dem Unlock am ${tag(z.tag_ms)}, spätestens ${tag(z.frist_ms)}`;
  if (z.typ === 'mitte') return 'Take-Profit an der wandernden Mitte';
  return '—';
}

// ------------------------------------------------------------------ Y: Gewinn pro Tag ueber 26 Wochen + Wochensumme
function drawYear(box, days) {
  const by = Object.fromEntries((days || []).map((d) => [d.d, d.v]));
  const p2 = (n) => String(n).padStart(2, '0');
  const key = (dt) => `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - ((today.getDay() + 6) % 7) - 25 * 7);   // Montag vor 25 Wochen
  const cells = [], sums = [], months = [];
  let lastMonth = -1;
  for (let w = 0; w < 26; w++) {
    let s = 0;
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start); dt.setDate(start.getDate() + w * 7 + d);
      const k = key(dt), v = by[k], future = dt > today;
      if (v != null) s += v;
      cells.push({ k, v, future, dt });
      if (d === 0 && dt.getMonth() !== lastMonth) { months.push([w, dt.toLocaleDateString('de-DE', { month: 'short' })]); lastMonth = dt.getMonth(); }
    }
    sums.push(s);
  }
  const vals = cells.filter((c) => c.v != null);
  if (!vals.length) return tooFew(box, 'Noch keine Tagesergebnisse.');
  const mx = Math.max(...vals.map((c) => Math.abs(c.v)), 0.01), ms = Math.max(...sums.map(Math.abs), 0.01);
  const col = (v) => {
    if (v == null || Math.abs(v) < 0.005) return 'var(--line)';
    const a = (0.25 + Math.min(1, Math.abs(v) / mx) * 0.7).toFixed(2);
    return v > 0 ? `rgba(63,191,128,${a})` : `rgba(242,118,127,${a})`;
  };
  const best = vals.reduce((a, b) => (b.v > a.v ? b : a)), worst = vals.reduce((a, b) => (b.v < a.v ? b : a));
  const dstr = (dt) => dt.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const rest = `<span>${vals.length} Handelstage · <b class="up">${vals.filter((c) => c.v > 0).length}</b> im Plus · <b class="down">${vals.filter((c) => c.v < 0).length}</b> im Minus</span>
    <span>bester Tag ${dstr(best.dt)} <b class="up">${signed(best.v)}</b> · schlechtester ${dstr(worst.dt)} <b class="down">${signed(worst.v)}</b></span>`;
  box.innerHTML = `<div class="info">${rest}</div>
    <div class="yr">${cells.map((c, i) => `<i data-i="${i}" style="background:${c.future ? 'transparent' : col(c.v)}"></i>`).join('')}</div>
    <div class="yrw" aria-hidden="true">${sums.map((s) => `<span><i class="${s >= 0 ? 'p' : 'n'}" style="height:${(Math.abs(s) / ms * 50).toFixed(1)}%"></i></span>`).join('')}</div>
    <div class="yrm" aria-hidden="true">${months.map(([w, l]) => `<span style="grid-column:${w + 1}">${esc(l)}</span>`).join('')}</div>`;
  const info = box.querySelector('.info');
  box.querySelector('.yr').addEventListener('click', (e) => {
    const c = cells[e.target.dataset.i];
    if (!c || c.future) return;
    info.innerHTML = `<span>${dstr(c.dt)} ${c.dt.getFullYear()}</span><span>${c.v == null ? 'kein Trade geschlossen' : `<b class="${cls(c.v)}">${signed(c.v)} USDT</b>`} · Woche <b class="${cls(sums[Math.floor(e.target.dataset.i / 7)])}">${signed(sums[Math.floor(e.target.dataset.i / 7)])}</b></span>`;
  });
}
// ------------------------------------------------------------------ KPI im Zeitverlauf (Detailseite einer Kennzahl-Kachel)
const KPI = {
  win: { t: 'Trefferquote', ref: 50, good: (v) => v >= 50, q: 'Anteil der Trades, die im Plus geschlossen wurden. Allein sagt das wenig – zusammen mit Ø Gewinn und Ø Verlust ergibt sich, ob ein Bot verdient.' },
  pf: { t: 'Profitfaktor', ref: 1, good: (v) => v >= 1, q: 'Summe aller Gewinne geteilt durch Summe aller Verluste. Über 1 verdient der Bot unterm Strich, unter 1 verliert er.' },
  avgwin: { t: 'Ø Gewinn', good: () => true, q: 'Durchschnittlicher Gewinn eines Gewinn-Trades in USDT (nach Gebühren und Funding).' },
  avgloss: { t: 'Ø Verlust', good: () => false, q: 'Durchschnittlicher Verlust eines Verlust-Trades in USDT. Je näher an 0, desto besser.' },
  dd: { t: 'Rückgang vom Höchststand', ref: 0, good: (v) => v > -10, q: 'Wie weit die Kurve unter ihrem bisherigen Höchststand liegt. 0 % = neuer Höchststand.' },
  hold: { t: 'Ø Haltedauer', good: () => true, q: 'Wie lange ein Trade im Schnitt offen ist, vom Einstieg bis zum Ausstieg.' },
};
const holdFmt = (h) => (h == null ? '–' : h < 2 ? `${nf(h * 60, 0)} min` : h < 48 ? `${nf(h, 1)} h` : `${nf(h / 24, 1)} T`);
const kpiFmt = (m, v) => (v == null ? '–' : m === 'win' ? `${nf(v, 0)} %` : m === 'pf' ? (v >= 99 ? '∞' : nf(v, 2)) : m === 'dd' ? `${nf(v, 1)} %`
  : m === 'hold' ? holdFmt(v) : signed(v));
// Wert einer Kennzahl fuer eine Menge Trades
function kpiValue(m, tr) {
  if (!tr.length) return null;
  const w = tr.filter((t) => t.net > 0), l = tr.filter((t) => t.net <= 0);
  const sw = w.reduce((s, t) => s + t.net, 0), sl = l.reduce((s, t) => s + t.net, 0);
  if (m === 'win') return w.length / tr.length * 100;
  if (m === 'pf') return sl < 0 ? Math.min(99, sw / -sl) : (sw > 0 ? 99 : null);
  if (m === 'avgwin') return w.length ? sw / w.length : null;
  if (m === 'avgloss') return l.length ? sl / l.length : null;
  if (m === 'hold') return tr.reduce((s, t) => s + (t.utime - t.ctime), 0) / tr.length / 3.6e6;
  return null;
}
const weekStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
const isoWeek = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); const y = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - y) / 864e5 - 3 + ((y.getDay() + 6) % 7)) / 7); };

function drawKpiDetail(box, m, trades, pts) {
  const K = KPI[m], t0 = pts && pts.length ? pts[0].t * 1000 : 0;
  const tr = (trades || []).filter((t) => t.utime >= t0).sort((a, b) => a.utime - b.utime);
  // Verlauf: gleitend ueber die letzten N Trades (bzw. Rueckgang direkt aus der Kurve)
  let series = [], N = 0;
  if (m === 'dd') {
    let peak = -Infinity;
    series = (pts || []).map((p) => { peak = Math.max(peak, p.v); return { t: p.t * 1000, v: peak > 0 ? (p.v / peak - 1) * 100 : 0 }; });
  } else {
    const pool = m === 'avgwin' ? tr.filter((t) => t.net > 0) : m === 'avgloss' ? tr.filter((t) => t.net <= 0) : tr;
    N = Math.max(5, Math.min(20, Math.round(pool.length / 4)));
    series = pool.map((t, i) => (i + 1 < Math.min(N, 5) ? null : { t: t.utime, v: kpiValue(m, pool.slice(Math.max(0, i - N + 1), i + 1)) }))
      .filter((p) => p && p.v != null);
  }
  // Je Woche
  const wk = new Map();
  (m === 'dd' ? series : tr).forEach((x) => { const k = weekStart(m === 'dd' ? x.t : x.utime); if (!wk.has(k)) wk.set(k, []); wk.get(k).push(x); });
  const weeks = [...wk.entries()].sort((a, b) => a[0] - b[0]).map(([k, xs]) => ({ k, n: m === 'dd' ? null : xs.length,
    v: m === 'dd' ? Math.min(...xs.map((p) => p.v)) : kpiValue(m, xs) }));
  if (series.length < 2 && !weeks.length) return tooFew(box, 'Zu wenige Trades in diesem Zeitraum.');
  const cur = m === 'dd' ? series[series.length - 1]?.v : kpiValue(m, tr);
  box.innerHTML = `<div class="kpihead"><span class="lbl">${m === 'dd' ? 'Jetzt' : `Im Zeitraum (${tr.length} Trades)`}</span>
      <b class="mono ${m === 'hold' ? '' : K.good(cur ?? 0) ? 'up' : 'down'}">${kpiFmt(m, cur)}</b></div>
    <p class="q">${K.q}</p>
    <h3 class="psub">Verlauf ${m === 'dd' ? '' : `· gleitend über die letzten ${N} ${m === 'avgwin' ? 'Gewinn-' : m === 'avgloss' ? 'Verlust-' : ''}Trades`}</h3>
    <div id="kpiline"></div><h3 class="psub">Je Woche</h3><div id="kpibars"></div><div class="card tight" id="kpitab" style="margin-top:8px"></div>`;
  const fmtV = (v) => kpiFmt(m, v);
  // --- Linie mit Finger-Anzeige
  const lb = box.querySelector('#kpiline');
  if (series.length >= 2) {
    const { svg, say } = chartShell(lb, 170, `${K.t} im Verlauf`);
    const vs = series.map((p) => Math.min(p.v, m === 'pf' ? 5 : p.v));
    let lo = Math.min(...vs, K.ref ?? Infinity), hi = Math.max(...vs, K.ref ?? -Infinity);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const X0 = 40, X1 = 352, Y0 = 8, Y1 = 146, n = series.length;
    const x = (i) => X0 + i / (n - 1) * (X1 - X0), y = (v) => Y0 + (1 - (Math.min(v, m === 'pf' ? 5 : v) - lo) / (hi - lo)) * (Y1 - Y0);
    niceTicks(lo, hi, 3).forEach((v) => { svgEl('line', { x1: X0, x2: X1, y1: y(v), y2: y(v), class: 'grid' }, svg); svgText(svg, X0 - 5, y(v) + 3, m === 'hold' ? holdFmt(v) : nf(v, m === 'pf' ? 1 : 0), 'end'); });
    if (K.ref != null && K.ref >= lo && K.ref <= hi) svgEl('line', { x1: X0, x2: X1, y1: y(K.ref), y2: y(K.ref), class: 'zero' }, svg);
    const col = cssVar(m === 'avgloss' || m === 'dd' ? '--down' : m === 'hold' || m === 'avgwin' ? (m === 'avgwin' ? '--up' : '--accent') : '--accent');
    const d = series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');
    if (m === 'dd') svgEl('path', { d: `${d} L${X1} ${y(0)} L${X0} ${y(0)} Z`, fill: col, 'fill-opacity': 0.15 }, svg);
    svgEl('path', { d, fill: 'none', stroke: col, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
    svgEl('circle', { cx: X1, cy: y(series[n - 1].v), r: 3.5, fill: col }, svg);
    svgText(svg, X0, 164, dayStr(series[0].t)); svgText(svg, (X0 + X1) / 2, 164, dayStr(series[Math.floor(n / 2)].t), 'middle'); svgText(svg, X1, 164, 'heute', 'end');
    const vl = svgEl('line', { y1: Y0, y2: Y1, class: 'cursor', visibility: 'hidden' }, svg);
    const dot = svgEl('circle', { r: 4.5, class: 'cursordot', visibility: 'hidden' }, svg);
    const rest = () => say(`<span>${K.t} ${m === 'dd' ? 'im Verlauf' : 'gleitend'} · aktuell <b>${fmtV(series[n - 1].v)}</b></span><span>Finger über die Linie zeigt den Wert an jedem Tag.</span>`);
    rest();
    scrubX(svg, n, X0, X1, (i) => {
      vl.setAttribute('x1', x(i)); vl.setAttribute('x2', x(i)); vl.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(series[i].v)); dot.setAttribute('visibility', 'visible');
      say(`<span>${timeStr(series[i].t)}</span><span>${K.t}: <b>${fmtV(series[i].v)}</b>${m === 'dd' ? '' : ` (letzte ${N} Trades bis hier)`}</span>`);
    }, () => { vl.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); rest(); });
  } else lb.innerHTML = '<div class="empty">Zu wenige Trades für einen Verlauf.</div>';
  // --- Balken je Woche
  const bb = box.querySelector('#kpibars'), wv = weeks.filter((w) => w.v != null);
  if (wv.length) {
    const svg = svgEl('svg', { class: 'viz', viewBox: '0 0 360 120', role: 'img', 'aria-label': `${K.t} je Woche` });
    bb.appendChild(svg);
    const vals = wv.map((w) => Math.min(w.v, m === 'pf' ? 5 : w.v)), base = K.ref != null && m !== 'dd' ? K.ref : 0;
    const lo = Math.min(0, base, ...vals), hi = Math.max(0, base, ...vals) || 1;
    const X0 = 8, X1 = 352, Y0 = 6, Y1 = 98, bw = (X1 - X0) / wv.length;
    const y = (v) => Y0 + (1 - (v - lo) / (hi - lo || 1)) * (Y1 - Y0);
    svgEl('line', { x1: X0, x2: X1, y1: y(base), y2: y(base), class: 'zero' }, svg);
    wv.forEach((w, i) => {
      const v = Math.min(w.v, m === 'pf' ? 5 : w.v), good = K.good(w.v);
      svgEl('rect', { x: X0 + i * bw + bw * 0.15, width: Math.max(2, bw * 0.7), y: Math.min(y(v), y(base)), height: Math.max(1.5, Math.abs(y(v) - y(base))),
        rx: 2, fill: cssVar(m === 'hold' ? '--accent' : good ? '--up' : '--down') }, svg);
    });
    svgText(svg, X0, 116, `KW ${isoWeek(wv[0].k)}`); svgText(svg, X1, 116, `KW ${isoWeek(wv[wv.length - 1].k)}`, 'end');
    if (K.ref != null && m !== 'dd') svgText(svg, X1, y(base) - 3, `${m === 'win' ? '50 %' : '1,0'}`, 'end');
  } else bb.innerHTML = '<div class="empty">Keine Wochenwerte.</div>';
  // --- Tabelle je Woche (neueste zuerst)
  const rows = weeks.slice().reverse().map((w) => `<div class="li"><span style="width:96px">KW ${isoWeek(w.k)} · ${dayStr(w.k)}</span>
    <span class="grow muted">${w.n != null ? `${w.n} Trade${w.n === 1 ? '' : 's'}` : 'tiefster Stand'}</span>
    <b class="mono ${w.v == null ? 'muted' : m === 'hold' ? '' : K.good(w.v) ? 'up' : 'down'}">${fmtV(w.v)}</b></div>`);
  box.querySelector('#kpitab').innerHTML = rows.length ? moreList(rows, 6) : '<div class="empty">Keine Wochen.</div>';
}

// ------------------------------------------------------------------ Botbarometer (Server: /api/barometer)
// Wie ein Wetter-Barometer: Zeiger = Bewertung jetzt (0-100), gestrichelter Schleppzeiger = vor 7 Tagen.
// Jeder im Cockpit eingeschaltete Bot wird automatisch bewertet -- auch neue, ohne Aenderung am Cockpit.
const BARO_SEG = [[0, 20, '--down', 0.9], [20, 40, '--down', 0.45], [40, 60, '--warn', 0.7], [60, 80, '--up', 0.45], [80, 100, '--up', 0.9]];
const baroVar = (s) => (s >= 60 ? '--up' : s >= 40 ? '--warn' : '--down');
function baroTrend(cur, prev) {
  const d = cur - prev;
  return d >= 3 ? { a: '↗', t: 'steigt', c: 'up', d } : d <= -3 ? { a: '↘', t: 'fällt', c: 'down', d } : { a: '→', t: 'gleichbleibend', c: 'muted', d };
}
// mkt: oeffentlicher Fear & Greed Index (BTC-Stimmung) als oranger Zeiger auf derselben Skala
function gaugeSvg(score, prev, label, mkt) {
  const cx = 100, cy = 100, r = 84;
  const P = (s, rr) => { const a = Math.PI * (1 - Math.max(0, Math.min(100, s)) / 100); return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]; };
  const f = (v) => v.toFixed(1);
  const arc = (a, b, rr) => { const [x0, y0] = P(a, rr), [x1, y1] = P(b, rr); return `M${f(x0)} ${f(y0)} A${rr} ${rr} 0 0 1 ${f(x1)} ${f(y1)}`; };
  let s = BARO_SEG.map(([a, b, c, o]) => `<path d="${arc(a + 0.8, b - 0.8, r)}" stroke="var(${c})" stroke-opacity="${o}" stroke-width="12" fill="none"/>`).join('');
  for (let v = 0; v <= 100; v += 10) {
    const [x0, y0] = P(v, r - 14), [x1, y1] = P(v, r - (v % 50 ? 18 : 22));
    s += `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke="var(--dim)" stroke-width="${v % 50 ? 1 : 1.6}"/>`;
  }
  if (prev != null) { const [px, py] = P(prev, r - 8); s += `<line x1="${cx}" y1="${cy}" x2="${f(px)}" y2="${f(py)}" stroke="var(--muted)" stroke-width="1.6" stroke-dasharray="3 3"/>`; }
  if (mkt) {
    const [mx, my] = P(mkt.score, r - 26);
    s += `<line x1="${cx}" y1="${cy}" x2="${f(mx)}" y2="${f(my)}" stroke="var(--btc)" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="${f(mx)}" cy="${f(my)}" r="4.5" fill="var(--btc)"/>`;
  }
  const [nx, ny] = P(score, r - 20);
  s += `<line x1="${cx}" y1="${cy}" x2="${f(nx)}" y2="${f(ny)}" stroke="var(--text)" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="7" fill="var(--text)"/><circle cx="${cx}" cy="${cy}" r="3" fill="var(${baroVar(score)})"/>
    <text x="10" y="116" class="bl">Sturm</text><text x="190" y="116" class="bl" text-anchor="end">Sehr schön</text>`;
  const al = mkt ? `${label} · BTC-Stimmung ${mkt.label} ${mkt.score}` : label;
  return `<svg class="gauge" viewBox="0 0 200 120" role="img" aria-label="${esc(al)}">${s}</svg>`;
}
// Bewertung der letzten 30 Tage, feste Skala 0-100 mit Mittellinie 50; mh = BTC-Stimmung als orange Linie
function baroSpark(hist, mh) {
  const v = (hist || []).filter((x) => x != null);
  if (v.length < 3) return '';
  const y = (x) => (22 - x / 100 * 20).toFixed(1);
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${(1 + i / (v.length - 1) * 58).toFixed(1)} ${y(x)}`).join(' ');
  const col = `var(${baroVar(v[v.length - 1])})`;
  const m = (mh || []).filter((x) => x != null);
  const md = m.length >= 3 ? m.map((x, i) => `${i ? 'L' : 'M'}${(1 + i / (m.length - 1) * 58).toFixed(1)} ${y(x)}`).join(' ') : '';
  return `<svg viewBox="0 0 60 24" class="bspark" role="img" aria-label="Bewertung 30 Tage"><line x1="0" x2="60" y1="12" y2="12" stroke="var(--line)" stroke-dasharray="2 2"/>
    ${md ? `<path d="${md}" fill="none" stroke="var(--btc)" stroke-width="1.2" stroke-opacity="0.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ''}
    <path d="${d}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="59" cy="${y(v[v.length - 1])}" r="2" fill="${col}"/></svg>`;
}
// Zeile "BTC-Stimmung" unter dem Bot-Wert (Legende fuer den orangen Zeiger)
function mktLine(m) {
  if (!m) return '';
  const tr = baroTrend(m.score, m.prev);
  return `<span class="lbl"><i class="lg" style="background:var(--btc)"></i>BTC <b style="color:var(--btc)">${esc(m.label)} ${m.score}</b> <span class="${tr.c}">${tr.a}</span></span>`;
}
// Netto-Ausrichtung aller Echtgeld-Positionen (gemeinsame Konten einmal). Nur Info: am 20.11. praereg. geprueft,
// sie sagt die BTC-Richtung nicht voraus (Treffer 47-49 %, p 0,67/0,85) -- zeigt, wie einseitig alle Konten stehen.
function netLine() {
  let L = 0, S = 0;
  allPositions().forEach((p) => { const n = Math.abs(p.notional || 0); if (p.side === 'short') S += n; else L += n; });
  const g = L + S;
  if (!g) return '<span class="lbl">Bots netto: keine offene Position</span>';
  const lp = Math.round(L / g * 100), bal = Math.abs(L - S) / g < 0.2;
  const txt = bal ? `ausgeglichen <small>(${lp} % long)</small>` : L > S ? `<b class="up">${lp} % long</b>` : `<b class="down">${100 - lp} % short</b>`;
  return `<div class="netl"><span class="lbl">Bots netto: ${txt} · ${nf(g, 0)} USDT offen · nur Info</span>
    <div class="lsbar" aria-hidden="true">${L ? `<i style="flex:${L};background:var(--up)"></i>` : ''}${S ? `<i style="flex:${S};background:var(--down)"></i>` : ''}</div></div>`;
}
// Kompakte Karte fuer die Uebersicht
function drawBaroCard(box, d) {
  const e = d.echt, p = d.papier;
  if (!e && !p) { box.innerHTML = ''; return; }
  const main = e || p, tr = baroTrend(main.score, main.prev);
  if (d.vorlaeufig) delete apiCache['/api/barometer'];   // Server startet gerade: beim naechsten Aufruf neu holen
  box.innerHTML = `<a class="card barocard" href="#/barometer" aria-label="Botbarometer öffnen">
    <div class="row2"><b>Botbarometer</b><span class="muted">${d.vorlaeufig ? 'Server startet, vorläufig ›' : `${d.bots.length} Bots bewertet ›`}</span></div>
    <div class="barorow">${gaugeSvg(main.score, main.prev, `Botbarometer ${main.label}`, d.markt)}
      <div class="barot"><span class="lbl">${d.markt ? '<i class="lg" style="background:var(--text)"></i>' : ''}${e ? 'Bots Echtgeld' : 'Bots Papier'}</span><b style="color:var(${baroVar(main.score)})">${esc(main.label)}</b>
        <span class="mono">${nf(main.score, 0)} / 100</span><span class="${tr.c}">${tr.a} ${tr.t} <small class="muted">(vor 7 T ${nf(main.prev, 0)})</small></span>
        ${e && p ? `<span class="lbl">Papier: <b style="color:var(${baroVar(p.score)})">${esc(p.label)}</b> ${nf(p.score, 0)}</span>` : ''}
        ${mktLine(d.markt)}</div></div>${netLine()}</a>`;
}
// Ganze Seite: Gesamtzeiger, je Bot Bewertung, Tendenz, Gewicht, Empfehlung; antippen = Bausteine
const baroOpen = new Set();
// Bots im Verhaeltnis zur Marktstimmung: schlechte Bot-Werte bei Angst im Markt sind anders zu lesen als bei Gier
function mktCompare(bots, mkt) {
  const diff = bots - mkt;
  return Math.abs(diff) < 10 ? `Die Bots stehen etwa so wie die Marktstimmung (${nf(bots, 0)} zu ${mkt}).`
    : diff > 0 ? `Die Bots stehen <b class="up">${nf(diff, 0)} Punkte besser</b> als die Marktstimmung (${nf(bots, 0)} zu ${mkt}).`
      : `Die Bots stehen <b class="down">${nf(-diff, 0)} Punkte schlechter</b> als die Marktstimmung (${nf(bots, 0)} zu ${mkt}).`;
}
function drawBarometer(box, d) {
  const sec = (title, sub, tot, list) => {
    if (!list.length) return '';
    const tr = tot ? baroTrend(tot.score, tot.prev) : null;
    return `<h2>${title} <small>${sub}</small></h2>
    ${tot ? `<div class="card"><div class="barorow big">${gaugeSvg(tot.score, tot.prev, `${title}: ${tot.label}`, d.markt)}
      <div class="barot">${d.markt ? '<span class="lbl"><i class="lg" style="background:var(--text)"></i>Bots</span>' : ''}<b style="color:var(${baroVar(tot.score)})">${esc(tot.label)}</b><span class="mono">${nf(tot.score, 0)} / 100</span>
      <span class="${tr.c}">${tr.a} ${tr.t} <small class="muted">vor 7 T ${nf(tot.prev, 0)}</small></span>${mktLine(d.markt)}
      <span class="bsp">${baroSpark(tot.hist, d.markt && d.markt.hist)}</span></div></div>
      ${d.markt ? `<div class="lbl">${mktCompare(tot.score, d.markt.score)}</div>` : ''}</div>` : ''}
    <div class="card tight">${list.map(baroRow).join('')}</div>`;
  };
  const echt = d.bots.filter((b) => !b.paper), paper = d.bots.filter((b) => b.paper);
  if (d.vorlaeufig) delete apiCache['/api/barometer'];
  const inact = (d.inactive || []).filter((x) => x.running), unr = d.unrated || [];
  box.innerHTML = (d.vorlaeufig ? '<div class="hint"><span class="grow">Der Server ist gerade gestartet und hat die Konten noch nicht abgefragt. Werte sind vorläufig, in etwa einer Minute neu laden.</span></div>' : '')
    + (d.bots.length ? '' : '<div class="card"><div class="empty">Keine eingeschalteten Bots mit Daten.</div></div>')
    + sec('Echtgeld', 'Gewicht = Kapital × Vertrauen', d.echt, echt)
    + sec('Papier', 'Gewicht = Vertrauen · zählt nicht zum Echtgeld', d.papier, paper)
    + (unr.length ? `<div class="hint"><span class="grow">Eingeschaltet, aber ohne Kontodaten (kein API-Schlüssel oder noch kein Papierkonto): ${unr.map(esc).join(', ')}</span></div>` : '')
    + (inact.length ? `<a class="hint" href="#/system"><span class="grow">Läuft, aber im Cockpit ausgeschaltet und daher nicht bewertet: ${inact.map((x) => esc(x.name)).join(', ')}</span><b>einschalten ›</b></a>` : '')
    + `<h2>So rechnet das Barometer</h2><div class="card"><div class="q" style="display:block">
      Jeder im Cockpit eingeschaltete Bot (Echtgeld und Papier) wird aus seinen eigenen Daten bewertet: geschlossene Trades, Kontoverlauf (Ein- und Auszahlungen herausgerechnet), Laufstatus, Alarme und Live-gegen-Backtest-Bericht. Einen neuen Bot bewertet es automatisch mit, sobald du ihn unter System einschaltest. Am Cockpit selbst muss dafür nichts geändert werden.<br><br>
      <b>Leistung</b> (stufenlos, je 0–100): Ertrag in 30 Tagen (${d.weights.ertrag} %) · Kante = t-Wert der Trades in 90 Tagen, also echte Kante oder Zufall (${d.weights.edge} %) · Risiko = tiefster Rückgang in 90 Tagen (${d.weights.risiko} %) · Kosten = Gebühren und Funding im Verhältnis zum Kursgewinn (${d.weights.kosten} %).<br>
      <b>Vertrauen</b> wächst mit der Zahl der Trades und dem Alter der Daten. Bei wenig Daten wird die Leistung zur Mitte (50) gezogen. Ein neuer Bot steht deshalb zuerst auf „Veränderlich“.<br>
      <b>Gesundheit</b> gibt keine Pluspunkte, sie zieht nur ab: wenn der Bot steht, bei kritischen Alarmen oder wenn Live ≠ Backtest (bis −${nf(d.health_penalty * 100, 0)}). Ein stehender Bot zeigt höchstens 35.<br>
      <b>Oranger Zeiger</b> = öffentlicher Crypto Fear &amp; Greed Index (alternative.me), die Stimmung am Krypto-Markt, vor allem BTC. Er hat dieselbe Skala: 0–24 Extreme Angst, 25–49 Angst, 50 Neutral, 51–74 Gier, ab 75 Extreme Gier. Er fließt nicht in die Bewertung ein und dient nur zum Vergleich: Stehen die Bots schlechter als der Markt, oder ist einfach der ganze Markt schlecht? Neu einmal am Tag, im Verlauf als orange Linie.<br>
      <b>Bots netto</b> (Karte in der Übersicht) = wie viel aller offenen Echtgeld-Positionen long bzw. short ist. Nur zur Info: Am 20.11. geprüft, sagt sie die BTC-Richtung nicht voraus (Treffer 47–49 %, Zufall). Sie zeigt aber, wie einseitig alle Konten gerade stehen.<br>
      <b>Gesamtzeiger</b> = Mittel der Bots, gewichtet mit Kapital × Vertrauen. Der gestrichelte Zeiger zeigt den Stand vor 7 Tagen, wie der Schleppzeiger an einem echten Barometer.<br>
      Skala: unter 20 Sturm · 20–40 Regen · 40–60 Veränderlich · 60–80 Schön · ab 80 Sehr schön. Wird alle 5 Minuten neu berechnet, zuletzt ${timeStr(d.ts * 1000)}.</div></div>`;
  box.querySelectorAll('.brow').forEach((row) => {
    const t = (e) => {
      if (e && e.target.closest('a')) return;
      const n = row.dataset.bot; baroOpen.has(n) ? baroOpen.delete(n) : baroOpen.add(n); drawBarometer(box, d);
    };
    row.addEventListener('click', t);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t(); } });
  });
}
function baroRow(b) {
  const open = baroOpen.has(b.name), tr = baroTrend(b.score, b.prev), c = baroVar(b.score);
  const bar = (x) => (x.score == null ? '<div class="bbar"></div>' : `<div class="bbar"><i style="width:${x.score}%;background:var(${baroVar(x.score)})"></i></div>`);
  return `<div class="brow" role="button" tabindex="0" data-bot="${esc(b.name)}" aria-expanded="${open}" style="--bc:${botColor(b.name)}">
    <span class="bsc mono" style="color:var(${c});background:color-mix(in srgb, var(${c}) 16%, transparent)">${nf(b.score, 0)}</span>
    <div class="bt"><b>${esc(b.name)}${b.running ? '' : ' <span class="pill crit">steht</span>'}</b>
      <span><b style="color:var(${c})">${esc(b.label)}</b> · <span class="${tr.c}">${tr.a} ${tr.t}</span></span>
      <span class="muted">${esc(b.advice)} · Gewicht ${nf(b.w_pct, 0)} %</span></div>
    <span class="bsp">${baroSpark(b.hist)}</span><span class="muted">${open ? '▾' : '›'}</span>
    ${open ? `<div class="bdet">
      ${b.comp.map((x) => `<div class="bcomp"><span>${esc(x.name)}${x.w ? ` <small>${x.w} %</small>` : ''}</span>${bar(x)}<b class="mono">${x.score == null ? '—' : nf(x.score, 0)}</b><small>${esc(x.txt)}</small></div>`).join('')}
      <div>Vertrauen <b>${nf(b.conf * 100, 0)} %</b> · ${b.n} Trades in 90 Tagen · Daten seit ${nf(b.days, 0)} Tagen${b.pen > 0 ? ` · Gesundheit zieht <b class="down">−${nf(b.pen, 0)}</b> ab` : ''}</div>
      <div>Vor 7 Tagen ${nf(b.prev, 0)} → jetzt ${nf(b.score, 0)} (<span class="${tr.c}">${signed(tr.d, 0)}</span>)${b.shared_with.length ? ` · teilt das Konto mit ${b.shared_with.map(esc).join(', ')}` : ''}</div>
      <a href="#/bot/${encodeURIComponent(b.name)}">Bot öffnen ›</a></div>` : ''}</div>`;
}

// ------------------------------------------------------------------ Geldfluss (Server: /api/flow) -- nur Lagebild
// ETF-Fluesse (Kapitalmarkt), Zwangsliquidationen Long/Short, Futures-Geld (Open Interest BTC). Am 23.10. als Signal
// geprueft (ETF -> BTC Folgetag: nichts), daher nur zur Einordnung.
const usd = (v, sign = true) => {
  const a = Math.abs(v || 0), s = !sign ? '' : v < 0 ? '−' : '+';
  return (s + (a >= 1e9 ? `${nf(a / 1e9, 2)} Mrd. $` : `${nf(a / 1e6, a >= 1e8 ? 0 : 1)} Mio. $`)).replace(/ /g, '\u00a0');   // Betrag nie umbrechen
};
function flowStats(d) {
  const etf = d.etf || [], last = etf[etf.length - 1];
  const e7 = etf.slice(-7).reduce((s, x) => s + (x.v || 0), 0);
  let streak = 0;
  if (last) for (let i = etf.length - 1; i >= 0 && Math.sign(etf[i].v || 0) === Math.sign(last.v || 0); i--) streak++;
  const L = d.liq?.long || 0, S = d.liq?.short || 0;
  const oi = d.oi || [], oiP = oi.length > 1 ? (oi[oi.length - 1] / oi[0] - 1) * 100 : null;
  const ls = d.ls || [], btc = d.btc || [];
  // Lage: zeigen ETF (7 T), Liquidationen und Futures-Geld in dieselbe Richtung?
  const sc = (last ? Math.sign(e7) : 0) + (L + S ? Math.sign(S - L) : 0) + (oiP == null ? 0 : Math.sign(oiP));
  const lage = sc <= -2 ? { c: 'down', a: '↘', t: 'Abfluss: Kapital verlässt den Markt, Longs werden ausgespült' }
    : sc >= 2 ? { c: 'up', a: '↗', t: 'Zufluss: Kapital kommt rein, Shorts werden ausgespült' }
      : { c: 'warn', a: '→', t: 'Gemischt: kein klarer Geldfluss' };
  return { etf, last, e7, streak, L, S, oi, oiP, ls, btc, lage };
}
const flowSplit = (L, S) => (L + S ? `<div class="fsplit" aria-hidden="true"><i style="flex:${L || 0.0001};background:var(--down)"></i><i style="flex:${S || 0.0001};background:var(--up)"></i></div>` : '');
function flowLage(f) {
  return `<div class="flage ${f.lage.c}"><span class="ar">${f.lage.a}</span>${esc(f.lage.t)}</div>`;
}
// Kompakte Karte fuer die Uebersicht
function drawFlowCard(box, d) {
  if (!d || (!d.etf && !d.liq && !d.oi)) { box.innerHTML = d?.laedt ? `<div class="card">${SKEL}</div>` : ''; return; }
  const f = flowStats(d), b0 = f.btc[0], b1 = f.btc[f.btc.length - 1], ls0 = f.ls[0] * 100, ls1 = f.ls[f.ls.length - 1] * 100;
  const h = d.liq?.stunden || 24;
  box.innerHTML = `<a class="card barocard" href="#/geldfluss" aria-label="Geldfluss öffnen">
    <div class="row2"><b>Geldfluss</b><span class="muted">${b1 ? `BTC ${nf(b1, 0)} $ <span class="${cls(b1 - b0)}">(${signed((b1 / b0 - 1) * 100, 1)} %)</span>` : ''} ›</span></div>
    ${flowLage(f)}
    <div class="flow">
      ${f.last ? `<span class="k">ETF ${f.last.d.slice(8, 10)}.${f.last.d.slice(5, 7)}.</span><span><b class="fbig ${cls(f.last.v)}">${usd(f.last.v)}</b>
        <span class="muted">· 7 T ${usd(f.e7)} · ${f.streak} Tag${f.streak > 1 ? 'e' : ''} ${f.last.v < 0 ? 'Abfluss' : 'Zufluss'} in Folge</span></span>` : ''}
      ${d.liq ? `<span class="k">Liquidiert ${h} h</span><span>Longs <b class="down">${usd(f.L, false)}</b> ↔ Shorts <b class="up">${usd(f.S, false)}</b>${flowSplit(f.L, f.S)}</span>` : ''}
      ${f.oiP != null ? `<span class="k">Futures 24 h</span><span>Geld <b class="${cls(f.oiP)}">${signed(f.oiP, 1)} %</b> <span class="muted">(${usd(f.oi[f.oi.length - 1] - f.oi[0])})</span>
        ${f.ls.length ? ` · Konten long <b>${nf(ls1, 0)} %</b> <span class="muted">(${signed(ls1 - ls0, 0)} Pp)</span>` : ''}</span>` : ''}
    </div>
    <span class="lbl">Nur Lagebild – als Kaufsignal geprüft: kein Vorteil.</span></a>`;
}
// Ganze Seite: ETF-Balken 30 Tage, Liquidationen im Zeitverlauf, Futures-Geld gegen BTC-Kurs
function drawFlowPage(box, d) {
  if (!d || (!d.etf && !d.liq && !d.oi)) { box.innerHTML = d?.laedt ? `<div class="card">${SKEL}<span class="lbl">Daten werden geholt …</span></div>` : '<div class="card"><div class="empty">Keine Daten erreichbar.</div></div>'; return; }
  const f = flowStats(d), parts = [];
  parts.push(flowLage(f));
  if (f.etf.length) {
    const mx = Math.max(...f.etf.map((x) => Math.abs(x.v || 0)), 1), n = f.etf.length, bw = 352 / n, H = 90, y0 = H / 2;
    const bars = f.etf.map((x, i) => { const v = x.v || 0, hh = Math.abs(v) / mx * (y0 - 3);
      return `<rect x="${(4 + i * bw + bw * 0.15).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" y="${(v >= 0 ? y0 - hh : y0).toFixed(1)}" height="${Math.max(1, hh).toFixed(1)}" rx="1.5" fill="var(${v >= 0 ? '--up' : '--down'})"><title>${x.d}: ${usd(v)}</title></rect>`; }).join('');
    const d0 = f.etf[0].d, d1 = f.last.d, tot = f.etf.reduce((s, x) => s + (x.v || 0), 0);
    parts.push(`<div class="card"><div class="row2"><b>US-Spot-BTC-ETFs</b><span class="muted">${d.etf_assets ? `Bestand ${usd(d.etf_assets, false)}` : ''}</span></div>
      <svg class="viz" viewBox="0 0 360 ${H + 14}" role="img" aria-label="ETF-Flüsse 30 Tage">${bars}<line x1="4" x2="356" y1="${y0}" y2="${y0}" stroke="var(--line)"/>
      <text x="4" y="${H + 12}">${d0.slice(8, 10)}.${d0.slice(5, 7)}.</text><text x="356" y="${H + 12}" text-anchor="end">${d1.slice(8, 10)}.${d1.slice(5, 7)}.</text></svg>
      <span class="lbl">Letzter Tag <b class="${cls(f.last.v)}">${usd(f.last.v)}</b> · 7 Tage <b class="${cls(f.e7)}">${usd(f.e7)}</b> · 30 Tage <b class="${cls(tot)}">${usd(tot)}</b>.
        Grün = Geld fließt in BTC-ETFs, rot = Geld wird abgezogen. Neu einmal täglich nach US-Börsenschluss (Quelle tftc.io / SoSoValue).</span></div>`);
  }
  if (d.liq) {
    const q = d.liq, nb = q.bins.length, mx = Math.max(...q.bins.map((b) => Math.max(b[0], b[1])), 1), H = 90, y0 = H / 2, bw = 352 / nb;
    const bars = q.bins.map((b, i) => { const hl = b[0] / mx * (y0 - 4), hs = b[1] / mx * (y0 - 4), x = (4 + i * bw + bw * 0.15).toFixed(1), w = (bw * 0.7).toFixed(1);
      return `<rect x="${x}" width="${w}" y="${y0}" height="${Math.max(0.5, hl).toFixed(1)}" rx="1.5" fill="var(--down)"/><rect x="${x}" width="${w}" y="${(y0 - hs).toFixed(1)}" height="${Math.max(0.5, hs).toFixed(1)}" rx="1.5" fill="var(--up)"/>`; }).join('');
    parts.push(`<div class="card"><div class="row2"><b>Zwangsliquidationen</b><span class="muted">letzte ${q.stunden} h · ${esc(q.quelle)}</span></div>
      <div class="row2"><span>Longs gekillt <b class="down mono">${usd(f.L, false)}</b></span><span>Shorts gekillt <b class="up mono">${usd(f.S, false)}</b></span></div>
      ${flowSplit(f.L, f.S)}
      <svg class="viz" viewBox="0 0 360 ${H + 14}" role="img" aria-label="Liquidationen im Zeitverlauf">${bars}<line x1="4" x2="356" y1="${y0}" y2="${y0}" stroke="var(--line)"/>
        <text x="6" y="11">▲ Shorts gekillt</text><text x="6" y="${H - 2}">▼ Longs gekillt</text><text x="4" y="${H + 12}">vor ${q.stunden} h</text><text x="356" y="${H + 12}" text-anchor="end">jetzt</text></svg>
      <span class="lbl">${(q.coins || []).map((c) => `${esc(c.c)}: Longs ${usd(c.long, false)} · Shorts ${usd(c.short, false)}`).join('<br>')}
        ${q.stunden === 1 ? '<br>Der evobot-Rekorder läuft hier nicht – Ersatz: OKX, letzte Stunde.' : '<br>Binance sendet höchstens eine Liquidation je Coin und Sekunde – echte Summen sind eher höher.'}</span></div>`);
  }
  if (f.oi.length > 1) {
    const H = 80, n = f.oi.length, lo = Math.min(...f.oi), hi = Math.max(...f.oi), blo = Math.min(...f.btc), bhi = Math.max(...f.btc);
    const x = (i, m) => (4 + i / (m - 1) * 352).toFixed(1), y = (v, a, b) => (6 + (1 - (v - a) / (b - a || 1)) * (H - 12)).toFixed(1);
    const ls0 = f.ls[0] * 100, ls1 = f.ls[f.ls.length - 1] * 100;
    parts.push(`<div class="card"><div class="row2"><b>Futures-Geld (Open Interest BTC)</b><span class="muted">24 h · Binance</span></div>
      <svg class="viz" viewBox="0 0 360 ${H + 14}" role="img" aria-label="Open Interest und BTC-Kurs">
        ${f.btc.length > 1 ? `<path d="${f.btc.map((v, i) => `${i ? 'L' : 'M'}${x(i, f.btc.length)} ${y(v, blo, bhi)}`).join(' ')}" fill="none" stroke="var(--btc)" stroke-width="1.4" stroke-dasharray="3 2"/>` : ''}
        <path d="${f.oi.map((v, i) => `${i ? 'L' : 'M'}${x(i, n)} ${y(v, lo, hi)}`).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="1.8"/>
        <text x="4" y="${H + 12}">vor 24 h</text><text x="356" y="${H + 12}" text-anchor="end">jetzt</text>
        <text x="356" y="11" text-anchor="end" style="fill:var(--accent)">Futures-Geld</text><text x="356" y="23" text-anchor="end" style="fill:var(--btc)">BTC-Kurs</text></svg>
      <span class="lbl">Offene Futures-Positionen <b class="${cls(f.oiP)}">${signed(f.oiP, 1)} %</b> (${usd(f.oi[0], false)} → ${usd(f.oi[n - 1], false)}):
        ${f.oiP < 0 ? 'Geld verlässt den Futures-Markt (Positionen werden geschlossen oder liquidiert).' : 'neues Geld kommt in den Futures-Markt.'}
        ${f.ls.length ? `Anteil der Konten long: ${nf(ls0, 0)} % → <b>${nf(ls1, 0)} %</b>${ls1 > ls0 + 1 && f.oiP < 0 ? ' – die Masse kauft den Rückgang.' : ''}` : ''}</span></div>`);
  }
  parts.push(`<div class="card"><div class="q" style="display:block">Nur Lagebild, kein Signal: ETF-Zuflüsse sagten den BTC-Kurs des Folgetags nicht voraus (geprüft 23.10.), Liquidationen und Futures-Geld ebenso nicht.
    Die Lage-Zeile wird rot bzw. grün, wenn ETF (7 Tage), Liquidationen und Futures-Geld in dieselbe Richtung zeigen. Stand ${timeStr(d.ts * 1000)}, neu alle 5 Minuten.</div></div>`);
  box.innerHTML = parts.join('');
}

// ------------------------------------------------------------------ Gewinn-Anzeige (Server: /api/gesamt)
// Verdienen die Bots zusammen Geld? Echtgeld-Bots zaehlen immer (abwaehlbar), Papier-Bots nur, wenn gewaehlt.
// Summe = realisiert im Zeitraum (Kontoauszug, ohne Ein-/Auszahlungen) + offen jetzt. Zeiger = t-Wert der Tage.
const gVar = (u) => (u.richtung > 0 ? '--up' : u.richtung < 0 ? '--down' : '--muted');
const G_SEG = [[-3, -2, '--down', 0.9], [-2, -1, '--down', 0.45], [-1, 1, '--dim', 0.55], [1, 2, '--up', 0.45], [2, 3, '--up', 0.9]];
function gZeiger(u) {
  const x = (v) => (v + 3) / 6 * 100;
  const t = u.t == null ? null : Math.max(-3, Math.min(3, u.t));
  return `<div class="gz" role="img" aria-label="Zeiger: ${u.t == null ? 'noch kein Wert' : `t ${nf(u.t, 1)}`}, ${esc(u.sicher_text)}">
    <div class="gzb">${G_SEG.map(([a, b, c, o]) => `<i style="left:${x(a)}%;width:${x(b) - x(a)}%;background:var(${c});opacity:${o}"></i>`).join('')}</div>
    ${t == null ? '' : `<b class="gzn" style="left:${x(t).toFixed(1)}%"></b>`}
    <div class="gzl"><span>verlieren<br>deutlich</span><span>kann Zufall sein</span><span>verdienen<br>deutlich</span></div></div>`;
}
// Simulation (heutige Bots ab 01.01., Server: data/sim_2026.json): reicht der Zeitraum in den simulierten Teil?
const gSimBis = (d) => (d.sim && d.since < d.sim.bis ? d.sim.bis : null);
// Umschaltpunkt ist 00:00 UTC: letzter simulierter Tag = UTC-Tag davor, erster echter = UTC-Tag des Punkts
const gSimDatum = (bis) => new Date((bis - 1) * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const gSimAb = (bis) => new Date(bis * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const gSimPill = (d) => (gSimBis(d) ? `<span class="pill sim" title="bis ${gSimDatum(d.sim.bis)} simuliert, danach echte Kontodaten">bis ${gSimDatum(d.sim.bis)} simuliert · Start ${nf(d.sim.start, 0)} USDT je Bot</span>` : '');
function gWer(d) {
  const n = d.konten.filter((z) => z.zaehlt), np = n.filter((z) => z.paper).length;
  return `${n.length - np} Echtgeld${np ? ` + ${np} Papier` : ''}`;
}
// Kompakte Karte fuer die Uebersicht: Urteil, Summe, Zeiger -- Zeitraum und Quelle wie auf der Seite.
// Keine Zeile heute/7/30 Tage: im Sim-Massstab wirkten diese Betraege wie echtes Geld.
function drawGesamtCard(box, d) {
  const u = d.urteil;
  if (d.vorlaeufig) Object.keys(apiCache).filter((k) => k.startsWith('/api/gesamt')).forEach((k) => delete apiCache[k]);
  if (!d.konten.some((z) => z.zaehlt)) {
    box.innerHTML = `<a class="card gcard" href="#/gesamt"><div class="row2"><b>Gewinn-Anzeige</b><span class="muted">Bots wählen ›</span></div>
      <div class="empty">Kein Bot zählt gerade mit.</div></a>`;
    return;
  }
  box.innerHTML = `<a class="card gcard" href="#/gesamt" aria-label="Gewinn-Anzeige öffnen">
    <div class="row2"><b>Gewinn-Anzeige</b><span class="muted">${gWer(d)} ›</span></div>
    <div class="gsatz" style="color:var(${gVar(u)})">${esc(u.satz)}</div>${gSimPill(d)}
    <div class="gsum"><b class="mono ${cls(d.zusammen)}">${signed(d.zusammen)} USDT</b><span class="muted"> · ${esc(d.name)}${d.pct != null ? ` · ${signed(d.pct, 1)} %` : ''} · inkl. offen</span></div>
    ${gZeiger(u)}</a>`;
}
// Kurve "Gewinn seit Beginn des Zeitraums" mit Nulllinie: ueber null gruen, unter null rot; Finger zeigt Wert
function gKurve(box, pts, simBis) {
  if (!pts || pts.length < 2) { box.innerHTML = '<div class="empty">Noch zu wenig Daten für eine Kurve.</div>'; return; }
  const W = 320, H = 120, pad = 8;
  const vs = pts.map((p) => p.v);
  let lo = Math.min(0, ...vs), hi = Math.max(0, ...vs);
  if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }
  const x = (i) => i / (pts.length - 1) * W, y = (v) => pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');
  const y0 = y(0).toFixed(1), id = 'gk' + Math.random().toString(36).slice(2, 7);
  const area = `${line} L${W} ${y0} L0 ${y0} Z`;
  const lab = (t) => new Date(t * 1000).toLocaleString('de-DE', pts[pts.length - 1].t - pts[0].t <= 2 * 86400
    ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' });
  // Skala: oben, Null, unten -- Werte zu nah an der Null weglassen, damit nichts uebereinander steht
  const ax = [[hi, signed(hi, 0)], [0, '0'], [lo, signed(lo, 0)]].filter(([v], i) => i === 1 || Math.abs(y(v) - y(0)) > H * 0.14);
  const si = simBis ? pts.findIndex((p) => p.t >= simBis) : -1, simX = si > 0 ? x(si) : null;
  box.innerHTML = `<div class="chartwrap"><div class="yaxis" style="width:7ch" aria-hidden="true">
      ${ax.map(([v, l]) => `<span style="top:${(y(v) / H * 100).toFixed(1)}%">${l}</span>`).join('')}</div>
    <div class="scrub"><svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Gewinn im Zeitraum, zuletzt ${signed(vs[vs.length - 1])} USDT">
      <defs><clipPath id="${id}a"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${y0}" width="${W}" height="${H}"/></clipPath></defs>
      ${simX == null ? '' : `<rect x="0" y="0" width="${simX.toFixed(1)}" height="${H}" fill="var(--dim)" opacity="0.13"/>
      <line x1="${simX.toFixed(1)}" x2="${simX.toFixed(1)}" y1="0" y2="${H}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>`}
      <line x1="0" x2="${W}" y1="${y0}" y2="${y0}" stroke="var(--dim)" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>
      <path d="${area}" fill="var(--up)" fill-opacity="0.16" clip-path="url(#${id}a)"/><path d="${area}" fill="var(--down)" fill-opacity="0.16" clip-path="url(#${id}b)"/>
      <path d="${line}" fill="none" stroke="var(--up)" stroke-width="2" clip-path="url(#${id}a)" vector-effect="non-scaling-stroke"/>
      <path d="${line}" fill="none" stroke="var(--down)" stroke-width="2" clip-path="url(#${id}b)" vector-effect="non-scaling-stroke"/></svg>
      <i class="sline" hidden></i><i class="sdot" hidden></i></div></div>
    <div class="xaxis"><span>${lab(pts[0].t)}</span><span>${lab(pts[Math.floor(pts.length / 2)].t)}</span><span>jetzt</span></div>
    ${simX == null ? '' : `<div class="lbl gsimleg"><i></i>grau hinterlegt = simuliert (bis ${gSimDatum(simBis)}), danach echt</div>`}
    <div class="gtip lbl" aria-live="polite">Finger auf die Kurve: Stand zu diesem Zeitpunkt</div>`;
  const sc = box.querySelector('.scrub'), sl = sc.querySelector('.sline'), sd = sc.querySelector('.sdot'), tip = box.querySelector('.gtip');
  const pick = (ev) => {
    const r = sc.getBoundingClientRect(), cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(cx / r.width * (pts.length - 1)))), p = pts[i];
    sl.hidden = sd.hidden = false;
    sl.style.left = sd.style.left = `${x(i) / W * 100}%`; sd.style.top = `${y(p.v) / H * 100}%`;
    tip.innerHTML = `${new Date(p.t * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}: <b class="${cls(p.v)}">${signed(p.v)} USDT</b>${simBis && p.t < simBis ? ' · simuliert' : ''}`;
  };
  const leave = () => { sl.hidden = sd.hidden = true; };
  sc.addEventListener('pointermove', pick); sc.addEventListener('pointerdown', pick); sc.addEventListener('pointerleave', leave);
  sc.addEventListener('touchmove', (e) => { e.preventDefault(); pick(e); }, { passive: false });
}
// Tagesergebnisse als Balken um die Nulllinie (Antippen zeigt den Tag)
// Ab 120 Tagen werden die Balken zu duenn: dann Wochen (je 7 Tage ab dem ersten Tag des Zeitraums)
const gWochen = (tage) => (tage.length > 120 ? tage.reduce((o, d, i) => { if (i % 7 === 0) o.push({ t: d.t, v: 0, w: 1 }); o[o.length - 1].v += d.v; return o; }, []) : tage);
function gTage(box, tage, simBis) {
  if (!tage || tage.length < 2) { box.innerHTML = '<div class="empty">Ab zwei Tagen gibt es hier Tagesbalken.</div>'; return; }
  tage = gWochen(tage);
  const wo = !!tage[0].w;
  const W = 320, H = 90, m = Math.max(0.01, ...tage.map((d) => Math.abs(d.v))), bw = W / tage.length, mid = H / 2;
  const bars = tage.map((d, i) => {
    const h = Math.max(1, Math.abs(d.v) / m * (mid - 4));
    return `<rect x="${(i * bw + Math.min(1, bw * 0.15)).toFixed(1)}" y="${(d.v >= 0 ? mid - h : mid).toFixed(1)}" width="${Math.max(0.8, bw - Math.min(2, bw * 0.3)).toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(2, bw / 4).toFixed(1)}" fill="var(${d.v > 0 ? '--up' : d.v < 0 ? '--down' : '--dim'})"${simBis && d.t < simBis ? ' opacity="0.45"' : ''}/>`;
  }).join('');
  const day = (t) => new Date(t * 1000).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  box.innerHTML = `<div class="scrub gbars"><svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Ergebnis je Tag, ${tage.length} Tage">
      <line x1="0" x2="${W}" y1="${mid}" y2="${mid}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>${bars}</svg><i class="sline" hidden></i></div>
    <div class="xaxis"><span>${day(tage[0].t)}</span><span>${wo ? 'beste/schlechteste Woche' : 'höchster Tag'} ±${nf(m)} USDT</span><span>heute</span></div>
    ${simBis && tage[0].t < simBis ? `<div class="lbl gsimleg"><i></i>blasse Balken = simuliert (bis ${gSimDatum(simBis)}), kräftige = echt</div>` : ''}
    <div class="gtip lbl" aria-live="polite">Antippen: Ergebnis ${wo ? 'der Woche' : 'des Tages'}</div>`;
  const sc = box.querySelector('.scrub'), sl = sc.querySelector('.sline'), tip = box.querySelector('.gtip');
  const pick = (ev) => {
    const r = sc.getBoundingClientRect(), cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    const i = Math.max(0, Math.min(tage.length - 1, Math.floor(cx / r.width * tage.length))), d = tage[i];
    sl.hidden = false; sl.style.left = `${(i + 0.5) / tage.length * 100}%`;
    tip.innerHTML = `${wo ? 'Woche ab ' : ''}${day(d.t)}${i === tage.length - 1 ? ' (läuft noch)' : ''}: <b class="${cls(d.v)}">${signed(d.v)} USDT</b>${simBis && d.t < simBis ? ' · simuliert' : ''}`;
  };
  sc.addEventListener('pointermove', pick); sc.addEventListener('pointerdown', pick);
  sc.addEventListener('pointerleave', () => { sl.hidden = true; });
}
function gZeile(z) {
  const sm = z.sim ? `<br><span class="lbl">Simulation: 01.01. ${nf(z.sim.start, 0)} USDT → 08.12. ${nf(z.sim.ende, 0)} USDT (größter Rückgang ${nf(z.sim.dd, 0)} %, ${z.sim.trades} Trades), danach echte Prozent des Kontos · ${esc(z.sim.info)}</span>` : '';
  const tag = z.zwilling_von ? `<span class="pill twin">Zwilling von ${esc(z.zwilling_von)}</span>` : z.paper ? '<span class="pill paper">Papier</span>' : '';
  const neu = z.seit ? ` · Daten erst seit ${new Date(z.seit * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}` : '';
  return `<label class="tg"><span class="tgl"><span class="tgn" style="--bc:${botColor(z.namen[0])}"><b>${esc(z.name)}</b>${tag}</span>
      <small>${z.gewinn == null ? 'noch keine Kontodaten' : `<b class="${cls(z.gewinn)}">${signed(z.gewinn)} USDT</b>${z.pct != null ? ` (${signed(z.pct, 1)} %)` : ''} realisiert`}${z.offen ? ` · offen <span class="${cls(z.offen)}">${signed(z.offen)}</span>` : ''}${neu}${sm}</small></span>
    <input type="checkbox" class="sw" data-gsel="${esc(z.namen[0])}"${z.zaehlt ? ' checked' : ''} aria-label="${esc(z.name)} in der Gewinn-Anzeige mitzählen"></label>`;
}
// Ganze Seite: Urteil, Zeiger, Kurve, Tagesbalken, Auswahl der Bots
function drawGesamt(box, d, onToggle) {
  const u = d.urteil, echt = d.konten.filter((z) => !z.paper), pap = d.konten.filter((z) => z.paper);
  if (d.vorlaeufig) Object.keys(apiCache).filter((k) => k.startsWith('/api/gesamt')).forEach((k) => delete apiCache[k]);
  const any = d.konten.some((z) => z.zaehlt);
  box.innerHTML = `${d.vorlaeufig ? '<div class="hint"><span class="grow">Der Server ist gerade gestartet. Die offenen Positionen fehlen noch, in einer Minute neu laden.</span></div>' : ''}
  <div class="card">
    ${any ? `<div class="gsatz big2" style="color:var(${gVar(u)})">${esc(u.satz)}</div>${gSimPill(d)}
    <span class="lbl">${esc(d.name)} · ${gWer(d)} · ${esc(u.sicher_text)}</span>
    <div class="split">
      <div><span class="lbl">Realisiert</span><b class="${cls(d.realisiert)}">${signed(d.realisiert)}</b><small>${esc(d.name)}, ohne Ein-/Auszahlungen${gSimBis(d) ? ', teils simuliert' : ''}</small></div>
      <i>+</i><div><span class="lbl">Offen jetzt</span><b class="${cls(d.offen)}">${signed(d.offen)}</b><small>laufende Trades</small></div>
      <i>=</i><div><span class="lbl">Zusammen</span><b class="${cls(d.zusammen)}">${signed(d.zusammen)}</b><small>${d.pct != null ? `${signed(d.pct, 1)} % vom Einsatz` : 'USDT'}</small></div></div>
    ${d.papier.anzahl ? `<span class="lbl">davon Echtgeld <b class="${cls(d.echt.gewinn + d.echt.offen)}">${signed(d.echt.gewinn + d.echt.offen)}</b> · Papier <b class="${cls(d.papier.gewinn + d.papier.offen)}">${signed(d.papier.gewinn + d.papier.offen)}</b> USDT</span>` : ''}
    ${gZeiger(u)}
    <span class="lbl">${u.t == null ? `${u.tage} Tag${u.tage === 1 ? '' : 'e'} – für den Zeiger braucht es mindestens 5.` : `t-Wert ${nf(u.t, 1)} aus ${u.tage} Tagen · ${u.plus_tage} Plus-, ${u.minus_tage} Minustage`}</span>`
    : '<div class="empty">Kein Bot zählt gerade mit. Unten einschalten.</div>'}
  </div>
  ${gSimBis(d) ? `<div class="hint gsimhint"><span class="grow"><b>Bis ${gSimDatum(d.sim.bis)} simuliert</b> (${d.sim.bots.map(esc).join(', ')}): die heutigen Einstellungen der Bots mit wöchentlicher Portfolio-Auswahl wie live. Jeder Bot startet am 01.01. mit ${nf(d.sim.start, 0)} USDT, mit Zinseszins. Ab ${gSimAb(d.sim.bis)} zählen die echten Ergebnisse der Konten vom Mini-PC, in Prozent auf diesen Stand weitergerechnet. Die Beträge sind deshalb nicht dein echter Kontostand. Bei mbot, fibot und evobot wurden die heutigen Configs teils auf 2026 ausgesucht, dort fällt die Simulation zu gut aus.${d.konten.some((z) => z.sim && !z.zaehlt) ? ` <b>Auch simuliert, zählt aber noch nicht mit:</b> ${d.konten.filter((z) => z.sim && !z.zaehlt).map((z) => esc(z.name)).join(', ')}. Unten dazuschalten.` : ''}</span></div>`
    : d.quelle_wahl === 'sim' && d.quelle === 'echt' ? '<div class="hint"><span class="grow">Dieser Zeitraum liegt ganz nach der Simulation: echtes Geld deiner Konten, nichts hochgerechnet.</span></div>'
    : d.quelle === 'echt' && d.sim_da ? '<div class="hint"><span class="grow">Nur echte Kontodaten. Die Echtgeld-Bots laufen erst seit Mai/Juni, der Kontoauszug reicht bis Anfang August zurück.</span></div>' : ''}
  ${any ? `<h2>BTC-Chart mit Bot-Oszillator <small>zoombar, ganzer Verlauf</small></h2><div class="card" id="gosz">${SKEL}</div>
  <h2>Gewinn im Zeitraum <small>realisiert, aufsummiert</small></h2><div class="card" id="gkurve"></div>
  <h2>Gewinn nach BTC-Kurs <small>bei welchem Kurs verdienen die Bots?</small></h2><div class="card" id="gbtc">${d.btc ? '' : `<div class="empty">BTC-Kerzen gerade nicht ladbar${d.btc_fehler ? ` (${esc(d.btc_fehler)})` : ''}.</div>`}</div>
  ${d.rng === '1' ? '' : `<h2>Ergebnis je ${d.tage.length > 120 ? 'Woche' : 'Tag'} <small>realisiert</small></h2><div class="card" id="gtage"></div>`}` : ''}
  <h2>Welche Bots zählen mit? <small>jederzeit umschaltbar</small></h2>
  <div class="card tight" id="gsel">
    <p class="lbl" style="margin:10px 0 4px;line-height:1.45">Echtgeld-Bots zählen von selbst mit. Papier-Bots kannst du dazunehmen, zum Beispiel um zu sehen, wie es mit ihnen als Echtgeld-Bot aussähe. Die Zahl je Bot gilt für den gewählten Zeitraum. Das ändert nur diese Anzeige, an den Bots ändert sich nichts.</p>
    ${echt.length ? `<div class="gsec">Echtgeld</div>${echt.map(gZeile).join('')}` : ''}
    ${pap.length ? `<div class="gsec">Papier</div>${pap.map(gZeile).join('')}` : ''}
    ${pap.some((z) => z.zwilling_von && z.zaehlt) ? '<p class="lbl warn" style="margin:6px 0 10px">Ein Zwilling ist die Papierkopie eines Echtgeld-Bots. Zählen beide mit, steckt dieselbe Strategie doppelt in der Summe.</p>' : ''}
    <div class="err" id="gselerr" role="alert"></div>
  </div>
  <h2>So rechnet die Anzeige</h2><div class="card"><div class="q" style="display:block">
    <b>Echtgeld</b>: aus dem Bitget-Kontoauszug jedes Kontos. Gewinn sind alle Buchungen außer Ein- und Auszahlungen, also Trades, Gebühren, Funding und Liquidationen. Einzahlungen zählen nie als Gewinn. Der Auszug wird alle paar Minuten nachgeladen, deshalb können ganz frische Trades kurz fehlen.<br>
    <b>Papier</b>: der Verlauf des Papierkontos, ohne offene Positionen.<br>
    <b>Zusammen</b> = realisiert im Zeitraum + was die offenen Positionen jetzt im Plus oder Minus sind. Danach richtet sich der Satz „verdienen“ oder „verlieren“.<br>
    <b>Zeiger</b>: Waren die Tage im Mittel deutlich im Plus oder Minus, oder schwankt es nur? Gemessen mit dem t-Wert: Tagesmittel ÷ Streuung × √Tage. Ab ±2 ist das Ergebnis deutlich, zwischen −1 und +1 kann es noch Zufall sein.<br>
    <b>% vom Einsatz</b> = Kontostand am Anfang des Zeitraums plus Einzahlungen darin. Bots mit gemeinsamem Konto zählen einmal. Ausgeblendete Bots (System) stehen hier nicht. Zuletzt gerechnet ${timeStr(d.now * 1000)}.</div></div>`;
  const k = box.querySelector('#gkurve'); if (k) gKurve(k, d.kurve, gSimBis(d));
  const t = box.querySelector('#gtage'); if (t) gTage(t, d.tage, gSimBis(d));
  const bc = box.querySelector('#gbtc'); if (bc && d.btc) gBtc(bc, d.btc);
  const oz = box.querySelector('#gosz');
  if (oz) cachedApi(`/api/gesamt/verlauf?quelle=${d.quelle || 'echt'}`, 60000).then((v) => { if (oz.isConnected) drawBotOszi(oz, v); })
    .catch((e) => { if (oz.isConnected) oz.innerHTML = `<div class="empty">Verlauf nicht ladbar (${esc(e.message)}).</div>`; });
  box.querySelectorAll('[data-gsel]').forEach((c) => c.addEventListener('change', () => onToggle(c)));
}
// Gewinn nach BTC-Kurs: links BTC-Kurve (Abschnitte gruen/rot = Bots haben in dieser Zeit verdient/verloren),
// rechts je Preisband der summierte Gewinn der Bots, waehrend BTC dort stand. Eine Achse: BTC-Kurs.
const kfmt = (v) => (v >= 10000 ? `${nf(v / 1000, v % 1000 ? 1 : 0)}k` : nf(v, 0));
function gBtc(box, b) {
  if (!b || !b.kurs || b.kurs.length < 2) { box.innerHTML = '<div class="empty">Noch zu wenig BTC-Daten für diesen Zeitraum.</div>'; return; }
  const W = 320, H = 220, LX = 196, PX0 = 206, PC = 263, PW = 54;
  const lo = b.baender[0].lo, hi = b.baender[b.baender.length - 1].hi;
  const y = (p) => 4 + (1 - (p - lo) / (hi - lo)) * (H - 8);
  const x = (i) => i / (b.kurs.length - 1) * LX;
  const eps = 0.01, col = (g) => (g > eps ? '--up' : g < -eps ? '--down' : '--dim');
  // Farbe je Abschnitt (~40 im Zeitraum, sonst flackert sie stuendlich); gleiche Farben zu einem Pfad zusammenfassen
  const N = b.kurs.length - 1, per = Math.max(1, Math.ceil(N / 40)), ab = [];
  for (let a = 1; a <= N; a += per) {
    const e = Math.min(N, a + per - 1);
    let g = 0; for (let i = a; i <= e; i++) g += b.kurs[i].g;
    ab.push({ a, e, g });
  }
  const abOf = (i) => ab[Math.min(ab.length - 1, Math.floor((Math.max(1, i) - 1) / per))];
  let segs = '', cur = null, d = '';
  for (let i = 1; i < b.kurs.length; i++) {
    const c = col(abOf(i).g);
    if (c !== cur) { if (d) segs += `<path d="${d}" fill="none" stroke="var(${cur})" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`; cur = c; d = `M${x(i - 1).toFixed(1)} ${y(b.kurs[i - 1].p).toFixed(1)}`; }
    d += ` L${x(i).toFixed(1)} ${y(b.kurs[i].p).toFixed(1)}`;
  }
  if (d) segs += `<path d="${d}" fill="none" stroke="var(${cur})" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  const m = Math.max(0.01, ...b.baender.map((z) => Math.abs(z.gewinn)));
  const bars = b.baender.map((z, i) => {
    const w = Math.abs(z.gewinn) / m * PW, y0 = y(z.hi) + 1, h = Math.max(1, y(z.lo) - y(z.hi) - 2);
    return z.stunden ? `<rect data-band="${i}" x="${(z.gewinn >= 0 ? PC : PC - w).toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, w).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="var(${col(z.gewinn)})"/>` : '';
  }).join('');
  // Skala: runde Werte (Vielfache der Bandbreite), hoechstens 7 Beschriftungen
  const ts = [1, 2, 4, 5, 10, 20].map((f) => f * b.step).find((v) => (hi - lo) / v <= 6) || (hi - lo);
  const ticks = [];
  for (let v = Math.ceil(lo / ts) * ts; v <= hi + 1e-6; v += ts) ticks.push(v);
  const yj = y(b.jetzt);
  box.innerHTML = `<div class="chartwrap"><div class="yaxis gby" style="width:5ch" aria-hidden="true">${ticks.map((v) => `<span style="top:${(y(v) / H * 100).toFixed(1)}%">${kfmt(v, b.step)}</span>`).join('')}</div>
    <div class="scrub gbtc"><svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="BTC-Kurs und Gewinn der Bots je Preisband">
      ${ticks.map((v) => `<line x1="0" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line2)" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('')}
      <rect x="${PX0 - 4}" y="0" width="${W - PX0 + 4}" height="${H}" fill="var(--bg)" opacity="0.55"/>
      <line x1="${PC}" x2="${PC}" y1="0" y2="${H}" stroke="var(--dim)" stroke-width="1" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
      ${segs}${bars}
      <line x1="0" x2="${W}" y1="${yj.toFixed(1)}" y2="${yj.toFixed(1)}" stroke="var(--btc)" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/></svg>
      <span class="gbj" style="top:${(yj / H * 100).toFixed(1)}%">BTC jetzt ${nf(b.jetzt, 0)}</span>
      <i class="sline" hidden></i><i class="sdot" hidden></i><i class="gbsel" hidden></i></div></div>
    <div class="xaxis gbx"><span>${new Date(b.kurs[0].t * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}</span><span>BTC-Kurs</span><span>jetzt</span><span class="gbxp">− Bots +</span></div>
    <div class="gtip lbl" aria-live="polite">Antippen: links Zeitpunkt, rechts Preisband</div>
    <div class="clegend"><span><i class="lg up"></i>Bots im Plus</span><span><i class="lg down"></i>Bots im Minus</span><span><i class="lgd" style="border-color:var(--btc)"></i>BTC jetzt</span></div>
    <div class="gbsum">
      ${b.beste ? `<div>Am meisten verdient bei BTC <b>${kfmt(b.beste.lo, b.step)}–${kfmt(b.beste.hi, b.step)}</b>: <b class="up">${signed(b.beste.gewinn)} USDT</b> <small>in ${b.beste.stunden} Std.</small></div>` : ''}
      ${b.schlechteste ? `<div>Am meisten verloren bei BTC <b>${kfmt(b.schlechteste.lo, b.step)}–${kfmt(b.schlechteste.hi, b.step)}</b>: <b class="down">${signed(b.schlechteste.gewinn)} USDT</b> <small>in ${b.schlechteste.stunden} Std.</small></div>` : ''}
    </div>
    <div class="gfen g2">
      <div><span class="lbl">Tage, an denen BTC stieg</span><b class="mono ${cls(b.steigt.gewinn)}">${signed(b.steigt.gewinn)}</b><small class="lbl">${b.steigt.tage} Tage</small></div>
      <div><span class="lbl">Tage, an denen BTC fiel</span><b class="mono ${cls(b.faellt.gewinn)}">${signed(b.faellt.gewinn)}</b><small class="lbl">${b.faellt.tage} Tage</small></div></div>
    <span class="lbl">Jede Stunde zählt beim BTC-Kurs dieser Stunde. Das zeigt, was war, und ist keine Vorhersage. Wie lange BTC in einem Band stand, siehst du beim Antippen.</span>`;
  const sc = box.querySelector('.scrub'), sl = sc.querySelector('.sline'), sd = sc.querySelector('.sdot'), sel = sc.querySelector('.gbsel'), tip = box.querySelector('.gtip');
  const pick = (ev) => {
    const r = sc.getBoundingClientRect(), pt = ev.touches ? ev.touches[0] : ev;
    const fx = (pt.clientX - r.left) / r.width * W, fy = (pt.clientY - r.top) / r.height * H;
    if (fx < PX0 - 4) {
      const i = Math.max(0, Math.min(b.kurs.length - 1, Math.round(fx / LX * (b.kurs.length - 1)))), k = b.kurs[i], s = abOf(i);
      sel.hidden = true; sl.hidden = sd.hidden = false;
      sl.style.left = sd.style.left = `${x(i) / W * 100}%`; sd.style.top = `${y(k.p) / H * 100}%`;
      const ft = (t) => new Date(t * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      tip.innerHTML = `${ft(k.t)} · BTC ${nf(k.p, 0)}<br>Bots von ${ft(b.kurs[s.a - 1].t)} bis ${ft(b.kurs[s.e].t)}: <b class="${cls(s.g)}">${signed(s.g)} USDT</b>`;
    } else {
      const p = lo + (1 - (fy - 4) / (H - 8)) * (hi - lo);
      const z = b.baender.find((q) => p >= q.lo && p < q.hi) || (p < lo ? b.baender[0] : b.baender[b.baender.length - 1]);
      sl.hidden = sd.hidden = true; sel.hidden = false;
      sel.style.top = `${y(z.hi) / H * 100}%`; sel.style.height = `${(y(z.lo) - y(z.hi)) / H * 100}%`;
      tip.innerHTML = `BTC ${kfmt(z.lo, b.step)}–${kfmt(z.hi, b.step)}: ${z.stunden ? `<b class="${cls(z.gewinn)}">${signed(z.gewinn)} USDT</b> in ${z.stunden} Std.${z.stunden ? ` (${signed(z.gewinn / z.stunden * 24)} je Tag)` : ''}` : 'BTC stand dort nie'}`;
    }
  };
  sc.addEventListener('pointermove', pick); sc.addEventListener('pointerdown', pick);
  sc.addEventListener('pointerleave', () => { sl.hidden = sd.hidden = sel.hidden = true; });
}
// BTC-Chart mit Bot-Oszillator: oben BTC-Kerzen (orange, Hintergrund gruen/rot = Bots dort besonders stark im
// Plus/Minus), unten der Oszillator -100..+100 = (Gewinnstunden - Verluststunden) / (beide) im gewaehlten Fenster,
// mit USDT gewichtet -- wie ein RSI um die Nulllinie. Zoom: zwei Finger, Mausrad, Knoepfe; Schieben: Maus ziehen,
// zwei Finger, Pfeile. Ein Finger liest ab. Ansicht und Fenster bleiben beim Neuladen der Seite erhalten.
const oszState = { view: null, w: null };
const OSZ_W = [[24, '1 T'], [72, '3 T'], [168, '7 T']];
function drawBotOszi(box, data) {
  const R = (data && data.k) || [], simBis = data && data.sim ? data.sim.bis : null;
  // Im Sim-Modus sind die Betraege im Massstab 'Start 100 USDT je Bot am 01.01.', nicht echtes Geld
  const ME = simBis ? ` <small class="muted">(Maßstab ${nf(data.sim.start || 100, 0)} USDT je Bot ab 1.1.)</small>` : '';
  if (R.length < 30) { box.innerHTML = `<div class="empty">${data && data.fehler ? `BTC-Kerzen nicht ladbar (${esc(data.fehler)}).` : 'Noch zu wenig Verlauf für den Oszillator.'}</div>`; return; }
  const N = R.length;
  const Wh = OSZ_W.some(([v]) => v === oszState.w) ? oszState.w : (oszState.w = 72);
  // Oszillator je Stunde ueber Praefixsummen (Gewinne und Verluste getrennt)
  const P = new Float64Array(N + 1), Q = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) { const g = R[i][5]; P[i + 1] = P[i] + Math.max(g, 0); Q[i + 1] = Q[i] + Math.max(-g, 0); }
  const net = (i, w = Wh) => { const j = Math.max(0, i - w + 1); return P[i + 1] - P[j] - (Q[i + 1] - Q[j]); };
  const osc = (i) => { const j = Math.max(0, i - Wh + 1), G = P[i + 1] - P[j], L = Q[i + 1] - Q[j]; return G + L > 0.005 ? 100 * (G - L) / (G + L) : 0; };
  // Beste und schlechteste Phasen (Fenster ohne Ueberschneidung) zum Anspringen
  const phasen = (sign) => {
    const idx = [...Array(N).keys()].filter((i) => i >= Wh - 1 || i === N - 1).sort((p, q) => sign * (net(q) - net(p)));
    const out = [];
    for (const i of idx) {
      if (out.length >= 3) break;
      if (sign * net(i) <= 0) break;
      if (out.some((o) => Math.abs(o.i - i) < Wh)) continue;
      out.push({ i, v: net(i) });
    }
    return out;
  };
  const best = phasen(1), worst = phasen(-1);
  const W = 360, X0 = 4, X1 = 312, PY0 = 8, PY1 = 150, OY0 = 166, OY1 = 236, H = 252, MAXC = 110, MINH = 24;
  const dd = (t) => new Date(t * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const dt = (t) => new Date(t * 1000).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const wl = OSZ_W.find(([v]) => v === Wh)[1];
  box.innerHTML = `<div class="info oinfo"></div><svg class="viz oviz" viewBox="0 0 ${W} ${H}" role="img" aria-label="BTC-Kurs mit Bot-Oszillator"></svg>
    <div class="seg ozs" style="justify-content:space-between">
      <button data-oz="out" aria-label="Rauszoomen">−</button><button data-oz="in" aria-label="Reinzoomen">+</button>
      <button data-oz="left" aria-label="Weiter zurück">◀</button><button data-oz="right" aria-label="Weiter vor">▶</button>
      <button data-oz="168">1W</button><button data-oz="720">1M</button><button data-oz="2160">3M</button><button data-oz="all">Alles</button></div>
    <div class="row2"><span class="lbl">Oszillator-Fenster</span><div class="seg sm" role="group" aria-label="Fenster">${OSZ_W.map(([v, l]) => `<button type="button" data-ow="${v}" class="${v === Wh ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="ophasen">${best.length ? `<span class="lbl">Beste Phasen (${wl})</span><div class="ochips">${best.map((p) => `<button type="button" class="chip up" data-oj="${p.i}">${dd(R[Math.max(0, p.i - Wh + 1)][0])}–${dd(R[p.i][0] + 3600)} ${signed(p.v, 0)}</button>`).join('')}</div>` : ''}
      ${worst.length ? `<span class="lbl">Schlechteste Phasen (${wl})</span><div class="ochips">${worst.map((p) => `<button type="button" class="chip down" data-oj="${p.i}">${dd(R[Math.max(0, p.i - Wh + 1)][0])}–${dd(R[p.i][0] + 3600)} ${signed(p.v, 0)}</button>`).join('')}</div>` : ''}</div>
    <div class="lbl">Zwei Finger oder Mausrad: zoomen · Maus ziehen, zwei Finger oder ◀ ▶: in die Vergangenheit · ein Finger: ablesen<br>
      <b>Oszillator</b>: +100 = im Fenster nur Gewinne, −100 = nur Verluste, 0 = beides gleich groß (in USDT). Über +50 bzw. unter −50 ist der BTC-Bereich grün bzw. rot hinterlegt.</div>`;
  const svg = box.querySelector('svg'), info = box.querySelector('.oinfo');
  // Ansicht = Stunden-Indizes [a, b]; gemerkt als Zeiten, damit neue Stunden die Ansicht nicht verschieben
  const idxOf = (t) => { let lo = 0, hi = N - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (R[m][0] <= t) lo = m; else hi = m - 1; } return lo; };
  let a, b;
  if (oszState.view) { a = idxOf(oszState.view[0]); b = oszState.view[2] ? N - 1 : idxOf(oszState.view[1]); } else { b = N - 1; a = Math.max(0, N - 720); }
  let raf = 0;
  const queue = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  const setView = (na, nb) => {
    const span = Math.max(MINH - 1, Math.min(N - 1, nb - na));
    na = Math.max(0, Math.min(N - 1 - span, na));
    a = Math.round(na); b = Math.round(na + span);
    oszState.view = [R[a][0], R[b][0], b === N - 1];
    queue();
  };
  let C = [], K = 1;
  const kl = (k) => (k % 24 === 0 ? `${k / 24} T` : `${k} h`);
  const rest = () => {
    const last = C[C.length - 1], wann = b === N - 1 ? 'jetzt' : `am ${dd(R[b][0])}`;
    info.innerHTML = `<span>${dd(R[a][0])} – ${b === N - 1 ? 'jetzt' : dd(R[b][0])} · Kerze ${kl(K)} · Fenster ${wl}</span>
      <span>Oszillator ${wann} <b class="${cls(last.o)}">${signed(last.o, 0)}</b> · Bots letzte ${wl} <b class="${cls(last.n)}">${signed(last.n)} USDT</b>${ME}</span>`;
  };
  const xOf = (i) => X0 + (i + 0.5) / C.length * (X1 - X0);
  function draw() {
    // Kerzenlaenge: runde Stundenzahl, so dass hoechstens MAXC Kerzen sichtbar sind
    K = [1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 168].find((k) => (b - a + 1) / k <= MAXC) || 168;
    C = [];
    for (let g = Math.floor(a / K) * K; g <= b; g += K) {
      const s = Math.max(g, a), e = Math.min(g + K, b + 1) - 1;
      if (e < s) continue;
      let h = -Infinity, l = Infinity, gs = 0;
      for (let i = s; i <= e; i++) { h = Math.max(h, R[i][2]); l = Math.min(l, R[i][3]); gs += R[i][5]; }
      C.push({ t: R[s][0], o: osc(e), n: net(e), op: R[s][1], h, l, c: R[e][4], g: gs, e });
    }
    const lo0 = Math.min(...C.map((k) => k.l)), hi0 = Math.max(...C.map((k) => k.h)), pad = (hi0 - lo0) * 0.06 || hi0 * 0.01;
    const lo = lo0 - pad, hi = hi0 + pad;
    const y = (v) => PY0 + (1 - (v - lo) / (hi - lo)) * (PY1 - PY0);
    const yo = (v) => OY0 + (1 - (v + 100) / 200) * (OY1 - OY0);
    const cw = (X1 - X0) / C.length, bw = Math.max(1, cw * 0.62);
    let s = '';
    // Hintergrund: Bots besonders stark im Plus/Minus
    C.forEach((k, i) => { if (Math.abs(k.o) >= 50) s += `<rect x="${(X0 + i * cw).toFixed(2)}" y="${PY0}" width="${(cw + 0.3).toFixed(2)}" height="${PY1 - PY0}" fill="var(${k.o > 0 ? '--up' : '--down'})" opacity="${(0.07 + 0.1 * (Math.abs(k.o) - 50) / 50).toFixed(3)}"/>`; });
    // Preisskala
    const st = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10((hi - lo) / 3))).find((v) => (hi - lo) / v <= 4);
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) s += `<line x1="${X0}" x2="${X1}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line2)"/><text x="${X1 + 4}" y="${(y(v) + 3).toFixed(1)}" class="ax">${kfmt(v)}</text>`;
    // BTC-Kerzen in BTC-Orange: steigend hohl, fallend gefuellt
    C.forEach((k, i) => {
      const x = xOf(i), yt = y(Math.max(k.op, k.c)), yb = y(Math.min(k.op, k.c)), up = k.c >= k.op;
      s += `<line x1="${x.toFixed(2)}" x2="${x.toFixed(2)}" y1="${y(k.h).toFixed(1)}" y2="${y(k.l).toFixed(1)}" stroke="var(--btc)" stroke-width="1"/>`;
      s += `<rect x="${(x - bw / 2).toFixed(2)}" y="${yt.toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(0.8, yb - yt).toFixed(1)}" fill="${up ? 'var(--card)' : 'var(--btc)'}" stroke="var(--btc)" stroke-width="${bw > 3 ? 1 : 0}"/>`;
    });
    // Oszillator
    const cid = 'oz' + Math.random().toString(36).slice(2, 7), y0 = yo(0);
    s += `<defs><clipPath id="${cid}a"><rect x="0" y="${OY0}" width="${W}" height="${(y0 - OY0).toFixed(1)}"/></clipPath><clipPath id="${cid}b"><rect x="0" y="${y0.toFixed(1)}" width="${W}" height="${(OY1 - y0).toFixed(1)}"/></clipPath></defs>`;
    s += `<rect x="${X0}" y="${OY0}" width="${X1 - X0}" height="${OY1 - OY0}" fill="var(--bg)" opacity="0.6"/>`;
    [[100, '+100'], [50, '+50'], [0, '0'], [-50, '−50'], [-100, '−100']].forEach(([v, l]) => {
      s += `<line x1="${X0}" x2="${X1}" y1="${yo(v).toFixed(1)}" y2="${yo(v).toFixed(1)}" stroke="var(${v === 0 ? '--dim' : '--line'})" ${Math.abs(v) === 50 ? 'stroke-dasharray="3 3"' : ''}/>`;
      if (v % 100 === 0 || Math.abs(v) === 50) s += `<text x="${X1 + 4}" y="${(yo(v) + 3).toFixed(1)}" class="ax">${l}</text>`;
    });
    const line = C.map((k, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(2)} ${yo(k.o).toFixed(1)}`).join(' ');
    const area = `${line} L${xOf(C.length - 1).toFixed(2)} ${y0.toFixed(1)} L${xOf(0).toFixed(2)} ${y0.toFixed(1)} Z`;
    s += `<path d="${area}" fill="var(--up)" opacity="0.22" clip-path="url(#${cid}a)"/><path d="${area}" fill="var(--down)" opacity="0.22" clip-path="url(#${cid}b)"/>
      <path d="${line}" fill="none" stroke="var(--up)" stroke-width="1.6" stroke-linejoin="round" clip-path="url(#${cid}a)"/>
      <path d="${line}" fill="none" stroke="var(--down)" stroke-width="1.6" stroke-linejoin="round" clip-path="url(#${cid}b)"/>
      <text x="${X0 + 3}" y="${OY0 + 9}" class="ax">Bot-Oszillator ${wl}</text><text x="${X0 + 3}" y="${PY0 + 9}" class="ax" style="fill:var(--btc)">BTC</text>`;
    // Simulierter Teil: graues Band ueber dem Chart, gestrichelte Linie am Umschaltpunkt
    if (simBis && C[0].t < simBis) {
      const j = C.findIndex((k) => k.t >= simBis), xe = j < 0 ? X1 : X0 + j * cw;
      s += `<rect x="${X0}" y="0" width="${(xe - X0).toFixed(1)}" height="5" rx="2" fill="var(--muted)" opacity="0.55"/>`;
      if (j > 0) s += `<line x1="${xe.toFixed(1)}" x2="${xe.toFixed(1)}" y1="0" y2="${OY1}" stroke="var(--muted)" stroke-dasharray="2 3"/>`;
      if (xe - X0 > 70) s += `<text x="${(xe - 3).toFixed(1)}" y="${PY0 + 9}" class="ax" text-anchor="end">simuliert</text>`;
      if (j > 0 && X1 - xe > 24) s += `<text x="${(xe + 3).toFixed(1)}" y="${PY0 + 9}" class="ax">echt</text>`;
    }
    // Zeitachse
    const nt = 4;
    for (let j = 0; j < nt; j++) { const i = Math.round(j / (nt - 1) * (C.length - 1)); s += `<text x="${xOf(i).toFixed(1)}" y="${H - 2}" class="ax" text-anchor="${j === 0 ? 'start' : j === nt - 1 ? 'end' : 'middle'}">${j === nt - 1 && b === N - 1 ? 'jetzt' : dd(C[i].t)}</text>`; }
    s += '<line class="ovl" x1="0" x2="0" y1="' + PY0 + '" y2="' + OY1 + '" stroke="var(--muted)" stroke-width="1" visibility="hidden"/>';
    svg.innerHTML = s;
    rest();
  }
  const svgX = (ev) => { const r = svg.getBoundingClientRect(); return (ev.clientX - r.left) / r.width * W; };
  const frac = (px) => Math.max(0, Math.min(1, (px - X0) / (X1 - X0)));
  const pick = (px) => {
    const i = Math.max(0, Math.min(C.length - 1, Math.floor(frac(px) * C.length))), k = C[i], vl = svg.querySelector('.ovl');
    vl.setAttribute('x1', xOf(i)); vl.setAttribute('x2', xOf(i)); vl.setAttribute('visibility', 'visible');
    info.innerHTML = `<span>${dt(k.t)}${K > 1 ? ` · Kerze ${kl(K)}` : ''}${simBis && k.t < simBis ? ' · <b>simuliert</b>' : ''} · BTC <b style="color:var(--btc)">${nf(k.c, 0)}</b></span>
      <span>Oszillator <b class="${cls(k.o)}">${signed(k.o, 0)}</b> · Bots letzte ${wl} <b class="${cls(k.n)}">${signed(k.n)}</b> · in dieser Kerze <b class="${cls(k.g)}">${signed(k.g)}</b> USDT${ME}</span>`;
  };
  const unpick = () => { const vl = svg.querySelector('.ovl'); if (vl) vl.setAttribute('visibility', 'hidden'); rest(); };
  const zoomAt = (f, px) => {
    const span = b - a, at = a + frac(px) * span, ns = Math.max(MINH - 1, Math.min(N - 1, span * f));
    setView(at - frac(px) * ns, at - frac(px) * ns + ns);
  };
  const PT = new Map();
  let g0 = null, drag = null;
  const two = () => { const [p, q] = [...PT.values()]; return { d: Math.max(10, Math.abs(p.x - q.x)), m: (p.x + q.x) / 2 }; };
  svg.addEventListener('pointerdown', (e) => {
    PT.set(e.pointerId, { x: svgX(e) });
    try { svg.setPointerCapture(e.pointerId); } catch (_) { /* Zeiger schon weg */ }
    if (PT.size === 2) { unpick(); const s0 = two(); g0 = { ...s0, a, b, at: a + frac(s0.m) * (b - a) }; scrubbing = true; }
    else if (PT.size === 1 && e.pointerType === 'mouse') { drag = { x: svgX(e), a, b }; svg.style.cursor = 'grabbing'; }
    else if (PT.size === 1) { scrubbing = true; pick(svgX(e)); }
  });
  svg.addEventListener('pointermove', (e) => {
    if (PT.has(e.pointerId)) PT.get(e.pointerId).x = svgX(e);
    if (PT.size >= 2 && g0) {
      const s1 = two(), ns = Math.max(MINH - 1, Math.min(N - 1, (g0.b - g0.a) * g0.d / s1.d)), na = g0.at - frac(s1.m) * ns;
      setView(na, na + ns);
    } else if (drag) {
      const dx = (svgX(e) - drag.x) / (X1 - X0) * (drag.b - drag.a);
      setView(drag.a - dx, drag.b - dx);
    } else if (PT.size === 1 || e.pointerType === 'mouse') pick(svgX(e));
  });
  const up = (e) => {
    PT.delete(e.pointerId);
    if (PT.size < 2) g0 = null;
    if (!PT.size) { drag = null; scrubbing = false; svg.style.cursor = ''; unpick(); }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag) unpick(); });
  svg.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  svg.addEventListener('gesturestart', (e) => e.preventDefault());
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) { const d = (e.shiftKey ? e.deltaY : e.deltaX) / 300 * (b - a); setView(a + d, b + d); }
    else zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, svgX(e));
  }, { passive: false });
  box.querySelectorAll('[data-oz]').forEach((btn) => btn.addEventListener('click', () => {
    const z = btn.dataset.oz, span = b - a;
    if (z === 'in') zoomAt(1 / 1.6, (X0 + X1) / 2);
    else if (z === 'out') zoomAt(1.6, (X0 + X1) / 2);
    else if (z === 'left') setView(a - span * 0.5, b - span * 0.5);
    else if (z === 'right') setView(a + span * 0.5, b + span * 0.5);
    else if (z === 'all') setView(0, N - 1);
    else setView(N - 1 - Number(z), N - 1);
  }));
  box.querySelectorAll('[data-ow]').forEach((btn) => btn.addEventListener('click', () => { oszState.w = Number(btn.dataset.ow); drawBotOszi(box, data); }));
  box.querySelectorAll('[data-oj]').forEach((btn) => btn.addEventListener('click', () => {
    const i = Number(btn.dataset.oj), s0 = Math.max(0, i - Wh + 1), m = Math.max(Wh, 48);   // Phase mit etwas Rand davor und danach
    setView(s0 - m, i + m);
  }));
  draw();
}
