{
'use strict';
const E = window.Engine;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('cd.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cd.' + k, JSON.stringify(v)); } catch {} },
};
const fmtD = new Intl.DateTimeFormat('en-CA', { timeZone: E.LOC.tz, year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtH = new Intl.DateTimeFormat('es-AR', { timeZone: E.LOC.tz, hour: '2-digit', minute: '2-digit', hour12: false });
const today = () => fmtD.format(new Date());
const nowHour = () => +fmtH.format(new Date()).slice(0, 2);
const dayName = d => new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));

let settings = Object.assign({}, E.DEFAULTS, store.get('settings', {}));
let parsed = null, fetchedAt = null, A = null, selDate = null;

/* ---------- datos ---------- */
async function load(force) {
  $('status').className = 'status';
  $('status').textContent = 'Consultando pronósticos de CABA…';
  try {
    const r = await fetch(E.buildUrl(4), { cache: force ? 'reload' : 'default' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.error) throw new Error(j.reason || 'respuesta inválida');
    parsed = E.parse(j); fetchedAt = Date.now();
    store.set('cache', { j, at: fetchedAt });
  } catch (err) {
    const c = store.get('cache', null);
    if (c) { parsed = E.parse(c.j); fetchedAt = c.at; }
    $('status').className = 'status err';
    $('status').textContent = c ? `Sin conexión con Open-Meteo (${err.message}). Mostrando la consulta guardada de ${new Date(c.at).toLocaleString('es-AR')}.`
      : `No se pudo obtener el pronóstico (${err.message}). Revisá la conexión y tocá Actualizar.`;
    if (!c) return;
  }
  fillDays();
  render();
  if ($('status').className === 'status')
    $('status').textContent = `CABA · ${Object.keys(parsed.per).length} modelos vía Open-Meteo · consultado a las ${fmtH.format(new Date(fetchedAt))}`;
}

function fillDays() {
  const dates = [...new Set(parsed.times.map(t => t.slice(0, 10)))].filter(d => d >= today());
  const t = today();
  if (!selDate || !dates.includes(selDate)) selDate = nowHour() >= 20 && dates[1] ? dates[1] : dates[0];
  $('day').innerHTML = dates.map(d => {
    const lead = Math.round((Date.parse(d) - Date.parse(t)) / 864e5);
    const lab = lead === 0 ? 'Hoy' : lead === 1 ? 'Mañana' : dayName(d);
    return `<option value="${esc(d)}"${d === selDate ? ' selected' : ''}>${esc(lab)} · ${esc(d.slice(8))}/${esc(d.slice(5, 7))}</option>`;
  }).join('');
}

/* ---------- render ---------- */
function render() {
  A = E.analyze(parsed, selDate, settings, today());
  if (!A) return;
  savePred(A);
  const isToday = selDate === today(), h = nowHour();
  const v = E.verdict(A);
  const pre = isToday && h >= 10 && h < 13 ? 'Decisión de las 11:00 · ' : '';
  $('verdict').innerHTML = `${esc(v.title)}<small>${esc(pre + v.sub)}</small>`;
  for (const k of ['A', 'B']) shiftCard(k, isToday && ((k === 'A' && h < 10) || (k === 'B' && h >= 10 && h < 19)));
  drawChart(); strip(); reportBlocks(); hoursTable(); models(); renderLogs();
}

function shiftCard(k, now) {
  const e = A.shifts[k], el = $('shift' + k);
  if (!e) { el.innerHTML = ''; return; }
  const c = E.CLS[e.cls];
  el.style.setProperty('--c', c.color);
  el.classList.toggle('now', now);
  el.innerHTML = `<h3>${esc(e.sh.name)} · ${E.hh(e.sh.from)}–${E.hh(e.sh.to)}</h3>
    <div class="st">${esc(E.DECIDE[k][e.cls])}</div>
    <p>${esc(E.shiftText(e))}</p>
    <div class="meta">Confianza ${esc(e.conf)} · ${e.agreeN} de ${e.modelsN} modelos coinciden · rango ±${(e.spread / 2).toFixed(1)} °C</div>`;
}

function strip() {
  const d = A.day.filter(h => h.hour >= 6);
  $('strip').innerHTML = d.map(h => `<div style="background:${E.CLS[h.cls].color}" title="${E.hh(h.hour)} ${esc(E.CLS[h.cls].label)}">${h.hour}</div>`).join('');
}

function drawChart() {
  const svg = $('chart'); const W = svg.clientWidth || 600, H = svg.clientHeight || 280;
  const d = A.day.filter(h => h.hour >= 6);
  const padL = 34, padR = 8, padT = 22, padB = 22;
  const vals = d.flatMap(h => [h.eff, h.tHi, h.tLo, h.dew_point_2m]).filter(x => x != null);
  const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals, settings.tol + settings.red) + 1);
  const n = d.length, cw = (W - padL - padR) / n;
  const x = i => padL + cw * (i + 0.5), y = v => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
  const line = (k, col, wd) => `<polyline fill="none" stroke="${col}" stroke-width="${wd}" stroke-linejoin="round" points="${d.map((h, i) => h[k] == null ? '' : `${x(i).toFixed(1)},${y(h[k]).toFixed(1)}`).join(' ')}"/>`;
  let s = '';
  d.forEach((h, i) => { s += `<rect x="${padL + cw * i}" y="${padT}" width="${cw + 0.5}" height="${H - padT - padB}" fill="${E.CLS[h.cls].color}" opacity=".16"/>`; });
  for (const k of ['A', 'B']) {
    const sh = E.SHIFTS[k], i0 = d.findIndex(h => h.hour === sh.from), i1 = d.findIndex(h => h.hour === sh.to);
    if (i0 < 0 || i1 < 0) continue;
    s += `<rect x="${x(i0)}" y="${padT - 18}" width="${x(i1) - x(i0)}" height="4" rx="2" fill="#fff" opacity=".8"/>
      <text x="${(x(i0) + x(i1)) / 2}" y="${padT - 2}" fill="#fff" font-size="12" text-anchor="middle" font-weight="700">${k === 'A' ? 'Turno 1' : 'Turno 2'}</text>`;
  }
  const step = hi - lo > 14 ? 4 : 2;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step)
    s += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="#fff" opacity=".1"/><text x="${padL - 6}" y="${y(v) + 4}" fill="#a9b2d8" font-size="11" text-anchor="end">${v}°</text>`;
  const tl = y(settings.tol);
  s += `<line x1="${padL}" x2="${W - padR}" y1="${tl}" y2="${tl}" stroke="#fff" stroke-dasharray="4 4" opacity=".55"/><text x="${W - padR - 2}" y="${tl - 4}" fill="#fff" font-size="11" text-anchor="end" opacity=".8">tolerancia ${settings.tol}°</text>`;
  const band = d.map((h, i) => `${x(i)},${y(h.tHi)}`).join(' ') + ' ' + d.map((h, i) => `${x(i)},${y(h.tLo)}`).reverse().join(' ');
  s += `<polygon points="${band}" fill="#fff" opacity=".14"/>`;
  s += line('dew_point_2m', '#4fc1c6', 2) + line('temperature_2m', '#f7e463', 2) + line('eff', '#ffffff', 3);
  d.forEach((h, i) => { if (h.hour % 3 === 0 || n < 12) s += `<text x="${x(i)}" y="${H - 6}" fill="#a9b2d8" font-size="11" text-anchor="middle">${h.hour}h</text>`; });
  if (selDate === today()) {
    const i = d.findIndex(h => h.hour === nowHour());
    if (i >= 0) s += `<line x1="${x(i)}" x2="${x(i)}" y1="${padT}" y2="${H - padB}" stroke="#4fc1c6" stroke-width="2"/><text x="${x(i) + 4}" y="${padT + 12}" fill="#4fc1c6" font-size="11">ahora</text>`;
  }
  const pk = d.indexOf(A.tr.peak);
  if (pk >= 0) s += `<circle cx="${x(pk)}" cy="${y(d[pk].eff)}" r="5" fill="#e8452c" stroke="#fff" stroke-width="2"/><text x="${x(pk)}" y="${y(d[pk].eff) - 9}" fill="#fff" font-size="12" font-weight="700" text-anchor="middle">${Math.round(d[pk].eff)}°</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = s;
}

function reportBlocks() {
  const blocks = ['A', 'M', 'B'].filter(k => A.shifts[k]).map(k => {
    const e = A.shifts[k];
    return `<div class="block" style="--c:${E.CLS[e.cls].color}"><h3>${k === 'A' ? 'Mañana' : k === 'M' ? 'Mediodía' : 'Tarde'} · ${E.hh(e.sh.from)} a ${E.hh(e.sh.to)}</h3>
      <span class="tag">${esc(E.DECIDE[k][e.cls])}</span><p>${esc(E.shiftText(e))}</p></div>`;
  });
  const v = E.verdict(A);
  const lines = E.report(A);
  const diff = modelDiffText();
  blocks.push(`<div class="concl"><h3>${esc(v.title)}</h3>${lines.map(l => `<p>${esc(l)}</p>`).join('')}<p>${esc(diff)}</p></div>`);
  $('report').innerHTML = blocks.join('');
  const S = A.summary, tr = A.tr;
  const conf = A.shifts.B ? A.shifts.B.conf : '–';
  const figs = [
    [`${E.f0(S.tMin)}° / ${E.f0(S.tMax)}°`, 'mínima / máxima'],
    [`${E.f0(S.appMax)}°`, 'sensación térmica máxima'],
    [`${E.f0(S.dpMax)}°`, 'punto de rocío máximo'],
    [tr.peak ? E.hh(tr.peak.hour) : '–', 'mayor incomodidad'],
    [tr.peak && tr.peak.cls === 'rojo' ? (tr.ease ? E.hh(tr.ease.hour) : 'sin alivio') : 'no hace falta', 'mejoría estimada'],
    [conf, 'confianza del segundo turno'],
    [`${S.rain.toFixed(1)} mm`, 'lluvia del día'],
    [`${E.f0(S.uvMax)}`, 'índice UV máximo'],
  ];
  $('figs').innerHTML = figs.map(f => `<div class="fig"><b>${esc(f[0])}</b><span>${esc(f[1])}</span></div>`).join('');
}

function modelDiffText() {
  const ms = Object.entries(A.perModel);
  if (ms.length < 2) return 'Solo un modelo disponible: no se puede medir la coincidencia.';
  const mx = ms.map(([id, p]) => ({ n: E.MODELS.find(m => m.id === id).name, t: p.tMax })).sort((a, b) => a.t - b.t);
  const lo = mx[0], hi = mx[mx.length - 1];
  const spread = hi.t - lo.t;
  if (spread <= 1.5) return `Los ${ms.length} modelos coinciden en la máxima (${E.f0(lo.t)}–${E.f0(hi.t)} °C).`;
  return `Los modelos discrepan ${spread.toFixed(1)} °C en la máxima: ${lo.n} es el más fresco (${E.f0(lo.t)} °C) y ${hi.n} el más cálido (${E.f0(hi.t)} °C).`;
}

function hoursTable() {
  const head = '<thead><tr><th>Hora</th><th>Estado</th><th>Manejo</th><th>Temp</th><th>Sensación</th><th>Rocío</th><th>Humedad</th><th>Nubes</th><th>Sol W/m²</th><th>Viento</th><th>Lluvia</th><th>Rango modelos</th><th>Motivos</th></tr></thead>';
  const inShift = h => (h.hour >= 7 && h.hour <= 11) || (h.hour >= 15 && h.hour <= 19);
  const rows = A.day.filter(h => h.hour >= 5).map(h => `<tr class="${inShift(h) ? 'shiftrow' : ''}">
    <td>${E.hh(h.hour)}</td><td class="cls"><span class="pill" style="--c:${E.CLS[h.cls].color}">${esc(E.CLS[h.cls].label)}</span></td>
    <td><b>${E.f0(h.eff)}°</b></td><td>${E.f0(h.temperature_2m)}°</td><td>${E.f0(h.apparent_temperature)}°</td><td>${E.f0(h.dew_point_2m)}°</td>
    <td>${E.f0(h.relative_humidity_2m)}%</td><td>${E.f0(h.cloud_cover)}%</td><td>${E.f0(h.shortwave_radiation)}</td>
    <td>${E.f0(h.wind_speed_10m)}${h.gMax ? ' / ' + E.f0(h.gMax) : ''}</td><td>${h.precipitation ? h.precipitation.toFixed(1) : '0'}${h.precipitation_probability != null ? ' · ' + E.f0(h.precipitation_probability) + '%' : ''}</td>
    <td>${E.f0(h.tLo)}–${E.f0(h.tHi)}°</td><td style="text-align:left">${esc(h.why.join(', '))}</td></tr>`).join('');
  $('hours').innerHTML = head + '<tbody>' + rows + '</tbody>';
}

function models() {
  const ms = Object.entries(A.perModel);
  const missing = E.MODELS.filter(m => !A.perModel[m.id]).map(m => m.name);
  $('modelNote').textContent = `Barras: rango mínima–máxima de cada modelo para el día; la línea marca la máxima de consenso (${E.f0(A.summary.tMax)} °C). ` +
    'El consenso descarta los valores atípicos y pondera: ECMWF 1,0 · ICON 0,9 · UKMO 0,85 · GFS y Météo-France 0,7 · GEM 0,6.' +
    (missing.length ? ` Sin datos hoy: ${missing.join(', ')}.` : '');
  const lo = Math.min(...ms.map(([, p]) => p.tMin)) - 1, hi = Math.max(...ms.map(([, p]) => p.tMax)) + 1;
  const pc = v => ((v - lo) / (hi - lo) * 100).toFixed(1);
  const bars = ms.map(([id, p]) => {
    const m = E.MODELS.find(q => q.id === id);
    const col = p.tMax >= settings.tol + settings.red ? 'var(--r)' : p.tMax > settings.tol ? 'var(--y)' : 'var(--g)';
    return `<div class="mrow"><div class="nm">${esc(m.name)}<small>${esc(m.org)}</small></div>
      <div class="track"><i style="left:${pc(p.tMin)}%;width:${(pc(p.tMax) - pc(p.tMin)).toFixed(1)}%;--c:${col}"></i><b style="left:${pc(A.summary.tMax)}%"></b></div>
      <div class="v">${E.f0(p.tMax)}°</div></div>`;
  }).join('');
  const pill = e => e ? `<span class="pill" style="--c:${E.CLS[e.cls].color}">${esc(E.CLS[e.cls].label)}</span>` : '–';
  const out = {}; A.day.forEach(h => (h.outliers || []).forEach(id => { out[id] = (out[id] || 0) + 1; }));
  const table = `<div class="scroll mtable"><table class="stack"><thead><tr><th>Modelo</th><th>Máx</th><th>Hora</th><th>Rocío máx</th><th>Lluvia</th><th>Turno 1</th><th>Turno 2</th><th>Horas atípicas</th></tr></thead><tbody>` +
    ms.map(([id, p]) => `<tr><td>${esc(E.MODELS.find(q => q.id === id).name)}</td><td>${E.f0(p.tMax)}°</td><td>${E.hh(p.hMax)}</td><td>${E.f0(p.dpMax)}°</td><td>${p.rain.toFixed(1)} mm</td><td>${pill(p.A)}</td><td>${pill(p.B)}</td><td>${out[id] || 0}</td></tr>`).join('') +
    `<tr><td><b>Consenso</b></td><td><b>${E.f0(A.summary.tMax)}°</b></td><td>${A.tr.peak ? E.hh(A.tr.peak.hour) : '–'}</td><td>${E.f0(A.summary.dpMax)}°</td><td>${A.summary.rain.toFixed(1)} mm</td><td>${pill(A.shifts.A)}</td><td>${pill(A.shifts.B)}</td><td></td></tr></tbody></table></div>`;
  $('models').innerHTML = bars + table;
}

/* ---------- predicciones guardadas y diario ---------- */
function savePred(a) {
  if (a.lead > 1) return;
  const preds = store.get('preds', {});
  const pick = e => e && { cls: e.cls, avg: +e.avg.toFixed(2), peak: +e.peak.eff.toFixed(1),
    tAvg: +(e.hours.reduce((s, h) => s + h.temperature_2m, 0) / e.hours.length).toFixed(1), dp: +e.dpMax.toFixed(1) };
  preds[a.date] = { A: pick(a.shifts.A), B: pick(a.shifts.B), at: fetchedAt,
    hourly: a.day.map(h => [h.hour, +h.temperature_2m.toFixed(1), h.dew_point_2m != null ? +h.dew_point_2m.toFixed(1) : null]) };
  const keys = Object.keys(preds).sort(); while (keys.length > 120) delete preds[keys.shift()];
  store.set('preds', preds);
}

function renderLogs() {
  const logs = store.get('logs', []), preds = store.get('preds', {});
  const heat = ['Cómodo', 'Moderado', 'Intenso'];
  $('logTable').innerHTML = logs.length ? '<thead><tr><th>Fecha</th><th>Turno</th><th>Previsto</th><th>Manejo prev.</th><th>Sentiste</th><th>Calor</th><th>Detalles</th><th></th></tr></thead><tbody>' +
    logs.map((l, i) => {
      const p = preds[l.date] && preds[l.date][l.shift];
      const det = [l.sky, l.hum && 'humedad', l.phone && 'teléfono caliente', l.done ? 'completo' : 'cortado', l.note].filter(Boolean).join(' · ');
      return `<tr><td>${esc(l.date)}</td><td>${l.shift === 'A' ? 'Mañana' : 'Tarde'}</td><td>${p ? `<span class="pill" style="--c:${E.CLS[p.cls].color}">${esc(E.CLS[p.cls].label)}</span>` : '–'}</td>
        <td>${p ? esc(p.avg.toFixed(1)) + '°' : '–'}</td><td>${l.temp != null ? esc(l.temp) + '°' : '–'}</td><td>${esc(heat[l.heat])}</td><td style="text-align:left">${esc(det)}</td>
        <td><button type="button" class="ghost" data-del="${i}">Borrar</button></td></tr>`;
    }).reverse().join('') + '</tbody>' : '';
  const c = E.calibrate(logs, preds, settings);
  let h = '';
  if (!logs.length) h = '<p><b>Todavía no hay jornadas registradas.</b> Después de 3 turnos registrados la página empieza a sugerir tu tolerancia real.</p>';
  else if (c.n < 3) h = `<p>${c.n} de 3 jornadas con pronóstico guardado. Faltan ${3 - c.n} para sugerir un ajuste.</p>`;
  else {
    const d = c.suggest - settings.tol;
    h = `<p><b>Tolerancia sugerida: ${c.suggest} °C</b> de manejo (actual ${settings.tol} °C), según ${c.n} jornadas.</p>` +
      (Math.abs(d) >= 0.5 ? `<p>${d > 0 ? 'Venís aguantando más calor del que prevé la página.' : 'El calor te afecta antes de lo que prevé la página.'}</p><button type="button" id="applyCal">Aplicar ${c.suggest} °C</button>` : '<p>Los umbrales actuales coinciden con tu experiencia.</p>');
  }
  if (c.bias != null) h += `<p>La temperatura que anotaste difiere del pronóstico en ${c.bias > 0 ? '+' : ''}${c.bias.toFixed(1)} °C en promedio (${c.nBias} registros): el auto parado al sol suma calor que la estación no mide.</p>`;
  $('calib').innerHTML = h;
  const ap = $('applyCal'); if (ap) ap.onclick = () => { settings.tol = c.suggest; store.set('settings', settings); fillSettings(); render(); };
}

function fillSettings() {
  $('sTol').value = settings.tol; $('sMorn').value = settings.morn; $('sDpG').value = settings.dpG;
  $('sDpR').value = settings.dpR; $('sRed').value = settings.red; $('sGust').value = settings.gust;
}

/* ---------- eventos ---------- */
$('day').addEventListener('change', e => { selDate = e.target.value; render(); });
$('refresh').addEventListener('click', () => load(true));
$('lDate').value = today();
$('lShift').value = nowHour() >= 13 ? 'B' : 'A';
$('logForm').addEventListener('submit', e => {
  e.preventDefault();
  const logs = store.get('logs', []);
  const t = $('lTemp').value;
  logs.push({ date: $('lDate').value, shift: $('lShift').value, temp: t === '' ? null : +t, heat: +$('lHeat').value,
    sky: $('lSky').value, hum: $('lHum').checked, phone: $('lPhone').checked, done: $('lDone').checked,
    note: $('lNote').value.trim(), at: Date.now() });
  logs.sort((a, b) => (a.date + a.shift).localeCompare(b.date + b.shift));
  store.set('logs', logs);
  $('lTemp').value = ''; $('lNote').value = '';
  renderLogs();
});
$('logTable').addEventListener('click', e => {
  const i = e.target.dataset && e.target.dataset.del; if (i == null) return;
  if (e.target.textContent !== '¿Seguro?') { e.target.textContent = '¿Seguro?'; return; }
  const logs = store.get('logs', []); logs.splice(+i, 1); store.set('logs', logs); renderLogs();
});
$('setForm').addEventListener('submit', e => {
  e.preventDefault();
  const n = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) ? v : d; };
  settings = { tol: n('sTol', 25), morn: n('sMorn', 1), dpG: n('sDpG', 18), dpR: n('sDpR', 21), red: n('sRed', 3), gust: n('sGust', 65) };
  store.set('settings', settings); if (parsed) render();
});
$('resetSet').addEventListener('click', () => { settings = Object.assign({}, E.DEFAULTS); store.set('settings', settings); fillSettings(); if (parsed) render(); });
$('exportBtn').addEventListener('click', async ev => {
  const data = JSON.stringify({ logs: store.get('logs', []), preds: store.get('preds', {}), settings });
  try { await navigator.clipboard.writeText(data); ev.target.textContent = 'Copiado'; }
  catch { $('importBox').hidden = false; $('importBox').value = data; ev.target.textContent = 'Copialo desde el cuadro'; }
});
$('importBtn').addEventListener('click', () => {
  const box = $('importBox');
  if (box.hidden || !box.value.trim()) { box.hidden = false; box.value = ''; box.focus(); return; }
  try {
    const d = JSON.parse(box.value);
    if (Array.isArray(d.logs)) store.set('logs', d.logs);
    if (d.preds) store.set('preds', Object.assign(store.get('preds', {}), d.preds));
    if (d.settings) { settings = Object.assign({}, E.DEFAULTS, d.settings); store.set('settings', settings); fillSettings(); }
    box.hidden = true; box.value = ''; if (parsed) render(); else renderLogs();
  } catch { box.value = 'El texto no es un historial válido. ' + box.value; }
});
const ro = new ResizeObserver(() => { if (A) drawChart(); }); ro.observe($('chart'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && fetchedAt && Date.now() - fetchedAt > 30 * 60e3) load(); });
setInterval(() => { if (!document.hidden) load(); }, 60 * 60e3);

fillSettings();
renderLogs();
load();
}
