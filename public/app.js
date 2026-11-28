const $ = (sel) => document.querySelector(sel);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const estado = { tasa: null, gastos: [], hoy: '', mes: '', editando: null };

const fmt = (n) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nombreMes = (m) => (m ? `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
const sumaUsd = (lista) => lista.reduce((s, g) => s + (Number(g.monto_usd) || 0), 0);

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

// ---------- Carga de datos ----------
async function cargarTasa() {
  try {
    const t = await api('/api/tasa');
    estado.tasa = t.tasa;
    $('#tasa-valor').textContent = t.tasa ? `Bs. ${fmt(t.tasa)}` : 'No disponible';
    $('#tasa-fecha').textContent = t.fecha ? `${t.respaldo ? 'Última guardada' : 'Vigente'}: ${t.fecha}` : '';
    if (t.respaldo) aviso(t.tasa ? 'No se pudo consultar la tasa en vivo; se usa la última guardada.' : 'No se pudo obtener la tasa BCV en este momento.');
  } catch (e) {
    $('#tasa-valor').textContent = 'No disponible';
  }
  pintarEquivalente();
  pintarResumen();
}

async function cargarGastos() {
  estado.gastos = await api('/api/gastos');
  pintar();
}

// ---------- Render ----------
function delMes() {
  return estado.gastos.filter((g) => g.fecha.slice(0, 7) === estado.mes);
}

function pintarResumen() {
  const mes = delMes();
  const hoy = sumaUsd(estado.gastos.filter((g) => g.fecha === estado.hoy));
  const total = sumaUsd(mes);
  const bs = (usd) => (estado.tasa ? `Bs. ${fmt(usd * estado.tasa)} a tasa de hoy` : '');
  $('#stat-hoy').textContent = `$${fmt(hoy)}`;
  $('#stat-hoy-bs').textContent = bs(hoy);
  $('#stat-mes-label').textContent = `Total ${nombreMes(estado.mes)}`;
  $('#stat-mes').textContent = `$${fmt(total)}`;
  $('#stat-mes-bs').textContent = bs(total);
  $('#stat-cantidad').textContent = mes.length;
  $('#stat-promedio').textContent = mes.length ? `Promedio $${fmt(total / mes.length)}` : 'Sin gastos todavía';
}

function pintarMeses() {
  const meses = new Set([estado.hoy.slice(0, 7), estado.mes, ...estado.gastos.map((g) => g.fecha.slice(0, 7))]);
  const sel = $('#sel-mes');
  sel.innerHTML = '';
  [...meses].sort().reverse().forEach((m) => sel.add(new Option(nombreMes(m), m, false, m === estado.mes)));
  $('#exportar').href = `/api/gastos.csv?mes=${estado.mes}`;
}

function pintarCategorias() {
  const totales = {};
  delMes().forEach((g) => { totales[g.categoria] = (totales[g.categoria] || 0) + (Number(g.monto_usd) || 0); });
  const filas = Object.entries(totales).sort((a, b) => b[1] - a[1]);
  const max = filas.length ? filas[0][1] : 0;
  const cont = $('#categorias');
  cont.innerHTML = '';
  if (!filas.length) {
    cont.innerHTML = '<p class="muted">Sin gastos en este mes.</p>';
    return;
  }
  for (const [cat, usd] of filas) {
    const div = document.createElement('div');
    div.className = 'cat';
    div.innerHTML = `<div class="cat-fila"><span></span><strong></strong></div><div class="barra"><div></div></div>`;
    div.querySelector('span').textContent = cat;
    div.querySelector('strong').textContent = `$${fmt(usd)}`;
    div.querySelector('.barra > div').style.width = `${max ? Math.round((usd / max) * 100) : 0}%`;
    cont.append(div);
  }
}

function pintarLista() {
  const tbody = $('#lista');
  tbody.innerHTML = '';
  const lista = delMes();
  $('#vacio').hidden = lista.length > 0;
  for (const g of lista) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="num"></td>
      <td><div class="desc"></div><div class="sub"></div></td>
      <td class="cat-td"></td>
      <td class="num monto"></td>
      <td class="num usd"></td>
      <td class="num bs"></td>
      <td class="fila-acciones">
        <button class="icono editar" title="Editar">✎</button>
        <button class="icono borrar" title="Borrar">✕</button>
      </td>`;
    tr.children[0].textContent = g.fecha;
    tr.querySelector('.desc').textContent = g.descripcion;
    tr.querySelector('.sub').textContent = g.metodo_pago;
    tr.querySelector('.cat-td').textContent = g.categoria;
    tr.querySelector('.monto').textContent = `${g.moneda === 'VES' ? 'Bs. ' : '$'}${fmt(g.monto)}`;
    tr.querySelector('.usd').textContent = `$${fmt(g.monto_usd)}`;
    tr.querySelector('.bs').textContent = fmt(g.monto_bs);
    tr.querySelector('.editar').addEventListener('click', () => editar(g));
    tr.querySelector('.borrar').addEventListener('click', () => borrar(g));
    tbody.append(tr);
  }
}

function pintar() {
  pintarResumen();
  pintarMeses();
  pintarCategorias();
  pintarLista();
}

// ---------- Formulario ----------
const form = $('#form-gasto');

function pintarEquivalente() {
  const monto = Number(form.monto.value);
  const el = $('#equivalente');
  if (!monto || !estado.tasa) { el.textContent = ''; return; }
  el.textContent = form.moneda.value === 'USD' ? `≈ Bs. ${fmt(monto * estado.tasa)}` : `≈ $${fmt(monto / estado.tasa)}`;
}
form.monto.addEventListener('input', pintarEquivalente);
form.moneda.addEventListener('change', pintarEquivalente);

function limpiarForm() {
  estado.editando = null;
  form.descripcion.value = '';
  form.monto.value = '';
  form.fecha.value = estado.hoy;
  $('#form-titulo').textContent = 'Registrar gasto';
  $('#btn-guardar').textContent = 'Guardar gasto';
  $('#cancelar-edicion').hidden = true;
  pintarEquivalente();
}

function editar(g) {
  estado.editando = g.id;
  form.descripcion.value = g.descripcion;
  form.monto.value = g.monto;
  form.moneda.value = g.moneda;
  form.categoria.value = g.categoria;
  form.metodo_pago.value = g.metodo_pago;
  form.fecha.value = g.fecha;
  $('#form-titulo').textContent = 'Editar gasto';
  $('#btn-guardar').textContent = 'Guardar cambios';
  $('#cancelar-edicion').hidden = false;
  pintarEquivalente();
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('#cancelar-edicion').addEventListener('click', limpiarForm);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-guardar');
  btn.disabled = true;
  aviso('');
  const datos = Object.fromEntries(new FormData(form));
  try {
    if (estado.editando) {
      await api(`/api/gastos/${estado.editando}`, { method: 'PUT', body: JSON.stringify(datos) });
    } else {
      await api('/api/gastos', { method: 'POST', body: JSON.stringify(datos) });
    }
    estado.mes = datos.fecha.slice(0, 7);
    limpiarForm();
    await cargarGastos();
  } catch (ex) {
    aviso(`No se pudo guardar: ${ex.message}`);
  } finally {
    btn.disabled = false;
  }
});

async function borrar(g) {
  if (!confirm(`¿Borrar "${g.descripcion}"?`)) return;
  try {
    await api(`/api/gastos/${g.id}`, { method: 'DELETE' });
    if (estado.editando === g.id) limpiarForm();
    await cargarGastos();
  } catch (ex) {
    aviso(`No se pudo borrar: ${ex.message}`);
  }
}

$('#sel-mes').addEventListener('change', (e) => {
  estado.mes = e.target.value;
  pintar();
});

// ---------- Inicio ----------
async function iniciar() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  const cfg = await api('/api/config');
  estado.hoy = cfg.hoy;
  estado.mes = estado.mes || cfg.hoy.slice(0, 7);
  const selCat = $('#sel-categoria');
  const selMet = $('#sel-metodo');
  if (!selCat.options.length) {
    cfg.categorias.forEach((c) => selCat.add(new Option(c, c)));
    cfg.metodos.forEach((m) => selMet.add(new Option(m, m)));
  }
  form.fecha.max = cfg.hoy;
  limpiarForm();
  await Promise.all([cargarTasa(), cargarGastos()]);
}

(async () => {
  try {
    const s = await api('/api/sesion');
    $('#btn-logout').hidden = !s.requiereLogin;
    if (s.requiereLogin && !s.autenticado) mostrarLogin();
    else await iniciar();
  } catch (e) {
    aviso('No se pudo conectar con el servidor.');
    $('#app').hidden = false;
  }
})();
