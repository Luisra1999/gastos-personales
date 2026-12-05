// Prueba el Worker de Cloudflare con un D1 simulado sobre node:sqlite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
import { hoyEn } from '../src/logic.js';

function d1Falso() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare: (sql) => stmt(sql), batch: async (lista) => Promise.all(lista.map((s) => s.run())) };
}

const TASA = 400;
let llamadas = 0;
const fetchFalso = async (url) => {
  if (String(url).includes('euros')) return new Response(JSON.stringify({ promedio: 450, fechaActualizacion: hoyEn() + 'T00:00:00-04:00' }));
  llamadas++;
  return new Response(JSON.stringify({ promedio: TASA, fechaActualizacion: hoyEn() + 'T00:00:00-04:00' }));
};

const env = { DB: d1Falso(), ASSETS: { fetch: async () => new Response('<h1>Mis Gastos</h1>') } };
const llamar = (ruta, opciones = {}, e = env) =>
  worker.fetch(new Request('https://app.test' + ruta, { ...opciones, headers: { 'content-type': 'application/json', ...(opciones.headers || {}) } }), e, {}, fetchFalso);

test('sirve archivos estáticos', async () => {
  assert.match(await (await llamar('/')).text(), /Mis Gastos/);
});

test('tasa BCV con caché', async () => {
  const t = await (await llamar('/api/tasa')).json();
  assert.equal(t.tasa, TASA);
  assert.equal(t.euro.tasa, 450);
  await llamar('/api/tasa');
  assert.equal(llamadas, 1, 'la segunda consulta debe salir de la caché');
});

test('crear, listar, editar y borrar', async () => {
  const res = await llamar('/api/gastos', { method: 'POST', body: JSON.stringify({ descripcion: 'Pan', monto: '800', moneda: 'VES', categoria: 'Comida' }) });
  assert.equal(res.status, 201);
  const g = await res.json();
  assert.equal(g.monto_usd, 2);
  assert.ok(g.id);

  const lista = await (await llamar('/api/gastos?mes=' + hoyEn().slice(0, 7))).json();
  assert.equal(lista.length, 1);

  const ed = await (await llamar(`/api/gastos/${g.id}`, { method: 'PUT', body: JSON.stringify({ ...g, monto: 10, moneda: 'USD' }) })).json();
  assert.equal(ed.monto_bs, 10 * TASA);

  assert.match(await (await llamar('/api/gastos.csv')).text(), /Pan/);
  assert.equal((await llamar(`/api/gastos/${g.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await llamar(`/api/gastos/${g.id}`)).status, 404);
});

test('valida datos', async () => {
  const res = await llamar('/api/gastos', { method: 'POST', body: JSON.stringify({ monto: 0 }) });
  assert.equal(res.status, 400);
});

test('login con contraseña', async () => {
  const e = { ...env, APP_PASSWORD: 'clave', SESSION_SECRET: 's' };
  assert.equal((await llamar('/api/gastos', {}, e)).status, 401);
  assert.equal((await llamar('/api/login', { method: 'POST', body: JSON.stringify({ password: 'no' }) }, e)).status, 401);
  const ok = await llamar('/api/login', { method: 'POST', body: JSON.stringify({ password: 'clave' }) }, e);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await llamar('/api/gastos', { headers: { cookie } }, e)).status, 200);
  assert.equal((await llamar('/api/gastos', { headers: { cookie: cookie + 'x' } }, e)).status, 401);
});

test('ingresos y fotos en el Worker', async () => {
  const g = await (await llamar('/api/gastos', { method: 'POST', body: JSON.stringify({ tipo: 'ingreso', descripcion: 'Venta', monto: 20, moneda: 'USD', categoria: 'Ventas' }) })).json();
  assert.equal(g.tipo, 'ingreso');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const sub = await llamar(`/api/gastos/${g.id}/facturas`, { method: 'POST', body: JSON.stringify({ mime: 'image/png', datos: png }) });
  assert.equal(sub.status, 201);
  const { id } = await sub.json();
  const img = await llamar(`/api/facturas/${id}`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(new Uint8Array(await img.arrayBuffer()).length, 70);
  const lista = await (await llamar('/api/gastos')).json();
  assert.deepEqual(lista.find((x) => x.id === g.id).facturas, [id]);
  await llamar(`/api/gastos/${g.id}`, { method: 'DELETE' });
  assert.equal((await llamar(`/api/facturas/${id}`)).status, 404);
});

test('ahorros en el Worker', async () => {
  const m = await (await llamar('/api/metas', { method: 'POST', body: JSON.stringify({ nombre: 'Diciembre', objetivo_usd: 300 }) })).json();
  assert.equal(m.emoji, '🎯');
  await llamar(`/api/metas/${m.id}/aportes`, { method: 'POST', body: JSON.stringify({ monto: '800', moneda: 'VES' }) });
  const bad = await llamar(`/api/metas/${m.id}/aportes`, { method: 'POST', body: JSON.stringify({ tipo: 'retiro', monto: 5, moneda: 'USD' }) });
  assert.equal(bad.status, 400);
  const { metas } = await (await llamar('/api/ahorros')).json();
  assert.equal(metas[0].ahorrado, 2);
  const ed = await (await llamar(`/api/metas/${m.id}`, { method: 'PUT', body: JSON.stringify({ nombre: 'Navidad', emoji: '🎄', objetivo_usd: 400 }) })).json();
  assert.equal(ed.nombre, 'Navidad');
  assert.equal(ed.ahorrado, 2);
});

test('trading en el Worker', async () => {
  const dep = await (await llamar('/api/trading', { method: 'POST', body: JSON.stringify({ tipo: 'deposito', monto: '40.000', moneda: 'VES' }) })).json();
  assert.equal(dep.monto_usd, 100);
  const g = await (await llamar(`/api/gastos/${dep.gasto_id}`)).json();
  assert.equal(g.tipo, 'egreso');
  assert.equal(g.monto_usd, 100);
  const bad = await llamar('/api/trading', { method: 'POST', body: JSON.stringify({ tipo: 'perdida', monto: 150, moneda: 'USD' }) });
  assert.equal(bad.status, 400);
  await llamar('/api/trading', { method: 'POST', body: JSON.stringify({ tipo: 'ganancia', monto: 25, moneda: 'USD' }) });
  const { movs } = await (await llamar('/api/trading')).json();
  assert.equal(movs.reduce((s, m) => s + m.monto_usd, 0), 125);
  await llamar(`/api/trading/${dep.id}`, { method: 'DELETE' });
  assert.equal((await llamar(`/api/gastos/${dep.gasto_id}`)).status, 404);
});

test('trading en el Worker: convertir depósito en saldo inicial', async () => {
  const dep = await (await llamar('/api/trading', { method: 'POST', body: JSON.stringify({ tipo: 'deposito', monto: 120, moneda: 'USD' }) })).json();
  const r = await (await llamar(`/api/trading/${dep.id}`, { method: 'PUT', body: JSON.stringify({ sin_egreso: true }) })).json();
  assert.equal(r.gasto_id, null);
  assert.equal((await llamar(`/api/gastos/${dep.gasto_id}`)).status, 404);
  const ini = await (await llamar('/api/trading', { method: 'POST', body: JSON.stringify({ tipo: 'deposito', monto: 50, moneda: 'USD', sin_egreso: true }) })).json();
  assert.equal(ini.gasto_id, null);
});

test('worker: presupuestos', async () => {
  const put = (cuerpo) => llamar('/api/presupuestos', { method: 'PUT', body: JSON.stringify(cuerpo) });
  assert.equal((await put({ categoria: 'Diezmos y ofrendas', limite_usd: 40 })).status, 200);
  assert.equal((await put({ categoria: 'Diezmos y ofrendas', limite_usd: 45 })).status, 200);
  assert.equal((await put({ categoria: 'Nada', limite_usd: 45 })).status, 400);
  assert.deepEqual(await (await llamar('/api/presupuestos')).json(), [{ categoria: 'Diezmos y ofrendas', limite_usd: 45 }]);
  assert.equal((await llamar('/api/presupuestos/' + encodeURIComponent('Diezmos y ofrendas'), { method: 'DELETE' })).status, 200);
  assert.equal((await llamar('/api/presupuestos/Comida', { method: 'DELETE' })).status, 404);
});

test('worker: ajustes de meta mensual', async () => {
  const put = (cuerpo) => llamar('/api/ajustes', { method: 'PUT', body: JSON.stringify(cuerpo) });
  const r = await (await put({ ahorro_mensual_usd: '150', ahorro_desde: '2026-10' })).json();
  assert.deepEqual(r, { ahorro_mensual_usd: 150, ahorro_desde: '2026-10' });
  assert.deepEqual(await (await llamar('/api/ajustes')).json(), r);
  assert.deepEqual(await (await put({ ahorro_mensual_usd: '' })).json(), { ahorro_mensual_usd: null, ahorro_desde: null });
});
