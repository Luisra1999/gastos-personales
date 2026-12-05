import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { abrirDb } from '../src/db.js';
import { crearServicioTasa } from '../src/tasa.js';
import { crearAuth } from '../src/auth.js';
import { crearApp, hoyEn, validarGasto, convertir } from '../src/app.js';
import { parsearMonto } from '../src/logic.js';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TASA = 500;
const fetchFalso = async () => ({ ok: true, json: async () => ({ promedio: TASA, fechaActualizacion: hoyEn() + 'T00:00:00-04:00' }) });

function levantar({ password, fetchFn = fetchFalso } = {}) {
  const store = abrirDb(':memory:');
  const tasas = crearServicioTasa(store, { url: 'http://falso', fetchFn });
  const auth = crearAuth({ password, secret: 'test' });
  const server = crearApp({ store, tasas, auth, publicDir });
  return new Promise((ok) => server.listen(0, () => ok({ server, store, base: `http://127.0.0.1:${server.address().port}` })));
}

let ctx;
before(async () => { ctx = await levantar(); });
after(() => { ctx.server.close(); ctx.store.cerrar(); });

const post = (ruta, cuerpo, base = ctx.base, headers = {}) =>
  fetch(base + ruta, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(cuerpo) });

test('sirve la página principal', async () => {
  const res = await fetch(ctx.base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Mis Finanzas/);
});

test('no permite salir de la carpeta public', async () => {
  const res = await fetch(ctx.base + '/..%2F..%2Fserver.js');
  assert.equal(res.status, 404);
});

test('devuelve la tasa BCV', async () => {
  const t = await (await fetch(ctx.base + '/api/tasa')).json();
  assert.equal(t.tasa, TASA);
  assert.equal(t.respaldo, false);
});

test('crea un gasto en bolívares y lo convierte a USD', async () => {
  const res = await post('/api/gastos', { descripcion: 'Almuerzo', monto: '2500', moneda: 'VES', categoria: 'Comida', metodo_pago: 'Pago móvil' });
  assert.equal(res.status, 201);
  const g = await res.json();
  assert.equal(g.monto_usd, 5);
  assert.equal(g.monto_bs, 2500);
  assert.equal(g.tasa_bcv, TASA);
  assert.equal(g.fecha, hoyEn());
});

test('crea un gasto en USD y lo convierte a Bs', async () => {
  const g = await (await post('/api/gastos', { descripcion: 'Gasolina', monto: '10,5', moneda: 'USD', categoria: 'Transporte' })).json();
  assert.equal(g.monto, 10.5);
  assert.equal(g.monto_bs, 5250);
});

test('rechaza datos inválidos', async () => {
  const res = await post('/api/gastos', { descripcion: '', monto: '-3', moneda: 'EUR' });
  assert.equal(res.status, 400);
  const { error } = await res.json();
  assert.match(error, /descripción/);
  assert.match(error, /monto/);
  assert.match(error, /moneda/);
});

test('lista, edita y borra gastos', async () => {
  const lista = await (await fetch(ctx.base + '/api/gastos?mes=' + hoyEn().slice(0, 7))).json();
  assert.ok(lista.length >= 2);
  const id = lista[0].id;

  const editado = await (await fetch(`${ctx.base}/api/gastos/${id}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ descripcion: 'Editado', monto: 20, moneda: 'USD', categoria: 'Ocio', metodo_pago: 'Zelle', fecha: lista[0].fecha }),
  })).json();
  assert.equal(editado.descripcion, 'Editado');
  assert.equal(editado.monto_bs, 20 * TASA);

  assert.equal((await fetch(`${ctx.base}/api/gastos/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`${ctx.base}/api/gastos/${id}`)).status, 404);
});

test('exporta CSV', async () => {
  const res = await fetch(ctx.base + '/api/gastos.csv');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /^﻿?id,tipo,fecha,descripcion/);
});

test('usa la última tasa guardada si la API falla', async () => {
  let falla = false;
  const fetchFn = async (...a) => { if (falla) throw new Error('sin red'); return fetchFalso(...a); };
  const c = await levantar({ fetchFn });
  const tasas = crearServicioTasa(c.store, { url: 'x', fetchFn, ahora: () => Date.now() + 3_600_000 });
  await (await fetch(c.base + '/api/tasa')).json(); // guarda la tasa
  falla = true;
  const t = await tasas.actual();
  assert.equal(t.tasa, TASA);
  assert.equal(t.respaldo, true);
  c.server.close(); c.store.cerrar();
});

test('protege la API con contraseña', async () => {
  const c = await levantar({ password: 'secreta' });
  assert.equal((await fetch(c.base + '/api/gastos')).status, 401);
  assert.equal((await post('/api/login', { password: 'mala' }, c.base)).status, 401);
  const login = await post('/api/login', { password: 'secreta' }, c.base);
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(c.base + '/api/gastos', { headers: { cookie } })).status, 200);
  c.server.close(); c.store.cerrar();
});

test('validarGasto y convertir', () => {
  const { errores, gasto } = validarGasto({ descripcion: ' x ', monto: '1.005', moneda: 'USD', fecha: '2099-01-01' }, '2026-01-01');
  assert.deepEqual(errores, ['La fecha no puede ser futura']);
  assert.equal(gasto.categoria, 'Otros');
  assert.equal(convertir({ moneda: 'VES', monto: 100 }, 0).monto_usd, 0);
});

test('ingresos: tipo y categorías propias', async () => {
  const g = await (await post('/api/gastos', { tipo: 'ingreso', descripcion: 'Sueldo', monto: 300, moneda: 'USD', categoria: 'Sueldo' })).json();
  assert.equal(g.tipo, 'ingreso');
  assert.equal(g.categoria, 'Sueldo');
  const e = await (await post('/api/gastos', { tipo: 'egreso', descripcion: 'x', monto: 1, moneda: 'USD', categoria: 'Sueldo' })).json();
  assert.equal(e.categoria, 'Otros', 'una categoría de ingreso no vale para un egreso');
});

test('fotos de facturas: subir, ver y borrar', async () => {
  const g = await (await post('/api/gastos', { descripcion: 'Con factura', monto: 5, moneda: 'USD' })).json();
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const sub = await post(`/api/gastos/${g.id}/facturas`, { mime: 'image/png', datos: png });
  assert.equal(sub.status, 201);
  const { id } = await sub.json();
  const img = await fetch(`${ctx.base}/api/facturas/${id}`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await img.arrayBuffer()).toString('base64'), png);
  const lista = await (await fetch(ctx.base + '/api/gastos')).json();
  assert.deepEqual(lista.find((x) => x.id === g.id).facturas, [id]);
  assert.equal((await post(`/api/gastos/${g.id}/facturas`, { mime: 'text/html', datos: png })).status, 400);
  // Al borrar el movimiento se borran sus fotos
  await fetch(`${ctx.base}/api/gastos/${g.id}`, { method: 'DELETE' });
  assert.equal((await fetch(`${ctx.base}/api/facturas/${id}`)).status, 404);
});

test('migra bases de datos antiguas sin columna tipo', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const ruta = join(mkdtempSync(join(tmpdir(), 'g-')), 'vieja.db');
  const vieja = new DatabaseSync(ruta);
  vieja.exec(`CREATE TABLE gastos (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT NOT NULL, descripcion TEXT NOT NULL, categoria TEXT NOT NULL,
    metodo_pago TEXT NOT NULL, moneda TEXT NOT NULL, monto REAL NOT NULL, tasa_bcv REAL NOT NULL DEFAULT 0, monto_usd REAL NOT NULL DEFAULT 0,
    monto_bs REAL NOT NULL DEFAULT 0, creado_en TEXT NOT NULL DEFAULT (datetime('now')))`);
  vieja.exec("INSERT INTO gastos (fecha, descripcion, categoria, metodo_pago, moneda, monto) VALUES ('2026-11-01', 'Viejo', 'Comida', 'Efectivo', 'USD', 3)");
  vieja.close();
  const s = abrirDb(ruta);
  assert.equal(s.listar()[0].tipo, 'egreso');
  s.cerrar();
});

test('entiende montos en formato venezolano', () => {
  const casos = { '85.432': 85432, '85.432,50': 85432.5, '1.250.000': 1250000, '12,5': 12.5, '12,50': 12.5, '10.5': 10.5,
    '1,250.75': 1250.75, '0.125': 0.125, '3': 3, 'Bs. 2.500': 2500, '$ 40': 40, '85,432': 85432, abc: NaN, '': NaN };
  for (const [entrada, esperado] of Object.entries(casos)) {
    const r = parsearMonto(entrada);
    if (Number.isNaN(esperado)) assert.ok(Number.isNaN(r), entrada);
    else assert.equal(r, esperado, entrada);
  }
});

test('guarda 85.432 bolívares como 85 mil', async () => {
  const g = await (await post('/api/gastos', { tipo: 'ingreso', descripcion: 'Quincena', monto: '85.432', moneda: 'VES', categoria: 'Sueldo' })).json();
  assert.equal(g.monto, 85432);
  assert.equal(g.monto_usd, Math.round((85432 / TASA) * 100) / 100);
});

test('ahorros: metas, aportes, retiros y límites', async () => {
  const meta = await (await post('/api/metas', { nombre: 'Fondo de emergencia', emoji: '🛟', objetivo_usd: '500', fecha_limite: '2027-06-30' })).json();
  assert.equal(meta.objetivo_usd, 500);
  assert.equal(meta.ahorrado, 0);
  assert.equal((await post(`/api/metas/${meta.id}/aportes`, { monto: '50', moneda: 'USD' })).status, 201);
  const enBs = await (await post(`/api/metas/${meta.id}/aportes`, { monto: '5.000', moneda: 'VES' })).json();
  assert.equal(enBs.monto_usd, 10);
  const r = await post(`/api/metas/${meta.id}/aportes`, { tipo: 'retiro', monto: '100', moneda: 'USD' });
  assert.equal(r.status, 400, 'no se puede retirar más de lo ahorrado');
  const ret = await (await post(`/api/metas/${meta.id}/aportes`, { tipo: 'retiro', monto: '20', moneda: 'USD' })).json();
  assert.equal(ret.monto_usd, -20);
  let { metas, aportes } = await (await fetch(ctx.base + '/api/ahorros')).json();
  assert.equal(metas.find((m) => m.id === meta.id).ahorrado, 40);
  assert.equal(aportes.length, 3);
  assert.equal((await fetch(`${ctx.base}/api/aportes/${ret.id}`, { method: 'DELETE' })).status, 200);
  ({ metas } = await (await fetch(ctx.base + '/api/ahorros')).json());
  assert.equal(metas.find((m) => m.id === meta.id).ahorrado, 60);
  assert.equal((await post('/api/metas', { nombre: '', objetivo_usd: 0 })).status, 400);
  await fetch(`${ctx.base}/api/metas/${meta.id}`, { method: 'DELETE' });
  ({ metas, aportes } = await (await fetch(ctx.base + '/api/ahorros')).json());
  assert.equal(metas.length, 0);
  assert.equal(aportes.length, 0, 'al borrar la meta se borran sus aportes');
});

test('cuenta de trading: depósito = egreso, retiro = ingreso, resultados solo en la cuenta', async () => {
  const antes = (await (await fetch(ctx.base + '/api/gastos')).json()).length;
  const dep = await (await post('/api/trading', { tipo: 'deposito', monto: '200', moneda: 'USD', nota: 'Exness' })).json();
  assert.ok(dep.gasto_id, 'el depósito crea un egreso');
  await post('/api/trading', { tipo: 'ganancia', monto: '50', moneda: 'USD' });
  await post('/api/trading', { tipo: 'perdida', monto: '20', moneda: 'USD' });
  const malo = await post('/api/trading', { tipo: 'retiro', monto: '500', moneda: 'USD' });
  assert.equal(malo.status, 400, 'no se puede retirar más que el saldo');
  const ret = await (await post('/api/trading', { tipo: 'retiro', monto: '100', moneda: 'USD' })).json();
  const gastos = await (await fetch(ctx.base + '/api/gastos')).json();
  assert.equal(gastos.length, antes + 2, 'solo depósito y retiro llegan a tus movimientos');
  const eg = gastos.find((g) => g.id === dep.gasto_id);
  assert.equal(eg.tipo, 'egreso');
  assert.equal(eg.categoria, 'Trading');
  assert.equal(eg.trading, true);
  assert.equal(gastos.find((g) => g.id === ret.gasto_id).tipo, 'ingreso');
  const { movs } = await (await fetch(ctx.base + '/api/trading')).json();
  assert.equal(movs.reduce((s, m) => s + m.monto_usd, 0), 130);
  // Borrar el movimiento de trading borra su egreso
  await fetch(`${ctx.base}/api/trading/${dep.id}`, { method: 'DELETE' });
  assert.equal((await fetch(`${ctx.base}/api/gastos/${dep.gasto_id}`)).status, 404);
  // Borrar el ingreso desde la lista borra el retiro de la cuenta
  await fetch(`${ctx.base}/api/gastos/${ret.gasto_id}`, { method: 'DELETE' });
  const quedan = (await (await fetch(ctx.base + '/api/trading')).json()).movs;
  assert.equal(quedan.length, 2);
});

test('trading: saldo inicial no se descuenta y un depósito se puede convertir', async () => {
  const antes = (await (await fetch(ctx.base + '/api/gastos')).json()).length;
  const ini = await (await post('/api/trading', { tipo: 'deposito', monto: '500', moneda: 'USD', sin_egreso: true })).json();
  assert.equal(ini.gasto_id, null, 'el saldo inicial no crea egreso');
  const dep = await (await post('/api/trading', { tipo: 'deposito', monto: '120', moneda: 'USD' })).json();
  assert.ok(dep.gasto_id);
  assert.equal((await (await fetch(ctx.base + '/api/gastos')).json()).length, antes + 1);
  const conv = await (await fetch(`${ctx.base}/api/trading/${dep.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sin_egreso: true }) })).json();
  assert.equal(conv.gasto_id, null);
  assert.equal((await fetch(`${ctx.base}/api/gastos/${dep.gasto_id}`)).status, 404, 'se quitó el egreso');
  assert.equal((await (await fetch(ctx.base + '/api/gastos')).json()).length, antes);
  await fetch(`${ctx.base}/api/trading/${ini.id}`, { method: 'DELETE' });
  await fetch(`${ctx.base}/api/trading/${dep.id}`, { method: 'DELETE' });
});

test('presupuestos: crear, actualizar, listar y borrar', async () => {
  const put = (cuerpo) => fetch(ctx.base + '/api/presupuestos', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
  assert.equal((await put({ categoria: 'Comida', limite_usd: '120' })).status, 200);
  assert.equal((await put({ categoria: 'Total', limite_usd: '1.250,50' })).status, 200);
  assert.equal((await put({ categoria: 'Comida', limite_usd: '150' })).status, 200);
  assert.equal((await put({ categoria: 'Sueldo', limite_usd: '10' })).status, 400, 'solo categorías de gasto');
  assert.equal((await put({ categoria: 'Comida', limite_usd: '0' })).status, 400);
  const lista = await (await fetch(ctx.base + '/api/presupuestos')).json();
  assert.deepEqual(lista, [{ categoria: 'Comida', limite_usd: 150 }, { categoria: 'Total', limite_usd: 1250.5 }]);
  assert.equal((await fetch(ctx.base + '/api/presupuestos/Comida', { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(ctx.base + '/api/presupuestos/Comida', { method: 'DELETE' })).status, 404);
});

test('ajustes: meta mensual de ahorro', async () => {
  const put = (cuerpo) => fetch(ctx.base + '/api/ajustes', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
  assert.deepEqual(await (await fetch(ctx.base + '/api/ajustes')).json(), { ahorro_mensual_usd: null, ahorro_desde: null });
  const r = await (await put({ ahorro_mensual_usd: '150' })).json();
  assert.equal(r.ahorro_mensual_usd, 150);
  assert.match(r.ahorro_desde, /^\d{4}-\d{2}$/);
  const r2 = await (await put({ ahorro_mensual_usd: '200,50' })).json();
  assert.equal(r2.ahorro_mensual_usd, 200.5);
  assert.equal(r2.ahorro_desde, r.ahorro_desde, 'el mes de inicio no cambia al editar el monto');
  assert.equal((await put({ ahorro_mensual_usd: 100, ahorro_desde: '2999-01' })).status, 400);
  assert.deepEqual(await (await put({ ahorro_mensual_usd: 0 })).json(), { ahorro_mensual_usd: null, ahorro_desde: null });
});
