/* Motor de análisis: sin DOM, se puede probar con Node. */
(function (root) {
'use strict';

const LOC = { name: 'CABA', lat: -34.61, lon: -58.44, tz: 'America/Argentina/Buenos_Aires' };

// Peso relativo de cada modelo para CABA. ECMWF primero por su historial global;
// GFS más bajo por su sesgo cálido/húmedo en verano rioplatense. Ajustables.
const MODELS = [
  { id: 'ecmwf_ifs025',        name: 'ECMWF',       org: 'Centro Europeo · 25 km', w: 1.0 },
  { id: 'icon_seamless',       name: 'ICON',        org: 'DWD Alemania · 13 km',   w: 0.9 },
  { id: 'ukmo_seamless',       name: 'UKMO',        org: 'Met Office · 10 km',     w: 0.85 },
  { id: 'gfs_seamless',        name: 'GFS',         org: 'NOAA EE. UU. · 13 km',   w: 0.7 },
  { id: 'meteofrance_seamless',name: 'Météo-France',org: 'ARPEGE · 25 km',         w: 0.7 },
  { id: 'gem_seamless',        name: 'GEM',         org: 'Canadá · 15 km',         w: 0.6 },
];

const VARS = ['temperature_2m','apparent_temperature','relative_humidity_2m','dew_point_2m',
  'shortwave_radiation','cloud_cover','wind_speed_10m','wind_gusts_10m','precipitation',
  'precipitation_probability','weather_code','uv_index'];

const DEFAULTS = { tol: 25, morn: 1, dpG: 18, dpR: 21, red: 3, gust: 65 };

const SHIFTS = {
  A: { id: 'A', name: 'Primer turno', from: 7, to: 11, morning: true },
  M: { id: 'M', name: 'Mediodía', from: 11, to: 15, morning: false },
  B: { id: 'B', name: 'Segundo turno', from: 15, to: 19, morning: false },
};

const CLS = {
  verde:    { label: 'Favorable',     color: 'var(--g)', rank: 0 },
  amarillo: { label: 'Intermedio',    color: 'var(--y)', rank: 1 },
  rojo:     { label: 'Desfavorable',  color: 'var(--r)', rank: 2 },
  peligro:  { label: 'Peligroso',     color: 'var(--p)', rank: 3 },
};

function buildUrl(days) {
  const p = new URLSearchParams({
    latitude: LOC.lat, longitude: LOC.lon, timezone: LOC.tz,
    hourly: VARS.join(','), models: MODELS.map(m => m.id).join(','),
    forecast_days: String(days || 3), wind_speed_unit: 'kmh',
  });
  return 'https://api.open-meteo.com/v1/forecast?' + p.toString();
}

/* ---------- parseo ---------- */
function parse(json) {
  const H = json.hourly || {};
  const times = H.time || [];
  const per = {};
  for (const m of MODELS) {
    const d = {}; let any = false;
    for (const v of VARS) {
      const arr = H[v + '_' + m.id] || (MODELS.length === 1 ? H[v] : null);
      d[v] = arr || times.map(() => null);
      if (arr && v === 'temperature_2m' && arr.some(x => x != null)) any = true;
    }
    if (any) per[m.id] = d;
  }
  return { times, per };
}

/* ---------- estadística ---------- */
function median(a) { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }

// Combina valores de modelos: descarta atípicos frente a la mediana y pondera el resto.
function combine(vals, tolAbs) {
  const ok = vals.filter(x => x.v != null && isFinite(x.v));
  if (!ok.length) return { v: null, lo: null, hi: null, n: 0, out: [] };
  const med = median(ok.map(x => x.v));
  const mad = median(ok.map(x => Math.abs(x.v - med))) || 0;
  const lim = Math.max(tolAbs, 2.5 * mad);
  const keep = ok.filter(x => Math.abs(x.v - med) <= lim);
  const out = ok.filter(x => Math.abs(x.v - med) > lim).map(x => x.id);
  const W = keep.reduce((s, x) => s + x.w, 0);
  const v = keep.reduce((s, x) => s + x.v * x.w, 0) / W;
  return { v, lo: Math.min(...ok.map(x => x.v)), hi: Math.max(...ok.map(x => x.v)), n: ok.length, out };
}

const TOLS = { temperature_2m: 2.5, apparent_temperature: 3, dew_point_2m: 2.5, relative_humidity_2m: 15,
  shortwave_radiation: 250, cloud_cover: 40, wind_speed_10m: 8, wind_gusts_10m: 15, precipitation: 3,
  precipitation_probability: 40, uv_index: 3 };

function consensus(parsed) {
  const { times, per } = parsed;
  const ids = Object.keys(per);
  const wOf = id => MODELS.find(m => m.id === id).w;
  return times.map((t, i) => {
    const h = { time: t, hour: +t.slice(11, 13), date: t.slice(0, 10) };
    for (const v of VARS) {
      if (v === 'weather_code') continue;
      const c = combine(ids.map(id => ({ id, w: wOf(id), v: per[id][v][i] })), TOLS[v] || 3);
      h[v] = c.v;
      if (v === 'temperature_2m') { h.tLo = c.lo; h.tHi = c.hi; h.nModels = c.n; h.outliers = c.out; }
      if (v === 'precipitation') h.pMax = c.hi;
      if (v === 'wind_gusts_10m') h.gMax = c.hi;
    }
    // tormenta: fracción ponderada de modelos que la prevén
    let wt = 0, ws = 0, hail = false;
    for (const id of ids) {
      const c = per[id].weather_code[i]; if (c == null) continue;
      wt += wOf(id); if (c >= 95) ws += wOf(id); if (c === 96 || c === 99) hail = true;
    }
    h.storm = wt ? ws / wt : 0; h.hail = hail;
    h.spread = h.tHi != null ? h.tHi - h.tLo : null;
    return h;
  });
}

// Serie de un solo modelo con el mismo formato (para comparar clasificaciones).
function modelSeries(parsed, id, cons) {
  const d = parsed.per[id];
  return parsed.times.map((t, i) => {
    const h = { time: t, hour: +t.slice(11, 13), date: t.slice(0, 10) };
    for (const v of VARS) h[v] = d[v][i] != null ? d[v][i] : (cons[i] ? cons[i][v] : null);
    h.storm = d.weather_code[i] >= 95 ? 1 : 0; h.hail = d.weather_code[i] === 96 || d.weather_code[i] === 99;
    h.gMax = h.wind_gusts_10m; h.pMax = h.precipitation;
    return h;
  });
}

/* ---------- confort térmico ---------- */
// Temperatura equivalente dentro de un auto sin aire, ventanas abiertas.
function drivingTemp(h) {
  const T = h.temperature_2m; if (T == null) return null;
  const td = h.dew_point_2m != null ? h.dew_point_2m : T - 8;
  const humid = td > 16 ? 0.45 * (td - 16) : 0;                 // sudor que no evapora
  const sun = 3.0 * Math.min(1, (h.shortwave_radiation || 0) / 1000); // techo y vidrios al sol
  const ws = h.wind_speed_10m || 0;
  const wind = ws > 8 ? -Math.min(2, 0.06 * (ws - 8)) : 0;       // aire que entra por la ventana
  return { v: T + humid + sun + wind, humid, sun, wind };
}

function classifyHour(h, s) {
  s = s || DEFAULTS;
  const e = drivingTemp(h);
  const tolH = s.tol + (h.hour <= 11 ? s.morn : 0);
  const td = h.dew_point_2m;
  const why = [];
  let cls;
  const danger = (h.storm >= 0.4) || h.hail || (h.gMax || 0) >= s.gust || (h.pMax || 0) >= 8;
  if (danger) {
    cls = 'peligro';
    if (h.storm >= 0.4) why.push('tormenta');
    if (h.hail) why.push('posible granizo');
    if ((h.gMax || 0) >= s.gust) why.push('ráfagas fuertes');
    if ((h.pMax || 0) >= 8) why.push('lluvia intensa');
  } else if (e.v >= tolH + s.red || (td != null && td >= s.dpR)) {
    cls = 'rojo';
  } else if (e.v <= tolH && (td == null || td <= s.dpG)) {
    cls = 'verde';
  } else cls = 'amarillo';
  if (td != null && td >= s.dpR) why.push('bochorno');
  if (e.sun >= 2) why.push('sol fuerte');
  if (e.humid >= 1.5 && !why.includes('bochorno')) why.push('humedad');
  if (e.wind <= -1) why.push('viento que alivia');
  if ((h.precipitation || 0) >= 1 && cls !== 'peligro') why.push('lluvia');
  return { cls, eff: e.v, parts: e, tolH, why };
}

function annotate(hours, s) { return hours.map(h => Object.assign({}, h, classifyHour(h, s))); }

/* ---------- turnos ---------- */
function shiftHours(day, sh) { return day.filter(h => h.hour >= sh.from && h.hour <= sh.to); }

function evalShift(day, sh, s) {
  s = s || DEFAULTS;
  const hs = shiftHours(day, sh);
  if (!hs.length) return null;
  const n = hs.length;
  const count = k => hs.filter(h => h.cls === k).length;
  const red = count('rojo'), yel = count('amarillo'), dang = count('peligro');
  const peak = hs.reduce((a, b) => (b.eff > a.eff ? b : a));
  const avg = hs.reduce((a, b) => a + b.eff, 0) / n;
  let cls;
  if (dang) cls = 'peligro';
  else if (red / n >= 0.4 || peak.eff >= peak.tolH + s.red + 2) cls = 'rojo';
  else if (red || yel) cls = 'amarillo';
  else cls = 'verde';
  const spread = hs.reduce((a, b) => a + (b.spread || 0), 0) / n;
  const why = [...new Set(hs.flatMap(h => h.why))];
  return { sh, cls, red, yel, dang, n, peak, avg, spread, why, hours: hs,
    tMin: Math.min(...hs.map(h => h.temperature_2m)), tMax: Math.max(...hs.map(h => h.temperature_2m)),
    dpMax: Math.max(...hs.map(h => h.dew_point_2m ?? -99)) };
}

function confidence(spread, agree, lead) {
  let score = spread <= 1.5 ? 3 : spread <= 3 ? 2 : 1;
  if (agree != null) score += agree >= 0.8 ? 0 : agree >= 0.6 ? -0.5 : -1;
  if (lead >= 2) score -= 0.5;
  return score >= 2.5 ? 'alta' : score >= 1.5 ? 'media' : 'baja';
}

/* ---------- transición del día ---------- */
function transitions(day, s) {
  const d = day.filter(h => h.hour >= 6 && h.hour <= 23);
  if (!d.length) return {};
  const tol = s.tol;
  const rise = d.find(h => h.eff > tol);
  const peak = d.reduce((a, b) => (b.eff > a.eff ? b : a));
  const after = d.filter(h => h.hour > peak.hour);
  const ease = after.find(h => h.cls === 'verde' || h.cls === 'amarillo');
  const green = after.find(h => h.cls === 'verde');
  // ventana alternativa a la noche (19–23)
  let win = null, run = [];
  for (const h of d.filter(h => h.hour >= 15)) {
    if (h.cls === 'verde' || (h.cls === 'amarillo' && h.eff <= tol + 1.5)) { run.push(h); if (!win || run.length > win.length) win = run.slice(); }
    else run = [];
  }
  return { rise, peak, ease, green, window: win && win.length >= 2 ? win : null,
    easesBy19: !!(ease && ease.hour <= 19) };
}

/* ---------- análisis completo ---------- */
function analyze(parsed, date, s, todayStr) {
  s = Object.assign({}, DEFAULTS, s || {});
  const cons = consensus(parsed);
  const day = annotate(cons.filter(h => h.date === date), s);
  if (!day.length) return null;
  const lead = todayStr ? Math.round((Date.parse(date) - Date.parse(todayStr)) / 864e5) : 0;
  const shifts = {};
  const perModel = {};
  for (const id of Object.keys(parsed.per)) {
    const md = annotate(modelSeries(parsed, id, cons).filter(h => h.date === date), s);
    perModel[id] = { day: md, A: evalShift(md, SHIFTS.A, s), B: evalShift(md, SHIFTS.B, s),
      tMax: Math.max(...md.map(h => h.temperature_2m ?? -99)),
      tMin: Math.min(...md.map(h => h.temperature_2m ?? 99)),
      hMax: md.reduce((a, b) => ((b.temperature_2m ?? -99) > (a.temperature_2m ?? -99) ? b : a)).hour,
      dpMax: Math.max(...md.map(h => h.dew_point_2m ?? -99)),
      rain: md.reduce((a, b) => a + (b.precipitation || 0), 0) };
  }
  for (const k of ['A', 'M', 'B']) {
    const e = evalShift(day, SHIFTS[k], s); if (!e) continue;
    const ms = Object.values(perModel).map(p => p[k] || evalShift(p.day, SHIFTS[k], s)).filter(Boolean);
    e.agree = ms.length ? ms.filter(m => m.cls === e.cls).length / ms.length : null;
    e.agreeN = ms.filter(m => m.cls === e.cls).length; e.modelsN = ms.length;
    e.conf = confidence(e.spread, e.agree, lead);
    shifts[k] = e;
  }
  const tr = transitions(day, s);
  const all = day;
  const summary = {
    tMin: Math.min(...all.map(h => h.temperature_2m)), tMax: Math.max(...all.map(h => h.temperature_2m)),
    appMax: Math.max(...all.map(h => h.apparent_temperature ?? -99)),
    dpMax: Math.max(...all.map(h => h.dew_point_2m ?? -99)),
    rain: all.reduce((a, b) => a + (b.precipitation || 0), 0),
    uvMax: Math.max(...all.map(h => h.uv_index ?? 0)),
    spreadMax: Math.max(...all.filter(h => h.hour >= 7 && h.hour <= 19).map(h => h.spread || 0)),
  };
  return { date, lead, day, shifts, tr, perModel, summary, settings: s };
}

/* ---------- textos ---------- */
const f0 = x => (x == null || !isFinite(x) ? '–' : Math.round(x).toString());
const hh = h => String(h).padStart(2, '0') + ':00';

const DECIDE = {
  A: { verde: 'Salir', amarillo: 'Salir con cautela', rojo: 'No conviene salir', peligro: 'No salir' },
  M: { verde: 'Se puede seguir', amarillo: 'Pausa recomendada', rojo: 'Evitar trabajar', peligro: 'Evitar circular' },
  B: { verde: 'Quedarse en CABA', amarillo: 'Decidir con cautela', rojo: 'Volver a Morón', peligro: 'Volver a Morón' },
};

function whyText(why) {
  if (!why.length) return '';
  const w = why.slice(0, 3);
  return w.length === 1 ? w[0] : w.slice(0, -1).join(', ') + ' y ' + w[w.length - 1];
}

function shiftText(e) {
  const k = e.sh.id; const r = `${f0(e.tMin)}–${f0(e.tMax)} °C, manejo hasta ${f0(e.peak.eff)} °C a las ${hh(e.peak.hour)}`;
  const w = whyText(e.why.filter(x => x !== 'viento que alivia'));
  const relief = e.why.includes('viento que alivia') ? ' El viento ayuda a ventilar.' : '';
  if (e.cls === 'peligro') return `Riesgo para conducir: ${whyText(e.why.filter(x => ['tormenta','posible granizo','ráfagas fuertes','lluvia intensa'].includes(x)))}. ${k === 'A' ? 'Conviene no salir de Morón o esperar a que pase.' : 'Conviene no quedarse en la calle.'} (${r}.)`;
  if (k === 'A') {
    if (e.cls === 'verde') return `Mañana fresca y tolerable: ${r}. Se recomienda hacer el primer turno.${relief}`;
    if (e.cls === 'amarillo') return `Mañana tibia: ${r}${w ? '; pesa ' + w : ''}. Tolerable, conviene arrancar temprano y cortar si molesta.${relief}`;
    return `Calor ya desde temprano: ${r}${w ? '; ' + w : ''}. No conviene viajar desde Morón para este turno.`;
  }
  if (k === 'M') {
    if (e.cls === 'verde') return `El mediodía no castiga: ${r}. Se puede extender el turno si hay demanda.`;
    if (e.cls === 'amarillo') return `Sube el calor: ${r}${w ? '; ' + w : ''}. Mejor una pausa a la sombra que manejar de corrido.`;
    return `Pico de calor: ${r}${w ? '; ' + w : ''}. Conviene evitar la exposición prolongada.`;
  }
  if (e.cls === 'verde') return `Tarde favorable de punta a punta: ${r}. Conviene quedarse en CABA y hacer el segundo turno.${relief}`;
  if (e.cls === 'amarillo') return `Tarde intermedia: ${r}${w ? '. Lo que puede incomodar: ' + w : ''}. Podés hacerlo con pausas; si a las 11:00 ya sentís cansancio, volvé.${relief}`;
  return `Condiciones desfavorables para manejar sin aire: ${r}${w ? '; ' + w : ''}. Conviene volver a Morón y usar la tarde para descansar o estudiar.`;
}

function verdict(a) {
  const A = a.shifts.A, B = a.shifts.B; if (!A || !B) return { title: 'Sin datos suficientes', sub: '' };
  const ok = c => c === 'verde' || c === 'amarillo';
  let title;
  if (A.cls === 'peligro' || B.cls === 'peligro') title = A.cls === 'peligro' && B.cls === 'peligro' ? 'Día peligroso: no salir' : A.cls === 'peligro' ? 'Mañana peligrosa; revisar la tarde' : 'Hacé la mañana y volvé antes de la tarde';
  else if (A.cls === 'verde' && B.cls === 'verde') title = 'Día completo: dos turnos';
  else if (ok(A.cls) && ok(B.cls)) title = 'Dos turnos posibles, con cautela';
  else if (ok(A.cls) && B.cls === 'rojo') title = 'Solo el turno de la mañana';
  else if (A.cls === 'rojo' && ok(B.cls)) title = 'Mejor trabajar a la tarde';
  else title = 'Día para quedarse en casa';
  const tr = a.tr; const bits = [];
  if (tr.peak) bits.push(`Pico a las ${hh(tr.peak.hour)} con ${f0(tr.peak.temperature_2m)} °C (manejo ${f0(tr.peak.eff)} °C)`);
  if (tr.ease && tr.peak && tr.peak.cls === 'rojo') bits.push(`alivio desde las ${hh(tr.ease.hour)}`);
  if (tr.window && B.cls === 'rojo') bits.push(`ventana a la noche ${hh(tr.window[0].hour)}–${hh(tr.window[tr.window.length - 1].hour)}`);
  return { title, sub: bits.join(' · ') + (bits.length ? '.' : '') };
}

function report(a) {
  const tr = a.tr, s = a.settings; const lines = [];
  if (tr.rise) lines.push(`El calor supera tu tolerancia (${s.tol} °C de manejo) a las ${hh(tr.rise.hour)}.`);
  else lines.push('En ningún momento se supera tu tolerancia de referencia.');
  if (tr.peak) lines.push(`Momento más incómodo: ${hh(tr.peak.hour)}, ${f0(tr.peak.temperature_2m)} °C con rocío de ${f0(tr.peak.dew_point_2m)} °C.`);
  if (tr.peak && tr.peak.cls === 'rojo') {
    if (tr.ease) lines.push(`Mejora desde las ${hh(tr.ease.hour)}${tr.easesBy19 ? ', antes del fin del segundo turno' : ', recién después de las 19:00'}${tr.green ? `; vuelve a verde a las ${hh(tr.green.hour)}` : ''}.`);
    else lines.push('No mejora antes de la medianoche.');
  }
  if (tr.window && a.shifts.B && a.shifts.B.cls !== 'verde') lines.push(`Ventana alternativa: ${hh(tr.window[0].hour)} a ${hh(tr.window[tr.window.length - 1].hour)}.`);
  return lines;
}

/* ---------- calibración ---------- */
// Cada registro implica una tolerancia: si estuviste cómodo con X °C, tu tolerancia es al menos X.
function calibrate(logs, preds, s) {
  s = Object.assign({}, DEFAULTS, s || {});
  const pts = [];
  for (const l of logs) {
    const p = preds[l.date] && preds[l.date][l.shift]; if (!p) continue;
    const base = p.avg - (l.shift === 'A' ? s.morn : 0);
    let implied;
    if (l.heat === 0 && l.done) implied = base + 0.5;
    else if (l.heat === 0) implied = base;
    else if (l.heat === 1) implied = base - s.red / 2 + (l.done ? 0.5 : -0.5);
    else implied = base - s.red - (l.done ? 0 : 1);
    if (l.hum) implied -= 0.3;
    pts.push({ date: l.date, shift: l.shift, implied, pred: p });
  }
  const bias = logs.filter(l => l.temp != null && preds[l.date] && preds[l.date][l.shift])
    .map(l => l.temp - preds[l.date][l.shift].tAvg);
  const res = { n: pts.length, pts, bias: bias.length ? bias.reduce((a, b) => a + b, 0) / bias.length : null, nBias: bias.length };
  if (pts.length >= 3) {
    const recent = pts.slice(-20).map(p => p.implied);
    const m = median(recent);
    res.suggest = Math.round(Math.max(s.tol - 3, Math.min(s.tol + 3, m)) * 2) / 2;
  }
  return res;
}

const api = { LOC, MODELS, VARS, DEFAULTS, SHIFTS, CLS, DECIDE, buildUrl, parse, consensus, combine,
  drivingTemp, classifyHour, evalShift, transitions, analyze, shiftText, verdict, report, calibrate, hh, f0 };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(this);
