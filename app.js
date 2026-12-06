/* Servicios — registro de facturas de servicios
   Datos: localStorage (caché) + data.json en un repo privado de GitHub (sync). */
'use strict';

// ---------- Constantes ----------
// Orden = orden de apilado y de paleta (validada para daltonismo en fondo oscuro). No reordenar.
const CATS = [
  { key: 'internet',    name: 'Internet',    color: '#338ced' },
  { key: 'gas',         name: 'Gas',         color: '#e76624' },
  { key: 'agua',        name: 'Agua',        color: '#00a888' },
  { key: 'luz',         name: 'Luz',         color: '#d28e05' },
  { key: 'aquaservice', name: 'Aquaservice', color: '#e24d8b' },
  { key: 'gasExtra',    name: 'Gas extra',   color: '#0aac23' },
  { key: 'otros',       name: 'Otros',       color: '#9887ef' },
];
const CAT = Object.fromEntries(CATS.map(c => [c.key, c]));
const ROW_ORDER = ['internet', 'luz', 'gas', 'agua', 'aquaservice', 'gasExtra'];
const LS = { data: 'servicios.data', cfg: 'servicios.cfg', dirty: 'servicios.dirty', local: 'servicios.localOnly' };
const DEFAULT_REPO = 'lautarovolcan/servicios-data';
const DATA_PATH = 'data.json';
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=Servicios+app&description=Lee+y+escribe+data.json+en+servicios-data&contents=write';
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// ---------- Utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isNum = v => typeof v === 'number' && isFinite(v);
const round2 = n => Math.round(n * 100) / 100;

const fmtCache = {};
function eur(n, dec) {
  if (!isNum(n)) return '—';
  const d = dec ?? (Math.abs(n % 1) > 0.004 ? 2 : 0);
  const f = fmtCache[d] ??= new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d });
  return f.format(n);
}
const eur0 = n => eur(n, 0);
const numInput = n => !isNum(n) ? '' : (Number.isInteger(round2(n)) ? String(round2(n)) : round2(n).toFixed(2).replace('.', ','));
function parseAmount(s) {
  const t = String(s).replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (t === '') return '';
  const n = Number(t);
  return isFinite(n) && n >= 0 ? round2(n) : NaN;
}

const pad = n => String(n).padStart(2, '0');
const keyOf = (y, m) => `${y}-${pad(m)}`;          // m: 1..12
const ym = k => { const [y, m] = k.split('-').map(Number); return { y, m }; };
function addMonths(k, n) { const { y, m } = ym(k); const d = new Date(y, m - 1 + n, 1); return keyOf(d.getFullYear(), d.getMonth() + 1); }
function nowKey() { const d = new Date(); return keyOf(d.getFullYear(), d.getMonth() + 1); }
const monthName = k => MONTHS[ym(k).m - 1];
const monthShort = k => MONTHS_SHORT[ym(k).m - 1];
function rangeKeys(from, to) { const out = []; for (let k = from; k <= to; k = addMonths(k, 1)) out.push(k); return out; }
const uid = () => Math.random().toString(36).slice(2, 9);

// ---------- Estado ----------
const emptyData = () => ({ version: 1, defaultPeople: 5, settingsUpdatedAt: 0, months: {} });
function loadJSON(k, fb) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fb; } catch { return fb; } }
function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio / modo privado */ } }

const state = {
  data: loadJSON(LS.data, null) || emptyData(),
  cfg: loadJSON(LS.cfg, {}) || {},
  dirty: loadJSON(LS.dirty, false),
  view: 'month',
  month: nowKey(),
  range: '12',
  sha: null,
  sync: 'idle',
};

function persist() { saveJSON(LS.data, state.data); }
function markDirty() { state.dirty = true; saveJSON(LS.dirty, true); persist(); scheduleSync(); setSync(); }

// ---------- Modelo ----------
function getMonth(k) { return state.data.months[k] || null; }
function ensureMonth(k) {
  let m = state.data.months[k];
  if (!m) m = state.data.months[k] = { people: state.data.defaultPeople || 5, bills: {}, others: [], updatedAt: 0 };
  return m;
}
function touch(m) { m.updatedAt = Date.now(); }
function monthTotal(m) {
  if (!m) return 0;
  let t = 0;
  for (const v of Object.values(m.bills || {})) if (isNum(v)) t += v;
  for (const o of m.others || []) if (isNum(o.amount)) t += o.amount;
  return round2(t);
}
function monthCat(m, key) {
  if (!m) return 0;
  if (key === 'otros') return round2((m.others || []).reduce((s, o) => s + (isNum(o.amount) ? o.amount : 0), 0));
  return isNum(m.bills?.[key]) ? m.bills[key] : 0;
}
function pendingList(m) {
  if (!m) return [];
  const p = ROW_ORDER.filter(k => k in (m.bills || {}) && m.bills[k] === null).map(k => CAT[k].name);
  for (const o of m.others || []) if (!isNum(o.amount)) p.push(o.label || 'Otro');
  return p;
}
const share = m => monthTotal(m) / Math.max(1, m?.people || state.data.defaultPeople || 1);
const monthHasData = m => m && (Object.keys(m.bills || {}).length || (m.others || []).length);
function sortedKeys() { return Object.keys(state.data.months).filter(k => monthHasData(state.data.months[k])).sort(); }
function prevValue(k, cat) {
  const keys = sortedKeys().filter(x => x < k).reverse();
  for (const x of keys) { const v = state.data.months[x].bills?.[cat]; if (isNum(v)) return { k: x, v }; }
  return null;
}

// ---------- Navegación ----------
function go(view) {
  state.view = view;
  document.body.dataset.view = view;
  render();
  if (!isDesktop()) window.scrollTo({ top: 0 });
}
const isDesktop = () => matchMedia('(min-width: 1024px)').matches;

$$('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
$('#prevMonth').addEventListener('click', () => { state.month = addMonths(state.month, -1); renderMonth(); });
$('#nextMonth').addEventListener('click', () => { state.month = addMonths(state.month, 1); renderMonth(); });

function openMonth(k) {
  state.month = k;
  if (isDesktop()) { renderMonth(); } else { go('month'); }
}

// ---------- Vista: Mes ----------
const ICON_CLOCK = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

function billSub(k, key, m) {
  const pending = !!m && key in m.bills && m.bills[key] === null;
  if (pending) return '<div class="bill-sub pending">Pendiente</div>';
  const prev = prevValue(k, key);
  return prev ? `<div class="bill-sub">Anterior ${eur(prev.v)} · ${monthShort(prev.k)}</div>` : '<div class="bill-sub">&nbsp;</div>';
}
function billAct(key, m) {
  const c = CAT[key], v = m?.bills?.[key];
  if (isNum(v)) return `<button class="row-act" data-clear="${key}" aria-label="Borrar ${c.name}">${ICON_X}</button>`;
  const pending = !!m && key in m.bills && v === null;
  return `<button class="row-act ${pending ? 'on' : ''}" data-pend="${key}" aria-label="${pending ? 'Quitar pendiente' : 'Marcar pendiente'} ${c.name}" title="${pending ? 'Quitar pendiente' : 'Marcar pendiente'}">${ICON_CLOCK}</button>`;
}
// Actualiza solo la parte no editable de una fila (no toca los inputs → no se pierde el foco ni el teclado)
function patchRow(key) {
  const li = $(`[data-row="${key}"]`); if (!li) return;
  const m = getMonth(state.month);
  li.querySelector('.bill-sub').outerHTML = billSub(state.month, key, m);
  li.querySelector('.row-act').outerHTML = billAct(key, m);
  const inp = li.querySelector('.amount');
  const pending = !!m && key in m.bills && m.bills[key] === null;
  inp.classList.toggle('is-pending', pending); inp.placeholder = pending ? 'pendiente' : '—';
}
function patchOther(id) {
  const li = $(`[data-oamount="${id}"]`)?.closest('.bill'); if (!li) return;
  const o = getMonth(state.month)?.others.find(x => x.id === id); if (!o) return;
  li.querySelector('.bill-sub').outerHTML = isNum(o.amount) ? '<div class="bill-sub">Otros</div>' : '<div class="bill-sub pending">Sin importe</div>';
}

function renderMonth() {
  const k = state.month, m = getMonth(k);
  const { y } = ym(k);
  $('#monthName').textContent = monthName(k);
  $('#monthYear').textContent = y;
  $('#nextMonth').disabled = k >= addMonths(nowKey(), 1);
  const first = sortedKeys()[0];
  $('#prevMonth').disabled = !!first && k <= addMonths(first, -1);

  // filas fijas
  $('#billList').innerHTML = ROW_ORDER.map(key => {
    const c = CAT[key];
    const v = m?.bills?.[key];
    const pending = !!m && key in m.bills && v === null;
    return `<li class="bill" data-row="${key}">
      <span class="bill-dot" style="background:${c.color}"></span>
      <div class="bill-main"><div class="bill-name">${c.name}</div>${billSub(k, key, m)}</div>
      <label class="amount-wrap"><input class="amount ${pending ? 'is-pending' : ''}" data-cat="${key}" inputmode="decimal" enterkeyhint="next" autocomplete="off"
        value="${numInput(v)}" placeholder="${pending ? 'pendiente' : '—'}" aria-label="Importe ${c.name}"><span class="euro">€</span></label>
      ${billAct(key, m)}
    </li>`;
  }).join('');

  // otros
  $('#otherList').innerHTML = (m?.others || []).map(o => `
    <li class="bill">
      <span class="bill-dot" style="background:${CAT.otros.color}"></span>
      <div class="bill-main"><div class="bill-name"><input data-olabel="${o.id}" value="${esc(o.label)}" placeholder="Concepto" aria-label="Concepto"></div>
        ${isNum(o.amount) ? '<div class="bill-sub">Otros</div>' : '<div class="bill-sub pending">Sin importe</div>'}</div>
      <label class="amount-wrap"><input class="amount" data-oamount="${o.id}" inputmode="decimal" enterkeyhint="done" autocomplete="off"
        value="${numInput(o.amount)}" placeholder="—" aria-label="Importe ${esc(o.label)}"><span class="euro">€</span></label>
      <button class="row-act" data-odel="${o.id}" aria-label="Eliminar ${esc(o.label)}">${ICON_X}</button>
    </li>`).join('');

  renderHero();
}

function renderHero(liveTotal) {
  const m = getMonth(state.month);
  const people = m?.people || state.data.defaultPeople || 5;
  const total = liveTotal ?? monthTotal(m);
  $('#heroTotal').textContent = eur(total);
  $('#heroShare').textContent = `${eur(total / people)} c/u`;
  $('#peopleVal').textContent = people;
  const p = pendingList(m);
  const hp = $('#heroPending');
  hp.hidden = !p.length;
  hp.textContent = p.length ? `Pendiente: ${p.join(', ')}` : '';
}

// cálculo en vivo mientras se escribe
function liveTotal() {
  let t = 0;
  $$('#view-month .amount').forEach(i => { const v = parseAmount(i.value); if (isNum(v)) t += v; });
  return round2(t);
}

const listEl = $('#view-month');
listEl.addEventListener('input', e => { if (e.target.classList.contains('amount')) renderHero(liveTotal()); });
listEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  const inputs = $$('#view-month input');
  const i = inputs.indexOf(e.target);
  const next = inputs.slice(i + 1).find(x => x.classList.contains('amount'));
  if (next) next.focus(); else e.target.blur();
});
listEl.addEventListener('change', e => {
  const t = e.target;
  const k = state.month;
  if (t.dataset.cat) {
    const key = t.dataset.cat, v = parseAmount(t.value);
    const m0 = getMonth(k), old = m0?.bills?.[key];
    if (Number.isNaN(v)) { t.value = numInput(old); renderHero(); return; }
    if (v === '') { if (!m0 || !(key in m0.bills)) return; delete m0.bills[key]; touch(m0); }
    else { const m = ensureMonth(k); if (m.bills[key] === v) return; m.bills[key] = v; touch(m); }
    markDirty(); patchRow(key); renderHero(); renderSecondary();
  } else if (t.dataset.oamount) {
    const m = ensureMonth(k), o = m.others.find(x => x.id === t.dataset.oamount); if (!o) return;
    const v = parseAmount(t.value);
    if (Number.isNaN(v)) { t.value = numInput(o.amount); return; }
    o.amount = v === '' ? null : v; touch(m); markDirty(); patchOther(o.id); renderHero(); renderSecondary();
  } else if (t.dataset.olabel) {
    const m = ensureMonth(k), o = m.others.find(x => x.id === t.dataset.olabel); if (!o) return;
    o.label = t.value.trim(); touch(m); markDirty();
  }
});
listEl.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const k = state.month;
  if (b.dataset.pend) {
    const key = b.dataset.pend, m = ensureMonth(k);
    if (m.bills[key] === null) delete m.bills[key]; else m.bills[key] = null;
    touch(m); markDirty(); renderMonth();
  } else if (b.dataset.clear) {
    const m = getMonth(k); if (!m) return;
    delete m.bills[b.dataset.clear]; touch(m); markDirty(); renderMonth();
  } else if (b.dataset.odel) {
    const m = getMonth(k); if (!m) return;
    m.others = m.others.filter(o => o.id !== b.dataset.odel); touch(m); markDirty(); renderMonth();
  }
});
$('#addOther').addEventListener('click', () => {
  const m = ensureMonth(state.month);
  const o = { id: uid(), label: '', amount: null };
  m.others.push(o); touch(m); markDirty(); renderMonth();
  $(`[data-olabel="${o.id}"]`)?.focus();
});
function changePeople(d) {
  const m = ensureMonth(state.month);
  m.people = Math.min(30, Math.max(1, (m.people || 5) + d));
  touch(m); markDirty(); renderHero(); renderSecondary();
}
$('#peopleMinus').addEventListener('click', () => changePeople(-1));
$('#peoplePlus').addEventListener('click', () => changePeople(1));

// ---------- Vista: Historial ----------
function renderHistory() {
  const keys = sortedKeys().reverse();
  $('#historyCount').textContent = `${keys.length} meses`;

  $('#historyCards').innerHTML = keys.map(k => {
    const m = getMonth(k), total = monthTotal(m);
    const segs = CATS.map(c => ({ c, v: monthCat(m, c.key) })).filter(s => s.v > 0);
    const items = [
      ...ROW_ORDER.filter(key => key in m.bills).map(key => {
        const v = m.bills[key];
        return isNum(v) ? `<span><i style="background:${CAT[key].color}"></i>${CAT[key].name} ${eur(v)}</span>`
          : `<span class="pend"><i style="background:${CAT[key].color}"></i>${CAT[key].name} pendiente</span>`;
      }),
      ...m.others.map(o => `<span${isNum(o.amount) ? '' : ' class="pend"'}><i style="background:${CAT.otros.color}"></i>${esc(o.label || 'Otro')} ${isNum(o.amount) ? eur(o.amount) : 'sin importe'}</span>`),
    ].join('');
    return `<button class="hcard" data-open-month="${k}">
      <div class="hcard-top"><span class="hcard-month">${monthName(k)} ${ym(k).y}</span><span class="hcard-total num">${eur(total)}</span></div>
      <div class="hcard-share">${m.people} pers. · ${eur(share(m))} c/u</div>
      <div class="hcard-bar">${segs.map(s => `<span style="flex:${s.v};background:${s.c.color}"></span>`).join('')}</div>
      <div class="hcard-items">${items}</div>
    </button>`;
  }).join('') || '<p class="muted">Todavía no hay meses cargados.</p>';

  // tabla desktop
  const head = `<thead><tr><th>Mes</th>${ROW_ORDER.map(k => `<th class="n"><span class="sw" style="background:${CAT[k].color}"></span>${CAT[k].name}</th>`).join('')}
    <th class="n"><span class="sw" style="background:${CAT.otros.color}"></span>Otros</th><th class="n">Total</th><th class="n">Pers.</th><th class="n">C/u</th></tr></thead>`;
  let lastY = null, rows = '';
  for (const k of keys) {
    const m = getMonth(k), { y } = ym(k);
    if (y !== lastY) {
      const yk = keys.filter(x => ym(x).y === y);
      const yt = yk.reduce((s, x) => s + monthTotal(getMonth(x)), 0);
      const ys = yk.reduce((s, x) => s + share(getMonth(x)), 0);
      rows += `<tr class="year-row"><td>${y}</td>${ROW_ORDER.map(c => `<td class="n">${eur0(yk.reduce((s, x) => s + monthCat(getMonth(x), c), 0))}</td>`).join('')}
        <td class="n">${eur0(yk.reduce((s, x) => s + monthCat(getMonth(x), 'otros'), 0))}</td><td class="n">${eur0(yt)}</td><td></td><td class="n">${eur0(ys)}</td></tr>`;
      lastY = y;
    }
    const cell = key => {
      if (!(key in m.bills)) return '<td class="n empty">·</td>';
      const v = m.bills[key];
      return isNum(v) ? `<td class="n">${eur(v)}</td>` : '<td class="n pend">pend.</td>';
    };
    const ot = m.others.length ? `<td class="n" title="${esc(m.others.map(o => `${o.label}: ${isNum(o.amount) ? eur(o.amount) : '—'}`).join(' · '))}">${eur(monthCat(m, 'otros'))}</td>` : '<td class="n empty">·</td>';
    rows += `<tr class="clickable" data-open-month="${k}"><td class="month-cell">${monthName(k)}</td>${ROW_ORDER.map(cell).join('')}${ot}
      <td class="n total">${eur(monthTotal(m))}</td><td class="n">${m.people}</td><td class="n">${eur(share(m))}</td></tr>`;
  }
  $('#historyTable').innerHTML = head + `<tbody>${rows}</tbody>`;
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-open-month]');
  if (el) openMonth(el.dataset.openMonth);
});

// ---------- Vista: Dashboard ----------
$$('#rangeSeg button').forEach(b => b.addEventListener('click', () => {
  state.range = b.dataset.range;
  $$('#rangeSeg button').forEach(x => x.classList.toggle('on', x === b));
  renderDash();
}));

function rangeMonths() {
  const end = nowKey();
  const keys = sortedKeys();
  let from;
  if (state.range === '12') from = addMonths(end, -11);
  else if (state.range === 'ytd') from = keyOf(ym(end).y, 1);
  else from = keys[0] || end;
  const last = keys.length && keys[keys.length - 1] > end ? keys[keys.length - 1] : end;
  return rangeKeys(from, last);
}

function renderDash() {
  const ks = rangeMonths();
  const cur = nowKey();
  const ms = ks.map(k => getMonth(k));
  const totals = ms.map(monthTotal);
  const total = round2(totals.reduce((a, b) => a + b, 0));
  const myShare = ms.reduce((s, m) => s + (m ? share(m) : 0), 0);
  // media: meses cerrados con datos (sin el mes en curso)
  const closed = ks.filter((k, i) => k < cur && monthHasData(ms[i]));
  const base = closed.length ? closed : ks.filter((k, i) => monthHasData(ms[i]));
  const avg = base.length ? base.reduce((s, k) => s + monthTotal(getMonth(k)), 0) / base.length : 0;
  const avgShare = base.length ? base.reduce((s, k) => s + share(getMonth(k)), 0) / base.length : 0;
  const curM = getMonth(cur), curT = monthTotal(curM);
  const diff = avg ? (curT - avg) / avg : 0;
  const pend = pendingList(curM).length;
  const nMonths = ks.filter((k, i) => monthHasData(ms[i])).length;

  $('#kpis').innerHTML = `
    <div class="kpi"><div class="kpi-label">Total del periodo</div><div class="kpi-val">${eur0(total)}</div><div class="kpi-sub">${nMonths} meses con datos</div></div>
    <div class="kpi"><div class="kpi-label">Tu parte</div><div class="kpi-val">${eur0(myShare)}</div><div class="kpi-sub">${eur(avgShare, 2)} al mes de media</div></div>
    <div class="kpi"><div class="kpi-label">Media mensual</div><div class="kpi-val">${eur0(avg)}</div><div class="kpi-sub">${closed.length ? 'sin contar el mes en curso' : '&nbsp;'}</div></div>
    <div class="kpi"><div class="kpi-label">${monthName(cur)[0].toUpperCase() + monthName(cur).slice(1)} hasta ahora</div><div class="kpi-val">${eur0(curT)}</div>
      <div class="kpi-sub">${avg ? `<span class="${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'} ${Math.abs(Math.round(diff * 100))}%</span> vs media` : ''}${pend ? ` · ${pend} pend.` : ''}</div></div>`;

  // leyenda (solo series presentes)
  const present = CATS.filter(c => ms.some(m => monthCat(m, c.key) > 0));
  $('#legend').innerHTML = present.map(c => `<span><i style="background:${c.color}"></i>${c.name}</span>`).join('')
    + (avg > 0 ? `<span><i class="avg"></i>Media ${eur0(avg)}</span>` : '');

  drawStack(ks, avg);
  renderCats(ks, present);
  renderYoy();
}

function niceMax(v) {
  if (v <= 0) return 100;
  const step = v > 400 ? 100 : 50;
  return Math.ceil(v / step) * step;
}

function drawStack(ks, avg) {
  const el = $('#stackChart');
  const W = Math.max(300, el.clientWidth || 600);
  const H = W < 520 ? 230 : 280;
  const m = { t: 14, r: 8, b: 34, l: 40 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const totals = ks.map(k => monthTotal(getMonth(k)));
  const max = niceMax(Math.max(...totals, avg));
  const y = v => m.t + ih - (v / max) * ih;
  const band = iw / ks.length;
  const bw = Math.max(4, Math.min(34, band * 0.62));
  const ticks = 4;
  const labelEvery = band < 18 ? 3 : band < 26 ? 2 : 1;

  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Total por mes, apilado por servicio"><defs>`;
  ks.forEach((k, i) => {
    const t = totals[i]; if (t <= 0) return;
    const x = m.l + band * i + (band - bw) / 2;
    s += `<clipPath id="cp${i}"><rect x="${x}" y="${y(t)}" width="${bw}" height="${ih - (y(t) - m.t) + 8}" rx="4"/></clipPath>`;
  });
  s += '</defs><g class="grid">';
  for (let i = 0; i <= ticks; i++) {
    const v = (max / ticks) * i, yy = y(v);
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 8}" y="${yy + 3.5}" text-anchor="end">${Math.round(v)}</text>`;
  }
  s += '</g><g class="bars">';
  ks.forEach((k, i) => {
    const mo = getMonth(k); const t = totals[i];
    const x = m.l + band * i + (band - bw) / 2;
    if (t > 0) {
      let acc = 0;
      s += `<g clip-path="url(#cp${i})">`;
      for (const c of CATS) {
        const v = monthCat(mo, c.key); if (v <= 0) continue;
        const y0 = y(acc), y1 = y(acc + v);
        const h = Math.max(0, y0 - y1 - (acc > 0 ? 2 : 0));  // 2px de separación entre segmentos
        s += `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" fill="${c.color}"/>`;
        acc += v;
      }
      s += '</g>';
    }
    const { y: yr, m: mm } = ym(k);
    if ((i % labelEvery === 0 && !(labelEvery > 1 && ym(ks[Math.min(i + 1, ks.length - 1)]).m === 1 && i + 1 < ks.length)) || mm === 1) {
      const lbl = MONTHS_SHORT[mm - 1][0].toUpperCase() + (band > 30 ? MONTHS_SHORT[mm - 1].slice(1) : '');
      s += `<text x="${x + bw / 2}" y="${H - m.b + 15}" text-anchor="middle">${lbl}</text>`;
    }
    if (mm === 1 || (i === 0 && (13 - mm) * band > 44)) s += `<text x="${x + bw / 2}" y="${H - m.b + 29}" text-anchor="middle" style="fill:var(--text-2)">${yr}</text>`;
  });
  s += '</g>';
  if (avg > 0) {
    const ay = y(avg);
    s += `<line class="avg-line" x1="${m.l}" x2="${W - m.r}" y1="${ay}" y2="${ay}"/>`;
  }
  // zonas de hover (más grandes que la barra)
  ks.forEach((k, i) => {
    s += `<rect class="col-hit" data-k="${k}" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}"/>`;
  });
  s += '</svg>';
  el.innerHTML = s;
}

// tooltip
const tip = $('#tip');
function showTip(k, x, yPos) {
  const mo = getMonth(k);
  const rows = CATS.map(c => ({ c, v: monthCat(mo, c.key) })).filter(r => r.v > 0).reverse();
  const pend = pendingList(mo);
  tip.innerHTML = `<div class="tip-title">${monthName(k)} ${ym(k).y}</div>
    ${rows.map(r => `<div class="tip-row"><span><i style="background:${r.c.color}"></i>${r.c.name}</span><b>${eur(r.v)}</b></div>`).join('') || '<div class="tip-row">Sin datos</div>'}
    <div class="tip-row tip-total"><span>Total</span><b>${eur(monthTotal(mo))}</b></div>
    ${mo ? `<div class="tip-row"><span>${mo.people} pers.</span><b>${eur(share(mo))} c/u</b></div>` : ''}
    ${pend.length ? `<div class="tip-row" style="color:var(--accent-ink)">Pendiente: ${esc(pend.join(', '))}</div>` : ''}`;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let left = x + 14, top = yPos - r.height / 2;
  if (left + r.width > innerWidth - 8) left = x - r.width - 14;
  left = Math.max(8, left); top = Math.max(8, Math.min(innerHeight - r.height - 8, top));
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
}
function hideTip() { tip.hidden = true; $$('.col-hit.hl').forEach(e => e.classList.remove('hl')); }
const chartEl = $('#stackChart');
chartEl.addEventListener('pointermove', e => {
  const h = e.target.closest('.col-hit'); if (!h) return hideTip();
  $$('.col-hit.hl').forEach(x => x !== h && x.classList.remove('hl')); h.classList.add('hl');
  showTip(h.dataset.k, e.clientX, e.clientY);
});
chartEl.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideTip(); });
chartEl.addEventListener('click', e => {
  const h = e.target.closest('.col-hit'); if (!h) return;
  if (isDesktop()) openMonth(h.dataset.k);
  else showTip(h.dataset.k, e.clientX, e.clientY);
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('#stackChart')) hideTip(); });
addEventListener('scroll', hideTip, { passive: true });

function renderCats(ks, present) {
  const total = ks.reduce((s, k) => s + monthTotal(getMonth(k)), 0) || 1;
  const rows = present.map(c => {
    const vals = ks.map(k => monthCat(getMonth(k), c.key));
    const sum = vals.reduce((a, b) => a + b, 0);
    const bills = vals.filter(v => v > 0);
    const lastIdx = vals.map(v => v > 0).lastIndexOf(true);
    return { c, vals, sum, avg: bills.length ? sum / bills.length : 0, n: bills.length, last: lastIdx >= 0 ? { k: ks[lastIdx], v: vals[lastIdx] } : null };
  }).sort((a, b) => b.sum - a.sum);
  $('#catNote').textContent = 'media por factura';
  $('#catList').innerHTML = rows.map(r => {
    const mx = Math.max(...r.vals) || 1, n = r.vals.length, w = 100 / n;
    const bars = r.vals.map((v, i) => v > 0 ? `<rect x="${i * w + w * 0.15}" y="${28 - (v / mx) * 26}" width="${w * 0.7}" height="${(v / mx) * 26}" rx="1" fill="${r.c.color}"><title>${monthName(ks[i])} ${ym(ks[i]).y}: ${eur(v)}</title></rect>` : `<rect x="${i * w + w * 0.15}" y="27" width="${w * 0.7}" height="1" fill="var(--line-2)"/>`).join('');
    return `<div class="cat-row">
      <span class="dot" style="background:${r.c.color}"></span><span class="cat-name">${r.c.name}</span><span class="cat-total num">${eur0(r.sum)}</span>
      <div class="cat-meta"><span>${Math.round(r.sum / total * 100)}% · ${r.n} ${r.n === 1 ? 'factura' : 'facturas'} · media ${eur0(r.avg)}</span><span>${r.last ? `última ${eur(r.last.v)} (${monthShort(r.last.k)})` : ''}</span></div>
      <div class="cat-spark"><svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">${bars}</svg></div>
    </div>`;
  }).join('') || '<p class="muted">Sin datos en este periodo.</p>';
}

function renderYoy() {
  const cur = nowKey(), { y, m } = ym(cur);
  const thisKs = rangeKeys(keyOf(y, 1), cur), prevKs = rangeKeys(keyOf(y - 1, 1), keyOf(y - 1, m));
  const sum = (ks, key) => ks.reduce((s, k) => s + monthCat(getMonth(k), key), 0);
  const rows = CATS.map(c => ({ c, a: sum(thisKs, c.key), b: sum(prevKs, c.key) })).filter(r => r.a || r.b);
  const ta = rows.reduce((s, r) => s + r.a, 0), tb = rows.reduce((s, r) => s + r.b, 0);
  const mx = Math.max(1, ...rows.map(r => Math.max(r.a, r.b)));
  const span = m === 12 ? '' : `ene–${MONTHS_SHORT[m - 1]} · `;
  $('#yoyNote').textContent = `${span}${y} vs ${y - 1}`;
  if (!rows.length || !tb) { $('#yoy').innerHTML = `<p class="muted small">Todavía no hay datos de ${y - 1} para comparar.</p>`; return; }
  const d = (ta - tb) / tb;
  $('#yoy').innerHTML = `
    <div class="kpi-sub" style="margin:-4px 0 10px">Total <b style="color:var(--text)">${eur0(ta)}</b> vs ${eur0(tb)} · <span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(Math.round(d * 100))}%</span></div>
    ${rows.map(r => `<div class="yoy-row"><span class="yoy-name">${r.c.name}</span><div class="yoy-bars">
      <div class="yoy-bar"><b style="width:${(r.a / mx) * 75}%;background:${r.c.color}"></b><span class="num">${eur0(r.a)}</span></div>
      <div class="yoy-bar prev"><b style="width:${(r.b / mx) * 75}%"></b><span class="num">${eur0(r.b)}</span></div>
    </div></div>`).join('')}
    <div class="yoy-key" style="margin-top:10px"><span><i style="background:var(--text-2)"></i>${y} (color del servicio)</span><span><i style="background:var(--line-2)"></i>${y - 1}</span></div>`;
}

// ---------- Render ----------
function renderSecondary() {
  if (isDesktop() || state.view === 'history') renderHistory();
  if (isDesktop() || state.view === 'dash') renderDash();
}
function render() { renderMonth(); renderSecondary(); setSync(); }
let rT; addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { hideTip(); renderSecondary(); }, 150); });

// ---------- Sync con GitHub ----------
function b64enc(str) { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
function b64dec(b64) { const s = atob(b64.replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0))); }

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${state.cfg.repo}/contents/${path}`, {
    cache: 'no-store',
    ...opts,
    headers: { Authorization: `Bearer ${state.cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
  });
  return res;
}
async function pull() {
  const r = await gh(DATA_PATH);
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error(r.status === 401 ? 'Token inválido o vencido' : r.status === 403 ? 'El token no tiene acceso al repo' : `GitHub respondió ${r.status}`);
  const j = await r.json();
  return { data: JSON.parse(b64dec(j.content)), sha: j.sha };
}
function merge(local, remote) {
  if (!remote) return local;
  const out = { ...emptyData(), ...remote, months: { ...remote.months } };
  for (const [k, m] of Object.entries(local.months || {})) {
    const r = remote.months?.[k];
    if (!r || (m.updatedAt || 0) > (r.updatedAt || 0)) out.months[k] = m;
  }
  if ((local.settingsUpdatedAt || 0) > (remote.settingsUpdatedAt || 0)) { out.defaultPeople = local.defaultPeople; out.settingsUpdatedAt = local.settingsUpdatedAt; }
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let syncing = null, syncTimer = null, syncErr = '';
function scheduleSync() { clearTimeout(syncTimer); if (state.cfg.token) syncTimer = setTimeout(sync, 1200); }
async function sync(attempt = 0) {
  if (!state.cfg.token || !state.cfg.repo) { setSync(); return; }
  if (syncing) { await syncing; if (!state.dirty) return; }
  syncing = (async () => {
    state.sync = 'busy'; setSync();
    try {
      const { data: remote, sha } = await pull();
      const merged = merge(state.data, remote);
      if (!remote || !same(merged, remote)) {
        const r = await gh(DATA_PATH, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: `Servicios: actualización ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, content: b64enc(JSON.stringify(merged, null, 1) + '\n'), ...(sha ? { sha } : {}) }) });
        if ((r.status === 409 || r.status === 422) && attempt < 2) { syncing = null; return sync(attempt + 1); }
        if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? 'El token no puede escribir en el repo' : `Error al guardar (${r.status})`);
        state.sha = (await r.json()).content?.sha;
      } else state.sha = sha;
      const changed = !same(merged, state.data);
      state.data = merged; persist();
      state.dirty = false; saveJSON(LS.dirty, false);
      state.sync = 'ok'; syncErr = '';
      state.lastSync = new Date();
      if (changed && !document.activeElement?.matches('input')) render();
    } catch (e) {
      state.sync = navigator.onLine ? 'err' : 'offline';
      syncErr = navigator.onLine ? (e.message || 'Error') : 'Sin conexión';
    } finally { setSync(); syncing = null; }
  })();
  return syncing;
}
function setSync() {
  const b = $('#syncBtn'), l = $('#syncLabel');
  let st, txt;
  if (!state.cfg.token) { st = 'local'; txt = 'Solo local'; }
  else if (state.sync === 'busy') { st = 'busy'; txt = 'Sincronizando'; }
  else if (state.sync === 'err' || state.sync === 'offline') { st = 'err'; txt = state.sync === 'offline' ? 'Sin conexión' : 'Error'; }
  else if (state.dirty) { st = 'dirty'; txt = 'Sin guardar'; }
  else if (state.sync === 'ok') { st = 'ok'; txt = 'Guardado'; }
  else { st = 'idle'; txt = '—'; }
  b.dataset.state = st; l.textContent = txt;
  b.title = syncErr || (state.lastSync ? `Última sincronización ${state.lastSync.toLocaleTimeString('es-ES')}` : txt);
}
$('#syncBtn').addEventListener('click', () => { if (!state.cfg.token) openSettings(); else sync(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
addEventListener('online', () => sync());

// ---------- Ajustes ----------
const settingsDlg = $('#settings'), welcomeDlg = $('#welcome');
$('#tokenLink').href = TOKEN_URL; $('#welcomeTokenLink').href = TOKEN_URL;
function openSettings() {
  $('#defPeople').textContent = state.data.defaultPeople || 5;
  $('#cfgRepo').value = state.cfg.repo || DEFAULT_REPO;
  $('#cfgToken').value = state.cfg.token || '';
  $('#cfgStatus').textContent = syncErr || (state.cfg.token ? (state.lastSync ? `Sincronizado a las ${state.lastSync.toLocaleTimeString('es-ES')}` : '') : 'Sin token: los datos solo viven en este dispositivo.');
  settingsDlg.showModal();
}
$('[data-open="settings"]').addEventListener('click', openSettings);
function setDefault(d) {
  state.data.defaultPeople = Math.min(30, Math.max(1, (state.data.defaultPeople || 5) + d));
  state.data.settingsUpdatedAt = Date.now();
  $('#defPeople').textContent = state.data.defaultPeople;
  markDirty(); renderHero();
}
$('#defMinus').addEventListener('click', () => setDefault(-1));
$('#defPlus').addEventListener('click', () => setDefault(1));

async function connect(repo, token, statusEl) {
  repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
  token = token.replace(/[\s\u200B-\u200D\uFEFF"'`]/g, '').replace(/^Bearer/i, '');  // limpia espacios, caracteres invisibles y comillas al pegar
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { statusEl.textContent = 'Repo con formato usuario/repo'; return false; }
  if (!token) { statusEl.textContent = 'Falta el token'; return false; }
  state.cfg = { repo, token }; saveJSON(LS.cfg, state.cfg);
  statusEl.textContent = 'Conectando…';
  await sync();
  if (state.sync === 'ok') { statusEl.textContent = 'Conectado ✓'; render(); return true; }
  statusEl.textContent = syncErr; return false;
}
$('#cfgSave').addEventListener('click', () => connect($('#cfgRepo').value, $('#cfgToken').value, $('#cfgStatus')));
$('#forgetBtn').addEventListener('click', () => {
  state.cfg = {}; saveJSON(LS.cfg, {}); state.sync = 'idle'; syncErr = '';
  $('#cfgToken').value = ''; $('#cfgStatus').textContent = 'Token borrado de este dispositivo.'; setSync();
});
$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.data, null, 1)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `servicios-${new Date().toISOString().slice(0, 10)}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#importInput').addEventListener('change', async e => {
  const f = e.target.files?.[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d || typeof d.months !== 'object') throw new Error();
    const now = Date.now();
    for (const m of Object.values(d.months)) { m.bills ||= {}; m.others ||= []; m.people ||= d.defaultPeople || 5; m.updatedAt = now; }
    state.data = { ...emptyData(), ...d, settingsUpdatedAt: now };
    markDirty(); render(); $('#cfgStatus').textContent = 'Importado ✓';
  } catch { $('#cfgStatus').textContent = 'El archivo no tiene el formato esperado.'; }
  e.target.value = '';
});

$('#wConnect').addEventListener('click', async () => {
  const ok = await connect($('#wRepo').value, $('#wToken').value, $('#wStatus'));
  if (ok) welcomeDlg.close();
});
$('#wLocal').addEventListener('click', () => { saveJSON(LS.local, true); welcomeDlg.close(); });

// ---------- Inicio ----------
render();
if (state.cfg.token) sync();
else if (!loadJSON(LS.local, false) && !sortedKeys().length) welcomeDlg.showModal();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
