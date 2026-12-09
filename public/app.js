import { VERSICULOS, TEMAS, indiceDelDia } from './versiculos.js';

const $ = (sel) => document.querySelector(sel);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const estado = {
  tasa: null,
  euro: null,
  movs: [],
  categorias: { egreso: [], ingreso: [] },
  hoy: '',
  mes: '',
  dia: null, // AAAA-MM-DD seleccionado en el calendario
  filtro: 'todos',
  editando: null,
  fotosPendientes: [], // { mime, datos, url }
  metas: [],
  aportes: [],
  editandoMeta: null,
  aporteDe: null, // { meta, tipo }
  trading: [],
  presupuestos: [],
  ajustes: null,
};

// ---------- Utilidades ----------
const fmt = (n, dec = 2) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const usd = (n) => `$${fmt(n)}`;
const usdCorto = (n) => (Math.abs(n) >= 1000 ? `$${fmt(n / 1000, 1)}k` : Math.abs(n) >= 100 ? `$${fmt(n, 0)}` : `$${fmt(n)}`);
// Montos del calendario: sin céntimos para que quepan en la celda
const usdCal = (n) => (Math.abs(n) >= 1000 ? `$${fmt(n / 1000, 1)}k` : `$${fmt(n, Math.abs(n) < 1 ? 2 : 0)}`);
const conSigno = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${usd(Math.abs(n))}`;
const nombreMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const sumaUsd = (lista) => lista.reduce((s, g) => s + (Number(g.monto_usd) || 0), 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tipoDe = (g) => g.tipo || 'egreso';

function moverMes(m, delta) {
  const [a, mm] = m.split('-').map(Number);
  const d = new Date(a, mm - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function fechaLarga(f) {
  const [a, m, d] = f.split('-').map(Number);
  const dt = new Date(a, m - 1, d);
  return `${DIAS_LARGOS[dt.getDay()]} ${d} de ${MESES[m - 1]}`;
}

async function api(ruta, opciones = {}) {
  const res = await fetch(ruta, {
    ...opciones,
    headers: { 'content-type': 'application/json', ...(opciones.headers || {}) },
    credentials: 'same-origin',
  });
  const datos = await res.json().catch(() => ({}));
  if (res.status === 401 && ruta !== '/api/login') {
    mostrarLogin();
    throw new Error('Sesión expirada');
  }
  if (!res.ok) throw new Error(datos.error || `Error ${res.status}`);
  return datos;
}

function aviso(texto) {
  const el = $('#aviso');
  el.textContent = texto || '';
  el.hidden = !texto;
}

// ---------- Tooltip ----------
const tip = $('#tooltip');
function mostrarTip(e, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14;
  let y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}
const ocultarTip = () => { tip.hidden = true; };

// ---------- Sesión ----------
function mostrarLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#password').focus();
}

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#login-error');
  err.hidden = true;
  try {
    await api('/api/login', { method: 'POST', body: JSON.stringify({ password: $('#password').value }) });
    $('#password').value = '';
    iniciar();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

$('#btn-logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  mostrarLogin();
});

// ---------- Datos ----------
async function cargarTasa() {
  try {
    const t = await api('/api/tasa');
    estado.tasa = t.tasa;
    estado.euro = t.euro?.tasa || null;
    $('#tasa-usd').textContent = t.tasa ? `Bs. ${fmt(t.tasa)}` : 'No disponible';
    $('#tasa-usd-fecha').textContent = t.fecha ? `${t.respaldo ? 'Última guardada' : 'Vigente'}: ${t.fecha}` : '';
    $('#tasa-eur').textContent = estado.euro ? `Bs. ${fmt(estado.euro)}` : 'No disponible';
    $('#tasa-eur-fecha').textContent = t.euro?.fecha ? `${t.euro.respaldo ? 'Última guardada' : 'Vigente'}: ${t.euro.fecha}` : '';
    if (t.respaldo) aviso(t.tasa ? 'No se pudo consultar la tasa en vivo; se usa la última guardada.' : 'No se pudo obtener la tasa BCV en este momento.');
  } catch {
    $('#tasa-usd').textContent = 'No disponible';
    $('#tasa-eur').textContent = 'No disponible';
  }
  pintarEquivalente();
  pintarResumen();
}

async function cargarMovimientos() {
  estado.movs = await api('/api/gastos');
  pintar();
}

const delMes = () => estado.movs.filter((g) => g.fecha.slice(0, 7) === estado.mes);

// ---------- Resumen ----------
function pintarResumen() {
  const mes = delMes();
  const ing = sumaUsd(mes.filter((g) => tipoDe(g) === 'ingreso'));
  const egr = sumaUsd(mes.filter((g) => tipoDe(g) === 'egreso'));
  const bal = ing - egr;
  const hoy = sumaUsd(estado.movs.filter((g) => g.fecha === estado.hoy && tipoDe(g) === 'egreso'));
  const bs = (n) => (estado.tasa ? `Bs. ${fmt(Math.abs(n) * estado.tasa)}` : '');

  const elBal = $('#stat-balance');
  elBal.textContent = conSigno(bal);
  elBal.className = bal > 0 ? 'pos' : bal < 0 ? 'neg' : '';
  $('#stat-balance-bs').textContent = ing || egr
    ? `Ganaste ${usd(ing)} y gastaste ${usd(egr)} · ${bal >= 0 ? 'te quedan' : 'te faltan'} ${bs(bal)}`
    : 'Sin movimientos este mes';
  $('#stat-ingresos').textContent = usd(ing);
  $('#stat-ingresos-sub').textContent = bs(ing);
  $('#stat-egresos').textContent = usd(egr);
  $('#stat-egresos-sub').textContent = ing ? `${fmt((egr / ing) * 100, 0)}% de lo que ganaste` : bs(egr);
  $('#stat-hoy').textContent = usd(hoy);
  $('#stat-hoy-bs').textContent = bs(hoy);
}

// ---------- Calendario ----------
// Cada día se divide en dos franjas: ingresos (arriba) y gastos (abajo).
// La intensidad del color de cada franja indica cuánto, comparado con el día de más movimiento del mes.
function franja(clase, valor, max, rgb) {
  if (!(valor > 0)) return `<span class="cal-franja ${clase} vacia"></span>`;
  const alfa = 0.08 + 0.27 * (max ? valor / max : 0);
  return `<span class="cal-franja ${clase}" style="background:rgba(${rgb}, ${alfa.toFixed(2)})">${usdCal(valor)}</span>`;
}

function pintarCalendario() {
  const cont = $('#calendario');
  cont.innerHTML = '';
  const [a, m] = estado.mes.split('-').map(Number);
  const primerDia = new Date(a, m - 1, 1).getDay();
  const diasMes = new Date(a, m, 0).getDate();
  const RGB_ING = '16, 185, 129'; // verde
  const RGB_EGR = '239, 68, 68'; // rojo

  // Totales por día
  const porDia = {};
  for (const g of delMes()) {
    const d = (porDia[g.fecha] ||= { egr: 0, ing: 0, n: 0, cats: {}, fuentes: {} });
    d.n++;
    if (tipoDe(g) === 'ingreso') {
      d.ing += g.monto_usd;
      d.fuentes[g.categoria] = (d.fuentes[g.categoria] || 0) + g.monto_usd;
    } else {
      d.egr += g.monto_usd;
      d.cats[g.categoria] = (d.cats[g.categoria] || 0) + g.monto_usd;
    }
  }
  const dias = Object.values(porDia);
  const maxEgr = Math.max(0, ...dias.map((d) => d.egr));
  const maxIng = Math.max(0, ...dias.map((d) => d.ing));
  const totEgr = dias.reduce((s, d) => s + d.egr, 0);
  const totIng = dias.reduce((s, d) => s + d.ing, 0);
  const balMes = totIng - totEgr;
  $('#cal-total').innerHTML = totEgr || totIng
    ? `<strong class="cal-v">${usd(totIng)}</strong><strong class="cal-r">${usd(totEgr)}</strong>` +
      `<span class="cal-tot">Balance <strong class="${balMes >= 0 ? 'cal-v' : 'cal-r'}">${usd(Math.abs(balMes))}</strong></span>`
    : '';

  for (const d of DIAS) cont.insertAdjacentHTML('beforeend', `<div class="cal-dow">${d}</div>`);
  cont.insertAdjacentHTML('beforeend', '<div class="cal-dow sem">Semana</div>');

  const totalCeldas = Math.ceil((primerDia + diasMes) / 7) * 7;
  let semana = { egr: 0, ing: 0 };
  let numSemana = 1;
  for (let i = 0; i < totalCeldas; i++) {
    const dia = i - primerDia + 1;
    if (dia < 1 || dia > diasMes) {
      cont.insertAdjacentHTML('beforeend', '<div class="cal-dia vacio" aria-hidden="true"></div>');
    } else {
      const fecha = `${estado.mes}-${String(dia).padStart(2, '0')}`;
      const info = porDia[fecha] || { egr: 0, ing: 0, n: 0, cats: {}, fuentes: {} };
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-dia';
      if (fecha === estado.hoy) btn.classList.add('hoy');
      if (fecha === estado.dia) btn.classList.add('sel');
      if (info.n) btn.classList.add('con-datos');
      btn.innerHTML = `<span class="cal-num">${dia}</span>` +
        franja('ing', info.ing, maxIng, RGB_ING) + franja('egr', info.egr, maxEgr, RGB_EGR);
      semana.egr += info.egr;
      semana.ing += info.ing;

      let etiqueta = fechaLarga(fecha);
      if (info.n) {
        etiqueta += `: ganaste ${usd(info.ing)}, gastaste ${usd(info.egr)}`;
        const lista = (obj) => Object.entries(obj).sort((x, y) => y[1] - x[1]).map(([c, v]) => `&nbsp;&nbsp;${esc(c)}: <b>${usd(v)}</b>`).join('<br>');
        const html = `<strong>${esc(fechaLarga(fecha))}</strong>` +
          (info.ing ? `<br><b style="color:#6ee7b7">${usd(info.ing)}</b><br>${lista(info.fuentes)}` : '') +
          (info.egr ? `<br><b style="color:#fca5a5">${usd(info.egr)}</b><br>${lista(info.cats)}` : '') +
          `<br>Balance: <b style="color:${info.ing - info.egr >= 0 ? '#6ee7b7' : '#fca5a5'}">${usd(Math.abs(info.ing - info.egr))}</b>`;
        btn.addEventListener('mousemove', (e) => mostrarTip(e, html));
        btn.addEventListener('mouseleave', ocultarTip);
      }
      btn.setAttribute('aria-label', etiqueta);
      btn.addEventListener('click', () => {
        estado.dia = estado.dia === fecha ? null : fecha;
        ocultarTip();
        pintar();
        if (estado.dia) $('#cal-detalle').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      cont.append(btn);
    }
    if (i % 7 === 6) {
      cont.insertAdjacentHTML('beforeend', `<div class="cal-sem"><span class="cal-num">Sem. ${numSemana}</span>` +
        `<span class="cal-sem-fila cal-v">${semana.ing ? usdCal(semana.ing) : '$0'}</span>` +
        `<span class="cal-sem-fila cal-r">${semana.egr ? usdCal(semana.egr) : '$0'}</span></div>`);
      semana = { egr: 0, ing: 0 };
      numSemana++;
    }
  }
}

// ---------- ¿En qué se va tu dinero? ----------
// Desglose del día tocado en el calendario: en qué entró y en qué salió el dinero.
function pintarDetalleDia() {
  const panel = $('#cal-detalle');
  if (!estado.dia || estado.dia.slice(0, 7) !== estado.mes) { panel.hidden = true; panel.innerHTML = ''; return; }
  const movs = estado.movs.filter((g) => g.fecha === estado.dia);
  const ing = movs.filter((g) => tipoDe(g) === 'ingreso').sort((a, b) => b.monto_usd - a.monto_usd);
  const egr = movs.filter((g) => tipoDe(g) === 'egreso').sort((a, b) => b.monto_usd - a.monto_usd);
  const tIng = sumaUsd(ing), tEgr = sumaUsd(egr), bal = tIng - tEgr;
  const filas = (lista, clase) => lista.map((g) => `
      <li data-id="${g.id}">
        <span class="cd-desc"><span class="cd-nombre">${esc(g.descripcion)}</span>
          <span class="cd-meta">${esc(g.categoria)} · ${esc(g.metodo_pago)}${g.trading ? ' · 📈' : ''}${g.facturas?.length ? ` · <button type="button" class="btn-link cd-foto">📎 ${g.facturas.length}</button>` : ''}</span></span>
        <span class="cd-monto"><b class="${clase}">${usd(g.monto_usd)}</b>${g.moneda === 'VES' ? `<span class="cd-bs">Bs. ${fmt(g.monto)}</span>` : ''}</span>
      </li>`).join('');
  // Resumen por categoría, solo si hay varias.
  const porCat = (lista) => {
    const m = {};
    for (const g of lista) m[g.categoria] = (m[g.categoria] || 0) + g.monto_usd;
    const e = Object.entries(m).sort((a, b) => b[1] - a[1]);
    return e.length > 1 ? `<p class="cd-cats">${e.map(([c, v]) => `${esc(c)} <b>${usd(v)}</b>`).join(' · ')}</p>` : '';
  };
  const col = (titulo, lista, total, clase, vacio) => `
    <div class="cd-col">
      <div class="cd-col-head"><span>${titulo}</span><strong class="${clase}">${usd(total)}</strong></div>
      ${lista.length ? `${porCat(lista)}<ul class="cd-lista">${filas(lista, clase)}</ul>` : `<p class="muted cd-vacio">${vacio}</p>`}
    </div>`;
  panel.innerHTML = `
    <div class="cd-head">
      <strong>${fechaLarga(estado.dia)[0].toUpperCase() + fechaLarga(estado.dia).slice(1)}</strong>
      <span class="cd-bal">Balance <b class="${bal >= 0 ? 'cal-v' : 'cal-r'}">${usd(Math.abs(bal))}</b></span>
      <button type="button" class="icono cd-cerrar" title="Cerrar">✕</button>
    </div>
    ${movs.length ? `<div class="cd-cols">
      ${col('🟢 Entró', ing, tIng, 'cal-v', 'No entró dinero este día.')}
      ${col('🔴 Salió', egr, tEgr, 'cal-r', 'No gastaste nada este día. 🙌')}
    </div>` : '<p class="muted cd-vacio">No hay movimientos este día.</p>'}
    <button type="button" class="btn btn-sec btn-sm cd-agregar">+ Registrar en este día</button>`;
  panel.hidden = false;
  panel.querySelector('.cd-cerrar').addEventListener('click', () => { estado.dia = null; pintar(); });
  panel.querySelectorAll('.cd-foto').forEach((b) => b.addEventListener('click', () => {
    const g = movs.find((x) => x.id === Number(b.closest('li').dataset.id));
    if (g) abrirVisor(g);
  }));
  panel.querySelector('.cd-agregar').addEventListener('click', () => {
    form.fecha.value = estado.dia;
    $('#card-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    form.descripcion.focus({ preventScroll: true });
  });
}

function pintarCategorias() {
  const base = estado.dia ? estado.movs.filter((g) => g.fecha === estado.dia) : delMes();
  const egresos = base.filter((g) => tipoDe(g) === 'egreso');
  const total = sumaUsd(egresos);
  const totales = {};
  egresos.forEach((g) => { totales[g.categoria] = (totales[g.categoria] || 0) + g.monto_usd; });
  const filas = Object.entries(totales).sort((a, b) => b[1] - a[1]);
  const max = filas.length ? filas[0][1] : 0;
  const cont = $('#categorias');
  cont.innerHTML = '';

  const periodo = estado.dia ? `el ${fechaLarga(estado.dia)}` : `en ${nombreMes(estado.mes)}`;
  if (!filas.length) {
    $('#cat-resumen').textContent = `No hay gastos ${periodo}.`;
    return;
  }
  const [top, topV] = filas[0];
  $('#cat-resumen').innerHTML = `Gastaste <strong>${usd(total)}</strong> ${esc(periodo)}. ` +
    `Lo que más pesa es <strong>${esc(top)}</strong> (${fmt((topV / total) * 100, 0)}%).`;

  for (const [cat, v] of filas) {
    const pct = (v / total) * 100;
    const n = egresos.filter((g) => g.categoria === cat).length;
    const div = document.createElement('div');
    div.className = 'bh';
    div.innerHTML = `<div class="bh-fila"><span></span><strong>${usd(v)}<span class="bh-pct">${fmt(pct, 0)}%</span></strong></div>` +
      `<div class="bh-pista"><div class="bh-barra" style="width:${Math.max(1, (v / max) * 100)}%"></div></div>`;
    div.querySelector('span').textContent = cat;
    const html = `<strong>${esc(cat)}</strong><br><b>${usd(v)}</b> · ${fmt(pct, 1)}% del total<br>${n} ${n === 1 ? 'movimiento' : 'movimientos'}` +
      (estado.tasa ? `<br>≈ Bs. ${fmt(v * estado.tasa)}` : '');
    div.addEventListener('mousemove', (e) => mostrarTip(e, html));
    div.addEventListener('mouseleave', ocultarTip);
    cont.append(div);
  }
}

// ---------- Vista Pareto (80/20) ----------
let paretoPor = 'categoria';

// El diezmo es un compromiso, no un gasto a recortar: queda fuera del análisis.
const FUERA_DE_PARETO = ['Diezmos y ofrendas'];

function pintarPareto() {
  const todosEgresos = delMes().filter((g) => tipoDe(g) === 'egreso');
  const egresos = todosEgresos.filter((g) => !FUERA_DE_PARETO.includes(g.categoria) && !g.trading);
  const excluido = sumaUsd(todosEgresos) - sumaUsd(egresos);
  const total = sumaUsd(egresos);
  const grupos = {};
  for (const g of egresos) {
    // Por gasto puntual se agrupan descripciones iguales sin importar mayúsculas o espacios
    const clave = paretoPor === 'categoria' ? g.categoria : g.descripcion.trim().toLowerCase().replace(/\s+/g, ' ');
    const grp = (grupos[clave] ||= { nombre: paretoPor === 'categoria' ? g.categoria : g.descripcion.trim(), usd: 0, n: 0 });
    grp.usd += g.monto_usd;
    grp.n++;
  }
  const filas = Object.values(grupos).sort((a, b) => b.usd - a.usd);
  // Los "pocos vitales": el grupo más pequeño, empezando por los mayores, que llega al 80% del gasto
  let acum = 0;
  let vitales = 0;
  for (const f of filas) {
    f.pct = total ? (f.usd / total) * 100 : 0;
    acum += f.pct;
    f.acum = acum;
    if (acum - f.pct < 80) vitales++;
    f.vital = acum - f.pct < 80;
  }

  $('#pareto-col').textContent = paretoPor === 'categoria' ? 'Categoría' : 'Gasto';
  const barra = $('#pareto-barra');
  const lista = $('#pareto-lista');
  barra.innerHTML = '';
  lista.innerHTML = '';

  if (!filas.length) {
    $('#pareto-resumen').textContent = `No hay gastos en ${nombreMes(estado.mes)} para analizar.`;
    $('#pareto-nota').textContent = excluido > 0 ? `No incluye diezmos y ofrendas ni depósitos a trading (${usd(excluido)}).` : '';
    return;
  }

  const nombresVitales = filas.filter((f) => f.vital).map((f) => `<strong>${esc(f.nombre)}</strong>`);
  const listaNombres = nombresVitales.length > 1 ? `${nombresVitales.slice(0, -1).join(', ')} y ${nombresVitales.at(-1)}` : nombresVitales[0];
  const pctVital = filas.filter((f) => f.vital).reduce((s, f) => s + f.pct, 0);
  const usdVital = filas.filter((f) => f.vital).reduce((s, f) => s + f.usd, 0);
  const que = paretoPor === 'categoria' ? 'categorías' : 'gastos';
  if (filas.length < 3) {
    $('#pareto-resumen').innerHTML = `En ${esc(nombreMes(estado.mes))} tus gastos están en ${filas.length === 1 ? 'un solo grupo' : 'dos grupos'}: ${listaNombres}. Registra más movimientos para que el análisis 80/20 sea útil.`;
  } else {
    $('#pareto-resumen').innerHTML = `El <strong>${fmt(pctVital, 0)}%</strong> de lo que gastaste en ${esc(nombreMes(estado.mes))} (${usd(usdVital)}) ` +
      `se concentra en <strong>${vitales} de ${filas.length}</strong> ${que}: ${listaNombres}. ` +
      `Si quieres gastar menos, <strong>empieza por ${vitales === 1 ? 'ahí' : 'esas'}</strong>: un 10% menos ahí te ahorra ≈ ${usd(usdVital * 0.1)} al mes.`;
  }

  // Barra 100% con el corte en 80%
  for (const f of filas) {
    const seg = document.createElement('div');
    seg.className = `pareto-seg ${f.vital ? 'vital' : 'resto'}`;
    seg.style.flex = `${Math.max(f.pct, 0.5)} 1 0`;
    const html = `<strong>${esc(f.nombre)}</strong><br><b>${usd(f.usd)}</b> · ${fmt(f.pct, 1)}% del gasto<br>Acumulado: ${fmt(f.acum, 0)}%`;
    seg.addEventListener('mousemove', (e) => mostrarTip(e, html));
    seg.addEventListener('mouseleave', ocultarTip);
    barra.append(seg);
  }
  barra.insertAdjacentHTML('beforeend', '<span class="pareto-marca"></span>');

  // Tabla ordenada con la línea de corte
  const mostrar = filas.slice(0, 12);
  mostrar.forEach((f, i) => {
    const tr = document.createElement('tr');
    tr.className = f.vital ? 'vital' : 'resto';
    tr.innerHTML = `<td>${i + 1}</td><td><span class="nom"></span>${f.vital && filas.length >= 3 ? '<span class="prio">Prioridad</span>' : ''}<div class="sub">${f.n} ${f.n === 1 ? 'movimiento' : 'movimientos'}</div></td>` +
      `<td class="num">${usd(f.usd)}</td><td class="num">${fmt(f.pct, 1)}%</td>` +
      `<td class="num"><span class="acum"><i><b style="width:${Math.min(100, f.acum)}%"></b></i>${fmt(f.acum, 0)}%</span></td>`;
    tr.querySelector('.nom').textContent = f.nombre;
    lista.append(tr);
    if (f.vital && !mostrar[i + 1]?.vital && mostrar[i + 1]) {
      lista.insertAdjacentHTML('beforeend', '<tr class="corte"><td colspan="5"><span>▲ Aquí se alcanza el 80% de tu gasto · el resto pesa poco</span></td></tr>');
    }
  });
  $('#pareto-nota').textContent = (filas.length > 12 ? `Se muestran los 12 mayores de ${filas.length}. ` : '') +
    (excluido > 0 ? `No incluye diezmos y ofrendas ni depósitos a trading (${usd(excluido)}): no son gastos de consumo. ` : '') +
    'La regla 80/20 te dice dónde mirar primero; los gastos pequeños y repetidos también suman, revísalos de vez en cuando.';
}
document.querySelectorAll('input[name="pareto-por"]').forEach((r) => r.addEventListener('change', (e) => { paretoPor = e.target.value; pintarPareto(); }));

// ---------- Tendencia 6 meses (SVG) ----------
function pintarTendencia() {
  const meses = [];
  for (let i = 5; i >= 0; i--) meses.push(moverMes(estado.mes, -i));
  const datos = meses.map((m) => {
    const l = estado.movs.filter((g) => g.fecha.slice(0, 7) === m);
    return { m, ing: sumaUsd(l.filter((g) => tipoDe(g) === 'ingreso')), egr: sumaUsd(l.filter((g) => tipoDe(g) === 'egreso')) };
  });
  const maxV = Math.max(1, ...datos.flatMap((d) => [d.ing, d.egr]));
  // Escala "bonita" para el eje
  const paso = Math.pow(10, Math.floor(Math.log10(maxV / 4)));
  const tick = [1, 2, 2.5, 5, 10].map((f) => f * paso).find((t) => maxV / t <= 4) || paso * 10;
  const tope = Math.ceil(maxV / tick) * tick;

  // El SVG se dibuja al ancho real del contenedor para que el texto no se encoja en el móvil
  const W = Math.max(300, Math.round($('#tendencia').clientWidth || 720));
  const H = W < 500 ? 220 : 250, ml = 44, mr = 6, mt = 20, mb = 28;
  const iw = W - ml - mr, ih = H - mt - mb;
  const grupo = iw / datos.length;
  const bw = Math.min(34, grupo * 0.34);
  const etqVisible = bw >= 16; // en pantallas muy angostas los valores van en el tooltip
  const y = (v) => mt + ih - (v / tope) * ih;
  const barra = (x, v, color) => {
    if (v <= 0) return '';
    const h = Math.max(2, (v / tope) * ih);
    const r = Math.min(4, h / 2, bw / 2);
    const top = mt + ih - h;
    // Esquinas superiores redondeadas, base recta sobre el eje
    return `<path fill="${color}" d="M${x},${mt + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${mt + ih} Z"/>`;
  };

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos y egresos de los últimos 6 meses">`;
  for (let v = 0; v <= tope + 1e-9; v += tick) {
    svg += `<line class="${v === 0 ? 'base' : 'grid'}" x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}"/>`;
    svg += `<text class="eje" x="${ml - 8}" y="${y(v) + 4}" text-anchor="end">${usdCorto(v)}</text>`;
  }
  datos.forEach((d, i) => {
    const cx = ml + grupo * i + grupo / 2;
    const x1 = cx - bw - 1;
    const x2 = cx + 1;
    svg += barra(x1, d.ing, 'var(--serie-ing)') + barra(x2, d.egr, 'var(--serie-egr)');
    if (etqVisible && d.ing > 0) svg += `<text class="etq" x="${x1 + bw / 2}" y="${y(d.ing) - 5}" text-anchor="middle">${usdCorto(d.ing)}</text>`;
    if (etqVisible && d.egr > 0) svg += `<text class="etq" x="${x2 + bw / 2}" y="${y(d.egr) - 5}" text-anchor="middle">${usdCorto(d.egr)}</text>`;
    const [a, mm] = d.m.split('-');
    const actual = d.m === estado.mes;
    svg += `<text class="eje" x="${cx}" y="${H - 8}" text-anchor="middle" ${actual ? 'style="font-weight:700;fill:var(--texto)"' : ''}>${MESES_CORTOS[Number(mm) - 1]} ${a.slice(2)}</text>`;
    svg += `<rect class="hit" data-i="${i}" x="${ml + grupo * i}" y="${mt}" width="${grupo}" height="${ih}" rx="6"/>`;
  });
  svg += '</svg>';
  const cont = $('#tendencia');
  cont.innerHTML = svg;
  cont.querySelectorAll('.hit').forEach((r) => {
    const d = datos[Number(r.dataset.i)];
    const bal = d.ing - d.egr;
    const html = `<strong style="text-transform:capitalize">${nombreMes(d.m)}</strong><br>` +
      `Ganaste: <b>${usd(d.ing)}</b><br>Gastaste: <b>${usd(d.egr)}</b><br>Balance: <b>${conSigno(bal)}</b>`;
    r.addEventListener('mousemove', (e) => mostrarTip(e, html));
    r.addEventListener('mouseleave', ocultarTip);
    r.addEventListener('click', () => { estado.mes = d.m; estado.dia = null; pintar(); });
  });
}

// ---------- Lista de movimientos ----------
function pintarLista() {
  let lista = estado.dia ? estado.movs.filter((g) => g.fecha === estado.dia) : delMes();
  if (estado.filtro !== 'todos') lista = lista.filter((g) => tipoDe(g) === estado.filtro);
  $('#lista-titulo').textContent = estado.dia ? `Movimientos del ${fechaLarga(estado.dia)}` : `Movimientos de ${nombreMes(estado.mes)}`;
  $('#limpiar-dia').hidden = !estado.dia;
  $('#limpiar-dia-txt').textContent = estado.dia ? `Ver todo el mes` : '';

  const tbody = $('#lista');
  tbody.innerHTML = '';
  $('#vacio').hidden = lista.length > 0;
  for (const g of lista) {
    const ing = tipoDe(g) === 'ingreso';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="num c-fecha"></td>
      <td class="c-desc"><div class="desc"></div><div class="sub"></div></td>
      <td class="c-cat"><span class="tag ${ing ? 'tag-ing' : 'tag-egr'}">${ing ? 'Ingreso' : 'Egreso'}</span><span class="cat"></span></td>
      <td class="num monto c-monto ${ing ? 'pos' : ''}"></td>
      <td class="num usd c-usd ${ing ? 'pos' : ''}" data-label="USD"></td>
      <td class="num bs c-bs" data-label="Bs"></td>
      <td class="fila-acciones"></td>`;
    tr.children[0].textContent = g.fecha;
    tr.querySelector('.desc').textContent = g.descripcion;
    tr.querySelector('.sub').textContent = g.metodo_pago;
    tr.querySelector('.cat').textContent = g.categoria;
    tr.querySelector('.monto').textContent = `${g.moneda === 'VES' ? 'Bs. ' : '$'}${fmt(g.monto)}`;
    tr.querySelector('.usd').textContent = `$${fmt(g.monto_usd)}`;
    tr.querySelector('.bs').textContent = fmt(g.monto_bs);
    const acc = tr.querySelector('.fila-acciones');
    if (g.facturas?.length) {
      const clip = document.createElement('button');
      clip.className = 'clip';
      clip.title = 'Ver facturas';
      clip.textContent = `📎 ${g.facturas.length}`;
      clip.addEventListener('click', () => abrirVisor(g));
      acc.append(clip);
    }
    if (g.trading) {
      tr.querySelector('.cat').insertAdjacentHTML('afterend', ' <span class="tag tag-trd" title="Viene de la cuenta de trading">📈</span>');
      acc.insertAdjacentHTML('beforeend', '<button class="icono borrar" title="Borrar (también se borra de la cuenta de trading)">✕</button>');
    } else {
      acc.insertAdjacentHTML('beforeend', '<button class="icono editar" title="Editar">✎</button><button class="icono borrar" title="Borrar">✕</button>');
      acc.querySelector('.editar').addEventListener('click', () => editar(g));
    }
    acc.querySelector('.borrar').addEventListener('click', () => borrar(g));
    tbody.append(tr);
  }
}

// ---------- Presupuestos ----------
const TOTAL = 'Total';
let presPeriodo = 'mes';
async function cargarPresupuestos() {
  try { estado.presupuestos = await api('/api/presupuestos'); } catch { /* la sección queda vacía */ }
  pintarPresupuestos();
}

// Rango [desde, hasta] (AAAA-MM-DD) del periodo elegido dentro del mes visible.
function rangoPeriodo(mes, periodo) {
  const ultimo = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0).getDate();
  const d = (n) => `${mes}-${String(n).padStart(2, '0')}`;
  if (periodo === 'q1') return { desde: d(1), hasta: d(15), dias: 15 };
  if (periodo === 'q2') return { desde: d(16), hasta: d(ultimo), dias: ultimo - 15 };
  return { desde: d(1), hasta: d(ultimo), dias: ultimo };
}

// Lo gastado por presupuesto en un periodo. El total no cuenta depósitos a trading (son inversión).
function gastadoEn(cat, desde, hasta) {
  return sumaUsd(estado.movs.filter((g) => tipoDe(g) === 'egreso' && g.fecha >= desde && g.fecha <= hasta &&
    (cat === TOTAL ? !g.trading : g.categoria === cat)));
}

function estadoPres(gastado, limite) {
  const pct = limite > 0 ? (gastado / limite) * 100 : 0;
  return { pct, clase: pct > 100 ? 'pasado' : pct >= 80 ? 'alerta' : 'ok', etiqueta: pct > 100 ? '✕ Te pasaste' : pct >= 80 ? '⚠ Cerca del límite' : '✓ Vas bien' };
}

function pintarPresupuestos() {
  const lista = [...(estado.presupuestos || [])].sort((a, b) => (a.categoria === TOTAL ? -1 : b.categoria === TOTAL ? 1 : a.categoria.localeCompare(b.categoria)));
  const { desde, hasta, dias } = rangoPeriodo(estado.mes, presPeriodo);
  const factor = presPeriodo === 'mes' ? 1 : 0.5;
  const enCurso = estado.hoy >= desde && estado.hoy <= hasta;
  const pasado = estado.hoy > hasta;
  const transcurridos = enCurso ? Number(estado.hoy.slice(8)) - Number(desde.slice(8)) + 1 : pasado ? dias : 0;
  const quedan = dias - transcurridos + (enCurso ? 1 : 0); // hoy todavía cuenta

  const vp = VERSICULOS.filter((v) => v.tema === 'planificacion');
  $('#pres-vers').innerHTML = vp.length ? (() => { const v = vp[indiceDelDia(estado.hoy || '2026-01-01') % vp.length]; return `«${esc(v.texto)}» <b>— ${esc(v.ref)}</b>`; })() : '';

  const cont = $('#pres-lista');
  cont.innerHTML = '';
  $('#pres-vacio').hidden = lista.length > 0;
  $('#pres-nota').hidden = !lista.length;
  const nombrePeriodo = presPeriodo === 'mes' ? nombreMes(estado.mes) : `${presPeriodo === 'q1' ? 'la 1ª' : 'la 2ª'} quincena de ${MESES[Number(estado.mes.slice(5, 7)) - 1]}`;
  if (!lista.length) { $('#pres-resumen').textContent = 'Decide antes cuánto puedes gastar y la app te avisa cuando te acerques.'; return; }
  const pasados = lista.filter((p) => gastadoEn(p.categoria, desde, hasta) > p.limite_usd * factor + 0.005).length;
  $('#pres-resumen').innerHTML = `${nombrePeriodo[0].toUpperCase() + nombrePeriodo.slice(1)} · ` +
    (pasados ? `<span class="neg">${pasados} ${pasados === 1 ? 'presupuesto excedido' : 'presupuestos excedidos'}</span>` : '<span class="pos">todo dentro del límite</span>');

  for (const p of lista) {
    const limite = p.limite_usd * factor;
    const gastado = gastadoEn(p.categoria, desde, hasta);
    const resta = limite - gastado;
    const { pct, clase, etiqueta } = estadoPres(gastado, limite);
    let info;
    if (resta < -0.005) info = `Te pasaste por <strong class="neg">${usd(-resta)}</strong>`;
    else if (enCurso) info = `Te quedan <strong>${usd(resta)}</strong> · <strong>${usd(resta / quedan)}</strong> ${quedan === 1 ? 'para hoy' : `al día los próximos ${quedan} días`}`;
    else if (pasado) info = `Cerraste con <strong class="pos">${usd(resta)}</strong> de margen`;
    else info = `Disponible: <strong>${usd(limite)}</strong>`;
    const ritmo = enCurso ? (transcurridos / dias) * 100 : null;
    if (enCurso && clase === 'ok' && transcurridos >= 7 && pct > ritmo + 15) info += ' · <span class="neg">vas más rápido de lo previsto</span>';

    const div = document.createElement('div');
    div.className = `pres${p.categoria === TOTAL ? ' total' : ''}`;
    div.innerHTML = `
      <div class="pres-head"><span>${p.categoria === TOTAL ? '🧾 Todos los gastos' : esc(p.categoria)}</span>
        <span><span class="pres-estado ${clase}">${etiqueta}</span><button class="icono editar" title="Cambiar límite">✎</button><button class="icono borrar" title="Quitar presupuesto">✕</button></span></div>
      <div class="pres-cifras"><strong>${usd(gastado)}</strong><span class="muted">de ${usd(limite)} · ${fmt(pct, 0)}%</span></div>
      <div class="pres-pista" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(p.categoria)}">
        <div class="pres-barra ${clase}" style="width:${Math.min(100, pct)}%"></div>
        ${ritmo !== null && enCurso ? `<div class="pres-ritmo" style="left:calc(${ritmo}% - 1px)" title="Hoy: llevas ${fmt(ritmo, 0)}% del periodo"></div>` : ''}
      </div>
      <p class="pres-info">${info}</p>`;
    div.querySelector('.editar').addEventListener('click', () => abrirFormPres(p));
    div.querySelector('.borrar').addEventListener('click', async () => {
      if (!confirm(`¿Quitar el presupuesto de ${p.categoria === TOTAL ? 'todos los gastos' : p.categoria}?`)) return;
      await api(`/api/presupuestos/${encodeURIComponent(p.categoria)}`, { method: 'DELETE' }).catch((ex) => aviso(ex.message));
      cargarPresupuestos();
    });
    cont.append(div);
  }
}

const formPres = $('#form-pres');
function abrirFormPres(p) {
  const sel = $('#pres-cat');
  sel.innerHTML = '';
  sel.add(new Option('Todos los gastos (total)', TOTAL));
  (estado.categorias.egreso || []).forEach((c) => sel.add(new Option(c, c)));
  if (p) sel.value = p.categoria;
  else {
    const usadas = new Set((estado.presupuestos || []).map((x) => x.categoria));
    sel.value = [...sel.options].find((o) => !usadas.has(o.value))?.value || TOTAL;
  }
  formPres.limite_usd.value = p ? fmt(p.limite_usd) : '';
  formPres.hidden = false;
  formPres.limite_usd.focus();
}
$('#btn-nuevo-pres').addEventListener('click', () => abrirFormPres(null));
$('#cancelar-pres').addEventListener('click', () => { formPres.hidden = true; });
formPres.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/presupuestos', { method: 'PUT', body: JSON.stringify({ categoria: formPres.categoria.value, limite_usd: parsearMonto(formPres.limite_usd.value) }) });
    formPres.hidden = true;
    formPres.reset();
    await cargarPresupuestos();
  } catch (ex) {
    aviso(`No se pudo guardar el presupuesto: ${ex.message}`);
  }
});
document.querySelectorAll('input[name="pres-periodo"]').forEach((r) => r.addEventListener('change', () => {
  presPeriodo = r.value;
  guardarPref('gastos.presPeriodo', r.value);
  pintarPresupuestos();
}));

// Tras registrar un egreso, avisa si ese presupuesto (o el total) se acerca o pasa del límite este mes.
function avisoPresupuesto(mov) {
  if (!mov || tipoDe(mov) !== 'egreso' || !estado.presupuestos?.length) return;
  const mes = mov.fecha.slice(0, 7);
  const { desde, hasta } = rangoPeriodo(mes, 'mes');
  const msgs = [];
  for (const p of estado.presupuestos) {
    if (p.categoria !== TOTAL && p.categoria !== mov.categoria) continue;
    const gastado = gastadoEn(p.categoria, desde, hasta);
    const pct = (gastado / p.limite_usd) * 100;
    const nombre = p.categoria === TOTAL ? 'tu presupuesto total' : `tu presupuesto de ${p.categoria}`;
    if (pct > 100) msgs.push(`Te pasaste de ${nombre}: llevas ${usd(gastado)} de ${usd(p.limite_usd)}.`);
    else if (pct >= 80) msgs.push(`Ojo: ya usaste el ${fmt(pct, 0)}% de ${nombre} (quedan ${usd(p.limite_usd - gastado)}).`);
  }
  if (msgs.length) aviso(msgs.join(' '));
}

// ---------- Meta mensual de ahorro y logros ----------
const cap = (t) => t[0].toUpperCase() + t.slice(1);
async function cargarAjustes() {
  try { estado.ajustes = await api('/api/ajustes'); } catch { /* sin meta */ }
  pintarMetaMensual();
}

// Lo ahorrado en un mes AAAA-MM = su balance (ingresos − egresos), el mismo de "Balance del mes".
const apartadoEn = (mes) => estado.movs.filter((g) => g.fecha.slice(0, 7) === mes)
  .reduce((s, g) => s + (tipoDe(g) === 'ingreso' ? g.monto_usd : -g.monto_usd), 0);

function mesesEntre(desde, hasta) {
  const r = [];
  for (let m = desde; m <= hasta; m = moverMes(m, 1)) r.push(m);
  return r;
}

// Calcula logros: meses cumplidos, racha actual, mejor racha e insignias.
function calcularLogros() {
  const meta = estado.ajustes?.ahorro_mensual_usd;
  if (!meta) return null;
  const mesHoy = estado.hoy.slice(0, 7);
  const primerMov = estado.movs.reduce((min, g) => (g.fecha < min ? g.fecha : min), mesHoy).slice(0, 7);
  const desde = [estado.ajustes.ahorro_desde || mesHoy, primerMov].sort()[0];
  const meses = mesesEntre(desde, mesHoy).map((m) => {
    const ap = apartadoEn(m);
    return { mes: m, apartado: ap, cumplido: ap >= meta - 0.005, enCurso: m === mesHoy };
  });
  // Racha: meses seguidos cumplidos hasta hoy; el mes en curso sin cumplir todavía no la rompe.
  let racha = 0;
  for (let i = meses.length - 1; i >= 0; i--) {
    if (meses[i].cumplido) racha++;
    else if (meses[i].enCurso) continue;
    else break;
  }
  let mejor = 0, corrida = 0;
  for (const m of meses) { corrida = m.cumplido ? corrida + 1 : 0; mejor = Math.max(mejor, corrida); }
  const logros = meses.filter((m) => m.cumplido).length;
  const totalAhorrado = meses.reduce((s, m) => s + Math.max(0, m.apartado), 0);
  const insignias = [
    { icono: '🥉', nombre: 'Primer logro', desc: 'Cumple tu meta un mes', ok: logros >= 1 },
    { icono: '🥈', nombre: 'Constante', desc: '3 meses seguidos', ok: mejor >= 3 },
    { icono: '🥇', nombre: 'Medio año', desc: '6 meses seguidos', ok: mejor >= 6 },
    { icono: '👑', nombre: 'Mayordomo fiel', desc: '12 meses seguidos', ok: mejor >= 12 },
    { icono: '💪', nombre: 'Doble esfuerzo', desc: `Ahorra ${usd(meta * 2)} en un mes`, ok: meses.some((m) => m.apartado >= meta * 2 - 0.005) },
    { icono: '💎', nombre: 'Primeros $1.000', desc: 'Suma $1.000 de balance a favor', ok: totalAhorrado >= 1000 },
  ];
  return { meta, meses, racha, mejor, logros, insignias, desde };
}

function pintarMetaMensual() {
  const cont = $('#meta-mensual');
  const L = calcularLogros();
  if (!L) {
    cont.innerHTML = `
      <div class="mm-vacia">
        <span>🏆 <strong>Meta mensual de ahorro</strong><br><span class="muted">Decide cuánto quieres que te quede a favor cada mes (tu balance) y gana un logro cada vez que lo cumplas.</span></span>
        <button type="button" class="btn btn-primary btn-sm mm-editar">Poner meta</button>
      </div>`;
    cont.querySelector('.mm-editar').addEventListener('click', editarMetaMensual);
    return;
  }
  const mes = estado.mes;
  const ap = apartadoEn(mes);
  const pct = Math.max(0, (ap / L.meta) * 100);
  const cumplido = ap >= L.meta - 0.005;
  const esActual = mes === estado.hoy.slice(0, 7);
  const futuro = mes > estado.hoy.slice(0, 7);
  const antes = mes < L.desde;
  let info;
  if (cumplido) info = `🏅 <strong>¡Logro de ${MESES[Number(mes.slice(5)) - 1]} desbloqueado!</strong>${ap > L.meta + 0.005 ? ` Ahorraste ${usd(ap - L.meta)} de más.` : ''}`;
  else if (esActual) {
    const ultimo = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0).getDate();
    const quedan = ultimo - Number(estado.hoy.slice(8)) + 1;
    info = ap < 0
      ? `Vas en negativo: gastaste ${usd(-ap)} más de lo que ganaste. Necesitas <strong>${usd(L.meta - ap)}</strong> a favor en ${quedan} ${quedan === 1 ? 'día' : 'días'}.`
      : `Te faltan <strong>${usd(L.meta - ap)}</strong> · quedan ${quedan} ${quedan === 1 ? 'día' : 'días'} para ganar el logro`;
  } else if (futuro) info = 'Este mes todavía no empieza.';
  else if (antes) info = 'No hay movimientos registrados antes de este mes.';
  else info = `Este mes no se cumplió: faltaron <strong>${usd(L.meta - ap)}</strong>.`;

  const tira = L.meses.slice(-12).map((m) => {
    const clase = m.cumplido ? 'ok' : m.enCurso ? 'curso' : 'no';
    const ico = m.cumplido ? '🏅' : m.enCurso ? `${Math.max(0, Math.min(99, Math.floor((m.apartado / L.meta) * 100)))}%` : '·';
    return `<button type="button" class="mm-mes ${clase}${m.mes === mes ? ' sel' : ''}" data-mes="${m.mes}" title="${nombreMes(m.mes)}: ${usd(m.apartado)} de ${usd(L.meta)}">
      <span class="mm-ico">${ico}</span><span class="mm-lbl">${cap(MESES_CORTOS[Number(m.mes.slice(5)) - 1])}</span></button>`;
  }).join('');

  cont.innerHTML = `
    <div class="mm-head">
      <span>🏆 <strong>Meta mensual: ${usd(L.meta)}</strong> <button type="button" class="icono mm-editar" title="Cambiar meta mensual">✎</button></span>
      <span class="mm-kpis">
        <span title="Meses seguidos cumpliendo la meta">🔥 <strong>${L.racha}</strong> ${L.racha === 1 ? 'mes' : 'meses'} de racha</span>
        <span>🏅 <strong>${L.logros}</strong> ${L.logros === 1 ? 'logro' : 'logros'}</span>
      </span>
    </div>
    <div class="mm-cifras"><strong class="${ap < 0 ? 'neg' : ''}">${usd(Math.abs(ap))}</strong><span class="muted">de ${usd(L.meta)} en ${nombreMes(mes)} · ${fmt(Math.min(pct, 999), 0)}%</span></div>
    <div class="meta-pista mm-pista" role="progressbar" aria-valuenow="${Math.round(Math.min(100, pct))}" aria-valuemin="0" aria-valuemax="100" aria-label="Meta mensual de ahorro">
      <div class="meta-barra${cumplido ? ' dorada' : ''}" style="width:${Math.min(100, pct)}%"></div></div>
    <p class="meta-info">${info}</p>
    <p class="mm-nota">Se calcula solo con tu <b>balance del mes</b>: lo que ganaste menos lo que gastaste.</p>
    <div class="mm-tira" aria-label="Logros por mes">${tira}</div>
    <div class="mm-insignias">${L.insignias.map((i) => `
      <span class="mm-ins${i.ok ? ' ok' : ''}" title="${esc(i.desc)}"><span class="mm-ins-ico">${i.ok ? i.icono : '🔒'}</span>
        <span><b>${esc(i.nombre)}</b><small>${esc(i.desc)}</small></span></span>`).join('')}</div>`;
  cont.querySelector('.mm-editar').addEventListener('click', editarMetaMensual);
  cont.querySelectorAll('.mm-mes').forEach((b) => b.addEventListener('click', () => { estado.mes = b.dataset.mes; estado.dia = null; pintar(); }));
}

async function editarMetaMensual() {
  const actual = estado.ajustes?.ahorro_mensual_usd;
  const r = prompt('¿Cuánto quieres ahorrar cada mes? (en $)\nDeja vacío o pon 0 para quitar la meta.', actual ? fmt(actual) : '150');
  if (r === null) return;
  try {
    estado.ajustes = await api('/api/ajustes', { method: 'PUT', body: JSON.stringify({ ahorro_mensual_usd: r.trim() === '' ? 0 : parsearMonto(r) }) });
    pintarMetaMensual();
  } catch (ex) { aviso(`No se pudo guardar la meta mensual: ${ex.message}`); }
}

// Si un aporte hace que el mes cumpla la meta, se celebra.
function celebrarSiLogro(mesAntes, apAntes) {
  const meta = estado.ajustes?.ahorro_mensual_usd;
  if (!meta || apAntes >= meta - 0.005 || apartadoEn(mesAntes) < meta - 0.005) return;
  const t = document.createElement('div');
  t.className = 'toast-logro';
  t.setAttribute('role', 'status');
  t.innerHTML = `<span class="tl-ico">🏅</span><span><strong>¡Logro desbloqueado!</strong><br>Cumpliste tu meta de ${usd(meta)} en ${nombreMes(mesAntes)}.<br><em>«Bien, buen siervo y fiel; sobre poco has sido fiel» — Mateo 25:21</em></span>`;
  t.addEventListener('click', () => t.remove());
  document.body.append(t);
  setTimeout(() => t.remove(), 7000);
  const c = document.createElement('div');
  c.className = 'confeti';
  c.innerHTML = Array.from({ length: 28 }, (_, i) => `<i style="left:${(i * 37) % 100}%;animation-delay:${(i % 7) * 0.08}s;background:${['#10b981', '#f59e0b', '#3b82f6', '#ef4444', '#a855f7'][i % 5]}"></i>`).join('');
  document.body.append(c);
  setTimeout(() => c.remove(), 2600);
}

// ---------- Ahorros ----------
async function cargarAhorros() {
  try {
    const d = await api('/api/ahorros');
    estado.metas = d.metas;
    estado.aportes = d.aportes;
  } catch { /* si falla, la sección queda vacía */ }
  pintarAhorros();
  pintarMetaMensual();
}

function mesesHasta(fecha) {
  const [a1, m1] = estado.hoy.split('-').map(Number);
  const [a2, m2] = fecha.split('-').map(Number);
  return (a2 - a1) * 12 + (m2 - m1) + 1; // incluye el mes actual
}

function pintarAhorros() {
  const total = estado.metas.reduce((s, m) => s + m.ahorrado, 0);
  const delMesAhorro = estado.aportes.filter((a) => a.fecha.slice(0, 7) === estado.mes).reduce((s, a) => s + a.monto_usd, 0);
  const ingMes = sumaUsd(delMes().filter((g) => tipoDe(g) === 'ingreso'));
  $('#ahorro-total').innerHTML = estado.metas.length
    ? `Tienes ahorrado <strong>${usd(total)}</strong>${estado.tasa ? ` (≈ Bs. ${fmt(total * estado.tasa)})` : ''}` +
      (delMesAhorro ? ` · En ${nombreMes(estado.mes)} apartaste <strong>${usd(delMesAhorro)}</strong>${ingMes > 0 ? ` (${fmt((delMesAhorro / ingMes) * 100, 0)}% de lo que ganaste)` : ''}` : '')
    : 'Aparta dinero para tus metas y mira cómo crece.';

  const versAhorro = VERSICULOS.filter((v) => v.tema === 'ahorro');
  const va = versAhorro[(indiceDelDia(estado.hoy || '2026-01-01')) % versAhorro.length];
  $('#ahorro-vers').innerHTML = `«${esc(va.texto)}» <b>— ${esc(va.ref)}</b>`;

  const cont = $('#metas');
  cont.innerHTML = '';
  $('#metas-vacio').hidden = estado.metas.length > 0;
  for (const m of estado.metas) {
    const pct = Math.min(100, (m.ahorrado / m.objetivo_usd) * 100);
    const falta = Math.max(0, m.objetivo_usd - m.ahorrado);
    const cumplida = falta <= 0.005;
    let info = cumplida ? '🎉 <strong>¡Meta cumplida!</strong>' : `Faltan <strong>${usd(falta)}</strong>`;
    if (!cumplida && m.fecha_limite) {
      const meses = mesesHasta(m.fecha_limite);
      const [a, mm] = m.fecha_limite.split('-');
      info += meses >= 1
        ? ` · Aparta <strong>${usd(falta / meses)}</strong> al mes hasta ${MESES[Number(mm) - 1]} ${a}`
        : ' · <span class="neg">La fecha límite ya pasó</span>';
    }
    const movs = estado.aportes.filter((a) => a.meta_id === m.id).slice(0, 3);
    const div = document.createElement('div');
    div.className = `meta${cumplida ? ' cumplida' : ''}`;
    div.innerHTML = `
      <div class="meta-head">
        <span class="meta-nombre"><span class="meta-emoji">${esc(m.emoji)}</span><span class="n"></span></span>
        <span><button class="icono editar" title="Editar meta">✎</button><button class="icono borrar" title="Borrar meta">✕</button></span>
      </div>
      <div class="meta-cifras"><strong>${usd(m.ahorrado)}</strong><span class="muted">de ${usd(m.objetivo_usd)} · ${fmt(pct, 0)}%</span></div>
      <div class="meta-pista" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><div class="meta-barra" style="width:${pct}%"></div></div>
      <p class="meta-info">${info}</p>
      <div class="meta-acc">
        <button type="button" class="btn btn-primary aportar">+ Aportar</button>
        <button type="button" class="btn btn-sec retirar" ${m.ahorrado > 0 ? '' : 'disabled'}>Retirar</button>
      </div>
      ${movs.length ? '<ul class="meta-movs"></ul>' : ''}`;
    div.querySelector('.n').textContent = m.nombre;
    const ul = div.querySelector('.meta-movs');
    for (const a of movs) {
      const li = document.createElement('li');
      const signo = a.tipo === 'retiro' ? '−' : '+';
      li.innerHTML = `<span></span><span><b class="${a.tipo === 'retiro' ? 'neg' : 'pos'}">${signo}${a.moneda === 'VES' ? 'Bs. ' + fmt(a.monto) : usd(a.monto)}</b>` +
        `<button class="icono" title="Borrar este movimiento">✕</button></span>`;
      li.querySelector('span').textContent = `${a.fecha}${a.nota ? ' · ' + a.nota : ''}`;
      li.querySelector('button').addEventListener('click', async () => {
        if (!confirm('¿Borrar este movimiento de ahorro?')) return;
        await api(`/api/aportes/${a.id}`, { method: 'DELETE' }).catch((ex) => aviso(ex.message));
        cargarAhorros();
      });
      ul?.append(li);
    }
    div.querySelector('.aportar').addEventListener('click', () => abrirAporte(m, 'aporte'));
    div.querySelector('.retirar').addEventListener('click', () => abrirAporte(m, 'retiro'));
    div.querySelector('.editar').addEventListener('click', () => editarMeta(m));
    div.querySelector('.borrar').addEventListener('click', async () => {
      if (!confirm(`¿Borrar la meta "${m.nombre}" y todo su historial de aportes?`)) return;
      await api(`/api/metas/${m.id}`, { method: 'DELETE' }).catch((ex) => aviso(ex.message));
      cargarAhorros();
    });
    cont.append(div);
  }
}

const formMeta = $('#form-meta');
function abrirFormMeta(m) {
  estado.editandoMeta = m ? m.id : null;
  formMeta.hidden = false;
  formMeta.emoji.value = m?.emoji || '🎯';
  formMeta.nombre.value = m?.nombre || '';
  formMeta.objetivo_usd.value = m ? fmt(m.objetivo_usd) : '';
  formMeta.fecha_limite.value = m?.fecha_limite || '';
  formMeta.fecha_limite.min = estado.hoy;
  $('#guardar-meta').textContent = m ? 'Guardar cambios' : 'Crear meta';
  formMeta.nombre.focus();
}
const editarMeta = (m) => abrirFormMeta(m);
$('#btn-nueva-meta').addEventListener('click', () => abrirFormMeta(null));
$('#cancelar-meta').addEventListener('click', () => { formMeta.hidden = true; });
formMeta.addEventListener('submit', async (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(formMeta));
  datos.objetivo_usd = parsearMonto(datos.objetivo_usd);
  try {
    if (estado.editandoMeta) await api(`/api/metas/${estado.editandoMeta}`, { method: 'PUT', body: JSON.stringify(datos) });
    else await api('/api/metas', { method: 'POST', body: JSON.stringify(datos) });
    formMeta.hidden = true;
    formMeta.reset();
    await cargarAhorros();
  } catch (ex) {
    aviso(`No se pudo guardar la meta: ${ex.message}`);
  }
});

const formAporte = $('#form-aporte');
function abrirAporte(meta, tipo) {
  estado.aporteDe = { meta, tipo };
  $('#aporte-titulo').textContent = `${tipo === 'retiro' ? 'Retirar de' : 'Aportar a'} ${meta.emoji} ${meta.nombre}`;
  $('#aporte-guardar').textContent = tipo === 'retiro' ? 'Retirar' : 'Aportar';
  formAporte.reset();
  formAporte.moneda.value = leerPref('gastos.moneda') === 'VES' ? 'VES' : 'USD';
  formAporte.fecha.value = estado.hoy;
  formAporte.fecha.max = estado.hoy;
  $('#aporte-error').hidden = true;
  previewAporte();
  $('#dlg-aporte').showModal();
  formAporte.monto.focus();
}
function previewAporte() {
  const monto = parsearMonto(formAporte.monto.value);
  const el = $('#aporte-prev');
  if (!(monto > 0)) { el.textContent = ''; return; }
  const usdVal = formAporte.moneda.value === 'USD' ? monto : estado.tasa ? monto / estado.tasa : 0;
  el.textContent = formAporte.moneda.value === 'USD'
    ? `${usd(monto)}${estado.tasa ? ` (≈ Bs. ${fmt(monto * estado.tasa)})` : ''}`
    : `Bs. ${fmt(monto)} (≈ ${usd(usdVal)})`;
}
formAporte.monto.addEventListener('input', previewAporte);
formAporte.moneda.addEventListener('change', previewAporte);
$('#aporte-cerrar').addEventListener('click', () => $('#dlg-aporte').close());
formAporte.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { meta, tipo } = estado.aporteDe;
  const datos = { ...Object.fromEntries(new FormData(formAporte)), tipo };
  try {
    await api(`/api/metas/${meta.id}/aportes`, { method: 'POST', body: JSON.stringify(datos) });
    $('#dlg-aporte').close();
    await cargarAhorros();
  } catch (ex) {
    const err = $('#aporte-error');
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// ---------- Cuenta de trading ----------
const TRD = {
  deposito: { nombre: 'Depósito', tag: 'tag-dep', explica: 'Sale de tu bolsillo al bróker. Se anotará como <b>egreso</b> (categoría Trading) en tus movimientos, porque ese dinero queda en riesgo.' },
  retiro: { nombre: 'Retiro', tag: 'tag-ret', explica: 'Sacas dinero del bróker a tu bolsillo. Se anotará como <b>ingreso</b> (categoría Trading) en tus movimientos.' },
  ganancia: { nombre: 'Ganancia', tag: 'tag-gan', explica: 'Resultado positivo de tus operaciones. Solo sube el saldo de la cuenta; <b>no</b> cambia tu balance personal.' },
  perdida: { nombre: 'Pérdida', tag: 'tag-per', explica: 'Resultado negativo de tus operaciones. Solo baja el saldo de la cuenta; <b>no</b> cambia tu balance personal.' },
};

async function cargarTrading() {
  try {
    estado.trading = (await api('/api/trading')).movs;
  } catch { /* sin datos */ }
  pintarTrading();
}

function pintarTrading() {
  const movs = estado.trading;
  const suma = (tipo) => movs.filter((m) => m.tipo === tipo).reduce((s, m) => s + Math.abs(m.monto_usd), 0);
  const dep = suma('deposito'), ret = suma('retiro'), gan = suma('ganancia'), per = suma('perdida');
  // De tu bolsillo = depósitos que se anotaron como egreso; el resto es saldo inicial
  const depBolsillo = movs.filter((m) => m.tipo === 'deposito' && m.gasto_id).reduce((s, m) => s + m.monto_usd, 0);
  const saldoInicial = dep - depBolsillo;
  const saldo = dep - ret + gan - per;
  const pyg = gan - per;
  const delMesT = movs.filter((m) => m.fecha.slice(0, 7) === estado.mes);
  const pygMes = delMesT.filter((m) => m.tipo === 'ganancia' || m.tipo === 'perdida').reduce((s, m) => s + m.monto_usd, 0);
  const color = (el, v) => { el.className = v > 0 ? 'pos' : v < 0 ? 'neg' : ''; };

  $('#trd-saldo').textContent = usd(saldo);
  $('#trd-saldo-sub').textContent = estado.tasa && saldo ? `≈ Bs. ${fmt(saldo * estado.tasa)}` : '';
  $('#trd-pyg').textContent = conSigno(pyg);
  color($('#trd-pyg'), pyg);
  $('#trd-pyg-sub').textContent = dep ? `${pyg >= 0 ? '+' : '−'}${fmt(Math.abs((pyg / dep) * 100), 1)}% sobre el capital (${usd(dep)})` : '';
  $('#trd-mes-label').textContent = `Resultado ${nombreMes(estado.mes)}`;
  $('#trd-mes').textContent = conSigno(pygMes);
  color($('#trd-mes'), pygMes);
  $('#trd-mes-sub').textContent = pygMes < 0 ? 'Mes en pérdida: no cuentes con este dinero' : delMesT.length ? `${delMesT.length} movimiento(s)` : 'Sin movimientos';
  $('#trd-rec').textContent = depBolsillo ? `${fmt((ret / depBolsillo) * 100, 0)}%` : ret ? `+${usd(ret)}` : '—';
  $('#trd-rec-sub').textContent = depBolsillo
    ? `Retiraste ${usd(ret)} de ${usd(depBolsillo)} que salieron de tu bolsillo`
    : saldoInicial ? `Saldo inicial ${usd(saldoInicial)} (no se descontó de tus gastos)${ret ? ` · retiraste ${usd(ret)}` : ''}` : '';

  // Lista de movimientos
  const ul = $('#trd-movs');
  ul.innerHTML = '';
  $('#trd-vacio').hidden = movs.length > 0;
  for (const m of movs.slice(0, 10)) {
    const inicial = m.tipo === 'deposito' && !m.gasto_id;
    const t = inicial ? { nombre: 'Saldo inicial', tag: 'tag-ini' } : TRD[m.tipo];
    const li = document.createElement('li');
    const positivo = m.tipo === 'ganancia' || m.tipo === 'retiro';
    li.innerHTML = `<span class="f">${m.fecha}</span><span><span class="tag ${t.tag}">${t.nombre}</span><span class="nota"></span></span>` +
      `<span class="m ${m.tipo === 'ganancia' ? 'pos' : m.tipo === 'perdida' ? 'neg' : ''}">${m.moneda === 'VES' ? 'Bs. ' + fmt(m.monto) : usd(m.monto)}</span>` +
      `<button class="icono borrar" title="Borrar">✕</button>`;
    li.querySelector('.nota').textContent = m.nota;
    if (m.tipo === 'deposito' && m.gasto_id) {
      const b = document.createElement('button');
      b.className = 'btn-link mini';
      b.textContent = 'Era saldo previo';
      b.title = 'Ese dinero ya estaba en la cuenta: quitarlo de tus egresos';
      b.addEventListener('click', async () => {
        if (!confirm('¿Este dinero ya estaba en la cuenta de trading?\n\nSe quitará el egreso de tus movimientos y quedará como saldo inicial.')) return;
        await api(`/api/trading/${m.id}`, { method: 'PUT', body: JSON.stringify({ sin_egreso: true }) }).catch((ex) => aviso(ex.message));
        await Promise.all([cargarTrading(), cargarMovimientos()]);
      });
      li.querySelector('.nota').after(b);
    }
    li.querySelector('.borrar').addEventListener('click', async () => {
      const extra = m.gasto_id ? `\nTambién se borrará su ${m.tipo === 'deposito' ? 'egreso' : 'ingreso'} de tus movimientos.` : '';
      if (!confirm(`¿Borrar este ${t.nombre.toLowerCase()}?${extra}`)) return;
      await api(`/api/trading/${m.id}`, { method: 'DELETE' }).catch((ex) => aviso(ex.message));
      await Promise.all([cargarTrading(), cargarMovimientos()]);
    });
    void positivo;
    ul.append(li);
  }
  pintarGraficoTrading();
}

// Evolución del saldo de la cuenta (una sola serie)
function pintarGraficoTrading() {
  const cont = $('#trd-grafico');
  const movs = [...estado.trading].sort((a, b) => (a.fecha === b.fecha ? a.id - b.id : a.fecha.localeCompare(b.fecha)));
  if (movs.length < 2) { cont.innerHTML = ''; return; }
  // Saldo al cierre de cada día con movimientos
  const puntos = [];
  let saldo = 0;
  for (const m of movs) {
    saldo += m.monto_usd;
    if (puntos.length && puntos.at(-1).fecha === m.fecha) puntos.at(-1).saldo = saldo;
    else puntos.push({ fecha: m.fecha, saldo });
  }
  const W = Math.max(300, Math.round(cont.clientWidth || 700));
  const H = 180, ml = 50, mr = 10, mt = 14, mb = 24;
  const iw = W - ml - mr, ih = H - mt - mb;
  const vals = puntos.map((p) => p.saldo);
  let min = Math.min(0, ...vals), max = Math.max(...vals);
  if (max === min) max = min + 1;
  const pad = (max - min) * 0.1; max += pad; if (min < 0) min -= pad;
  const x = (i) => ml + (puntos.length === 1 ? iw / 2 : (i / (puntos.length - 1)) * iw);
  const y = (v) => mt + ih - ((v - min) / (max - min)) * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución del saldo de la cuenta de trading">`;
  for (let k = 0; k <= 3; k++) {
    const v = min + ((max - min) * k) / 3;
    svg += `<line class="grid" x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}"/><text class="eje" x="${ml - 6}" y="${y(v) + 4}" text-anchor="end">${usdCorto(v)}</text>`;
  }
  if (min < 0) svg += `<line class="cero" x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}"/>`;
  const linea = puntos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.saldo).toFixed(1)}`).join(' ');
  svg += `<path d="${linea} L${x(puntos.length - 1)},${y(Math.max(min, 0))} L${x(0)},${y(Math.max(min, 0))} Z" fill="rgba(59,130,246,.08)"/>`;
  svg += `<path d="${linea}" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linejoin="round"/>`;
  puntos.forEach((p, i) => { svg += `<circle cx="${x(i)}" cy="${y(p.saldo)}" r="4" fill="#3b82f6" stroke="#fff" stroke-width="2"/>`; });
  const primero = puntos[0].fecha, ultimo = puntos.at(-1).fecha;
  svg += `<text class="eje" x="${ml}" y="${H - 6}">${primero}</text><text class="eje" x="${W - mr}" y="${H - 6}" text-anchor="end">${ultimo}</text>`;
  const ancho = puntos.length > 1 ? iw / (puntos.length - 1) : iw;
  puntos.forEach((p, i) => { svg += `<rect class="hit" data-i="${i}" x="${x(i) - ancho / 2}" y="${mt}" width="${ancho}" height="${ih}"/>`; });
  svg += '</svg>';
  cont.innerHTML = svg;
  cont.querySelectorAll('.hit').forEach((r) => {
    const p = puntos[Number(r.dataset.i)];
    const html = `<strong>${esc(fechaLarga(p.fecha))}</strong><br>Saldo de la cuenta: <b>${usd(p.saldo)}</b>`;
    r.addEventListener('mousemove', (e) => mostrarTip(e, html));
    r.addEventListener('mouseleave', ocultarTip);
  });
}

const formTrd = $('#form-trading');
function tipoTrd() { return formTrd.querySelector('input[name="tipo"]:checked')?.value || 'deposito'; }
function abrirTrading(tipo) {
  formTrd.reset();
  const t = tipo === 'resultado' ? 'ganancia' : tipo;
  formTrd.querySelector(`input[name="tipo"][value="${t}"]`).checked = true;
  formTrd.moneda.value = 'USD';
  formTrd.fecha.value = estado.hoy;
  formTrd.fecha.max = estado.hoy;
  $('#trd-error').hidden = true;
  actualizarDlgTrd();
  $('#dlg-trading').showModal();
  formTrd.monto.focus();
}
function actualizarDlgTrd() {
  const t = tipoTrd();
  const inicial = t === 'deposito' && formTrd.sin_egreso.checked;
  $('#trd-check').hidden = t !== 'deposito';
  $('#trd-explica').innerHTML = inicial
    ? 'Dinero que <b>ya tenías en la cuenta</b>. Suma al saldo de trading, pero <b>no</b> se anota como egreso ni baja tu balance.'
    : TRD[t].explica;
  $('#trd-guardar').textContent = inicial ? 'Guardar saldo inicial' : `Guardar ${TRD[t].nombre.toLowerCase()}`;
  const monto = parsearMonto(formTrd.monto.value);
  $('#trd-prev').textContent = monto > 0
    ? formTrd.moneda.value === 'USD'
      ? `${usd(monto)}${estado.tasa ? ` (≈ Bs. ${fmt(monto * estado.tasa)})` : ''}`
      : `Bs. ${fmt(monto)}${estado.tasa ? ` (≈ ${usd(monto / estado.tasa)})` : ''}`
    : '';
}
formTrd.addEventListener('input', actualizarDlgTrd);
document.querySelectorAll('[data-trd]').forEach((b) => b.addEventListener('click', () => abrirTrading(b.dataset.trd)));
$('#trd-cerrar').addEventListener('click', () => $('#dlg-trading').close());
formTrd.addEventListener('submit', async (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(formTrd));
  datos.sin_egreso = formTrd.sin_egreso.checked && datos.tipo === 'deposito';
  try {
    await api('/api/trading', { method: 'POST', body: JSON.stringify(datos) });
    $('#dlg-trading').close();
    await Promise.all([cargarTrading(), cargarMovimientos()]);
  } catch (ex) {
    const err = $('#trd-error');
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// ---------- Versículo del día ----------
let indiceVers = null;
function pintarVersiculo() {
  if (indiceVers === null) indiceVers = indiceDelDia(estado.hoy || new Date().toISOString().slice(0, 10));
  const v = VERSICULOS[indiceVers];
  $('#vers-texto').textContent = `«${v.texto}»`;
  $('#vers-ref').innerHTML = `${esc(v.ref)} <small>· RV1909</small>`;
  $('#vers-tema').textContent = TEMAS[v.tema] || '';

  // Recordatorio de diezmo: 10% de lo que entró en el mes frente a lo registrado como diezmo
  const mes = delMes();
  const ing = sumaUsd(mes.filter((g) => tipoDe(g) === 'ingreso'));
  const diezmado = sumaUsd(mes.filter((g) => tipoDe(g) === 'egreso' && g.categoria === 'Diezmos y ofrendas'));
  const el = $('#vers-diezmo');
  el.hidden = !(ing > 0);
  if (ing > 0) {
    el.innerHTML = `Diezmo del mes (10% de ${usd(ing)}): <strong>${usd(ing * 0.1)}</strong> · ` +
      `Registrado en «Diezmos y ofrendas»: <strong>${usd(diezmado)}</strong>`;
  }
}
$('#vers-otro').addEventListener('click', () => {
  let n;
  do { n = Math.floor(Math.random() * VERSICULOS.length); } while (n === indiceVers && VERSICULOS.length > 1);
  indiceVers = n;
  pintarVersiculo();
});
$('#vers-compartir').addEventListener('click', async () => {
  const v = VERSICULOS[indiceVers];
  const texto = `«${v.texto}» — ${v.ref} (RV1909)`;
  try {
    if (navigator.share) await navigator.share({ text: texto });
    else {
      await navigator.clipboard.writeText(texto);
      $('#vers-compartir').textContent = '¡Copiado!';
      setTimeout(() => { $('#vers-compartir').textContent = 'Compartir'; }, 1500);
    }
  } catch { /* el usuario canceló */ }
});

function pintar() {
  pintarVersiculo();
  pintarPresupuestos();
  pintarAhorros();
  pintarMetaMensual();
  pintarTrading();
  $('#mes-titulo').textContent = nombreMes(estado.mes);
  $('#exportar').href = `/api/gastos.csv?mes=${estado.mes}`;
  pintarResumen();
  pintarCalendario();
  pintarDetalleDia();
  pintarCategorias();
  pintarPareto();
  pintarTendencia();
  pintarLista();
}

// Mismo criterio que el servidor (src/logic.js): "85.432" = 85 mil; la coma es decimal.
function parsearMonto(entrada) {
  let t = String(entrada ?? '').trim().replace(/[\s$€]|Bs\.?/gi, '');
  if (!t) return NaN;
  const ultPunto = t.lastIndexOf('.');
  const ultComa = t.lastIndexOf(',');
  if (ultPunto >= 0 && ultComa >= 0) {
    t = ultComa > ultPunto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (ultComa >= 0) {
    const partes = t.split(',');
    t = partes.length > 2 || (partes.length === 2 && partes[1].length === 3 && partes[0] !== '0') ? t.replace(/,/g, '') : t.replace(',', '.');
  } else if (ultPunto >= 0) {
    const partes = t.split('.');
    if (partes.length > 2 || (partes[1].length === 3 && partes[0] !== '0')) t = t.replace(/\./g, '');
  }
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

// ---------- Formulario ----------
const form = $('#form-gasto');
const LIMITE_USD_SOSPECHOSO = 2000;
const pareceBolivares = (monto) => form.moneda.value === 'USD' && monto >= LIMITE_USD_SOSPECHOSO;

// Recordar la última moneda usada en este dispositivo
const guardarPref = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };
const leerPref = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
form.moneda.addEventListener('change', () => guardarPref('gastos.moneda', form.moneda.value));

function tipoForm() {
  return form.querySelector('input[name="tipo"]:checked').value;
}

function llenarCategorias(tipo, seleccion) {
  const sel = $('#sel-categoria');
  sel.innerHTML = '';
  for (const c of estado.categorias[tipo] || []) sel.add(new Option(c, c));
  if (seleccion) sel.value = seleccion;
  form.dataset.tipo = tipo;
  $('#btn-guardar').textContent = estado.editando ? 'Guardar cambios' : tipo === 'ingreso' ? 'Guardar ingreso' : 'Guardar egreso';
  form.descripcion.placeholder = tipo === 'ingreso' ? '¿De dónde vino el dinero?' : '¿En qué gastaste?';
}

form.querySelectorAll('input[name="tipo"]').forEach((r) => r.addEventListener('change', () => llenarCategorias(tipoForm())));

function pintarEquivalente() {
  const monto = parsearMonto(form.monto.value);
  const el = $('#equivalente');
  form.monto.setCustomValidity(form.monto.value && !(monto > 0) ? 'Escribe un monto válido, por ejemplo 85.432 o 12,50' : '');
  if (!(monto > 0)) { el.textContent = ''; return; }
  const simbolo = form.moneda.value === 'USD' ? '$' : 'Bs. ';
  const leido = `Se guardará como ${simbolo}${fmt(monto)}`;
  if (!estado.tasa) { el.textContent = leido; return; }
  const enBs = form.moneda.value === 'USD' ? monto * estado.tasa : monto;
  const enUsd = form.moneda.value === 'USD' ? monto : monto / estado.tasa;
  const equiv = form.moneda.value === 'USD'
    ? `≈ Bs. ${fmt(enBs)}${estado.euro ? ` · €${fmt(enBs / estado.euro)}` : ''}`
    : `≈ $${fmt(enUsd)}${estado.euro ? ` · €${fmt(enBs / estado.euro)}` : ''}`;
  el.textContent = `${leido} (${equiv})`;
  el.classList.toggle('alerta', pareceBolivares(monto));
  if (pareceBolivares(monto)) el.textContent = `⚠️ ${leido}. ¿Seguro que son dólares? Si son bolívares, cambia la moneda a Bs.`;
}
form.monto.addEventListener('input', pintarEquivalente);
form.moneda.addEventListener('change', pintarEquivalente);

function limpiarForm() {
  estado.editando = null;
  form.descripcion.value = '';
  form.monto.value = '';
  form.fecha.value = estado.dia || estado.hoy;
  estado.fotosPendientes.forEach((f) => URL.revokeObjectURL(f.url));
  estado.fotosPendientes = [];
  pintarPreviews();
  $('#form-titulo').textContent = 'Registrar movimiento';
  $('#cancelar-edicion').hidden = true;
  llenarCategorias(tipoForm(), $('#sel-categoria').value);
  pintarEquivalente();
}

function editar(g) {
  estado.editando = g.id;
  form.querySelector(`input[name="tipo"][value="${tipoDe(g)}"]`).checked = true;
  llenarCategorias(tipoDe(g), g.categoria);
  form.descripcion.value = g.descripcion;
  form.monto.value = fmt(g.monto);
  form.moneda.value = g.moneda;
  form.metodo_pago.value = g.metodo_pago;
  form.fecha.value = g.fecha;
  $('#form-titulo').textContent = 'Editar movimiento';
  $('#cancelar-edicion').hidden = false;
  pintarEquivalente();
  $('#card-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('#cancelar-edicion').addEventListener('click', limpiarForm);

// ---------- Fotos de facturas ----------
async function comprimir(file) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error(`No se pudo leer ${file.name}`);
  let lado = 1600;
  let calidad = 0.75;
  for (let intento = 0; intento < 6; intento++) {
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * escala);
    c.height = Math.round(bmp.height * escala);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', calidad));
    const datos = await new Promise((r) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result).split(',')[1]);
      fr.readAsDataURL(blob);
    });
    if (datos.length <= 1_300_000) return { mime: 'image/jpeg', datos, url: URL.createObjectURL(blob) };
    lado *= 0.8;
    calidad = Math.max(0.5, calidad - 0.08);
  }
  throw new Error(`La foto ${file.name} es demasiado grande`);
}

$('#input-fotos').addEventListener('change', async (e) => {
  const archivos = [...e.target.files];
  e.target.value = '';
  for (const f of archivos) {
    if (estado.fotosPendientes.length >= 5) { aviso('Máximo 5 fotos por movimiento.'); break; }
    try {
      estado.fotosPendientes.push(await comprimir(f));
    } catch (ex) {
      aviso(ex.message);
    }
  }
  pintarPreviews();
});

function pintarPreviews() {
  const cont = $('#previews');
  cont.innerHTML = '';
  estado.fotosPendientes.forEach((f, i) => {
    const d = document.createElement('div');
    d.className = 'preview';
    d.innerHTML = `<img alt="Factura ${i + 1}" src="${f.url}"><button type="button" aria-label="Quitar foto">✕</button>`;
    d.querySelector('button').addEventListener('click', () => {
      URL.revokeObjectURL(f.url);
      estado.fotosPendientes.splice(i, 1);
      pintarPreviews();
    });
    cont.append(d);
  });
}

function abrirVisor(g) {
  $('#visor-titulo').textContent = `Facturas · ${g.descripcion}`;
  const cont = $('#visor-fotos');
  cont.innerHTML = '';
  g.facturas.forEach((id, i) => {
    const d = document.createElement('div');
    d.className = 'visor-foto';
    d.innerHTML = `<img alt="Factura ${i + 1}" src="/api/facturas/${id}" loading="lazy">
      <div><a class="btn-link" href="/api/facturas/${id}" target="_blank" rel="noopener">Abrir en tamaño completo</a>
      <button type="button" class="btn-link" style="color:var(--rojo)">Eliminar foto</button></div>`;
    d.querySelector('button').addEventListener('click', async () => {
      if (!confirm('¿Eliminar esta foto?')) return;
      await api(`/api/facturas/${id}`, { method: 'DELETE' });
      g.facturas = g.facturas.filter((x) => x !== id);
      d.remove();
      if (!g.facturas.length) $('#visor').close();
      pintarLista();
    });
    cont.append(d);
  });
  $('#visor').showModal();
}
$('#visor-cerrar').addEventListener('click', () => $('#visor').close());
$('#visor').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

// ---------- Guardar / borrar ----------
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-guardar');
  btn.disabled = true;
  aviso('');
  const datos = Object.fromEntries(new FormData(form));
  if (pareceBolivares(parsearMonto(datos.monto)) &&
      !confirm(`Vas a guardar ${usd(parsearMonto(datos.monto))} en DÓLARES.\n\n¿Es correcto? Si el monto es en bolívares, toca Cancelar y cambia la moneda a Bs.`)) {
    btn.disabled = false;
    form.moneda.focus();
    return;
  }
  try {
    const mesMov = (datos.fecha || estado.hoy).slice(0, 7);
    const balAntes = apartadoEn(mesMov);
    const mov = estado.editando
      ? await api(`/api/gastos/${estado.editando}`, { method: 'PUT', body: JSON.stringify(datos) })
      : await api('/api/gastos', { method: 'POST', body: JSON.stringify(datos) });
    for (const f of estado.fotosPendientes) {
      try {
        await api(`/api/gastos/${mov.id}/facturas`, { method: 'POST', body: JSON.stringify({ mime: f.mime, datos: f.datos }) });
      } catch (ex) {
        aviso(`El movimiento se guardó, pero una foto falló: ${ex.message}`);
      }
    }
    estado.mes = datos.fecha.slice(0, 7);
    limpiarForm();
    await cargarMovimientos();
    avisoPresupuesto(mov);
    celebrarSiLogro(mesMov, balAntes);
  } catch (ex) {
    aviso(`No se pudo guardar: ${ex.message}`);
  } finally {
    btn.disabled = false;
  }
});

async function borrar(g) {
  if (!confirm(`¿Borrar "${g.descripcion}"?${g.facturas?.length ? ' También se borrarán sus fotos.' : ''}${g.trading ? ' También se quitará de la cuenta de trading.' : ''}`)) return;
  try {
    await api(`/api/gastos/${g.id}`, { method: 'DELETE' });
    if (estado.editando === g.id) limpiarForm();
    await Promise.all([cargarMovimientos(), g.trading ? cargarTrading() : null]);
  } catch (ex) {
    aviso(`No se pudo borrar: ${ex.message}`);
  }
}

// ---------- Navegación y filtros ----------
$('#mes-ant').addEventListener('click', () => { estado.mes = moverMes(estado.mes, -1); estado.dia = null; pintar(); });
$('#mes-sig').addEventListener('click', () => { estado.mes = moverMes(estado.mes, 1); estado.dia = null; pintar(); });
$('#mes-hoy').addEventListener('click', () => { estado.mes = estado.hoy.slice(0, 7); estado.dia = null; pintar(); });
$('#limpiar-dia').addEventListener('click', () => { estado.dia = null; pintar(); });
document.querySelectorAll('input[name="filtro"]').forEach((r) => r.addEventListener('change', (e) => { estado.filtro = e.target.value; pintarLista(); }));

let tResize;
addEventListener('resize', () => {
  clearTimeout(tResize);
  tResize = setTimeout(() => { if (estado.mes) { pintarTendencia(); pintarGraficoTrading(); } }, 150);
});

// ---------- Inicio ----------
async function iniciar() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  const cfg = await api('/api/config');
  estado.hoy = cfg.hoy;
  estado.mes = estado.mes || cfg.hoy.slice(0, 7);
  estado.categorias = Array.isArray(cfg.categorias) ? { egreso: cfg.categorias, ingreso: cfg.categorias } : cfg.categorias;
  const selMet = $('#sel-metodo');
  if (!selMet.options.length) cfg.metodos.forEach((m) => selMet.add(new Option(m, m)));
  form.fecha.max = cfg.hoy;
  llenarCategorias('egreso');
  const monedaPref = leerPref('gastos.moneda');
  if (monedaPref === 'USD' || monedaPref === 'VES') form.moneda.value = monedaPref;
  const perPref = leerPref('gastos.presPeriodo');
  if (['mes', 'q1', 'q2'].includes(perPref)) {
    presPeriodo = perPref;
    document.querySelector(`input[name="pres-periodo"][value="${perPref}"]`).checked = true;
  }
  limpiarForm();
  pintar();
  await Promise.all([cargarTasa(), cargarMovimientos(), cargarAhorros(), cargarTrading(), cargarPresupuestos(), cargarAjustes()]);
}

(async () => {
  try {
    const s = await api('/api/sesion');
    $('#btn-logout').hidden = !s.requiereLogin;
    if (s.requiereLogin && !s.autenticado) mostrarLogin();
    else await iniciar();
  } catch {
    aviso('No se pudo conectar con el servidor.');
    $('#app').hidden = false;
  }
})();

// App instalable en el teléfono (PWA).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
let promptInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  promptInstalar = e;
  $('#btn-instalar').hidden = false;
});
$('#btn-instalar').addEventListener('click', async () => {
  if (!promptInstalar) return;
  promptInstalar.prompt();
  await promptInstalar.userChoice.catch(() => {});
  promptInstalar = null;
  $('#btn-instalar').hidden = true;
});
window.addEventListener('appinstalled', () => { $('#btn-instalar').hidden = true; });
