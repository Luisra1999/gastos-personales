// Versión para Cloudflare Workers + D1 (hosting gratis).
// Los archivos de /public los sirve Cloudflare directamente; este Worker solo atiende /api/*.

import { CATEGORIAS, METODOS, SCHEMA, URL_TASA, hoyEn, validarGasto, convertir, aCsv, parsearTasa } from './logic.js';

const COOKIE = 'gastos_sesion';
const DURACION_S = 60 * 60 * 24 * 30;
const CACHE_TASA_MIN = 30;

let schemaListo = false;

async function asegurarSchema(db) {
  if (schemaListo) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  schemaListo = true;
}

const json = (status, cuerpo, headers = {}) =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

async function leerJson(request) {
  const texto = await request.text();
  if (texto.length > 100_000) throw Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 });
  if (!texto) return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw Object.assign(new Error('JSON inválido'), { status: 400 });
  }
}

// ---------- Sesión (cookie firmada con HMAC) ----------
const enc = new TextEncoder();

async function hmac(secreto, valor) {
  const clave = await crypto.subtle.importKey('raw', enc.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const firma = new Uint8Array(await crypto.subtle.sign('HMAC', clave, enc.encode(valor)));
  return btoa(String.fromCharCode(...firma)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function iguales(a, b) {
  a = String(a);
  b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function crearAuth(env) {
  const password = env.APP_PASSWORD || '';
  const activa = Boolean(password);
  const secreto = env.SESSION_SECRET || `gastos-bcv:${password}`;

  return {
    activa,
    async autenticado(request) {
      if (!activa) return true;
      const cookies = Object.fromEntries((request.headers.get('cookie') || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
      const [exp, firma] = (cookies[COOKIE] || '').split('.');
      if (!exp || !firma) return false;
      return iguales(firma, await hmac(secreto, exp)) && Number(exp) > Date.now() / 1000;
    },
    passwordCorrecta: (intento) => activa && iguales(intento || '', password),
    async cookieLogin() {
      const exp = String(Math.floor(Date.now() / 1000) + DURACION_S);
      return `${COOKIE}=${exp}.${await hmac(secreto, exp)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${DURACION_S}`;
    },
    cookieLogout: () => `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
  };
}

// ---------- Tasa BCV ----------
async function tasaActual(env, fetchFn = fetch) {
  const db = env.DB;
  const ultima = await db.prepare('SELECT fecha, valor, obtenida_en FROM tasas ORDER BY fecha DESC LIMIT 1').first();
  const fresca = ultima && Date.now() - Date.parse(ultima.obtenida_en.replace(' ', 'T') + 'Z') < CACHE_TASA_MIN * 60_000;
  if (fresca) return { tasa: ultima.valor, fecha: ultima.fecha, fuente: 'BCV (vía DolarApi)', respaldo: false };

  try {
    const res = await fetchFn(env.BCV_API_URL || URL_TASA, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { valor, fecha } = parsearTasa(await res.json());
    await db
      .prepare(`INSERT INTO tasas (fecha, valor) VALUES (?, ?) ON CONFLICT(fecha) DO UPDATE SET valor = excluded.valor, obtenida_en = datetime('now')`)
      .bind(fecha, valor)
      .run();
    return { tasa: valor, fecha, fuente: 'BCV (vía DolarApi)', respaldo: false };
  } catch (err) {
    if (ultima) return { tasa: ultima.valor, fecha: ultima.fecha, fuente: 'Última tasa guardada', respaldo: true, error: err.message };
    return { tasa: null, fecha: null, fuente: null, respaldo: true, error: err.message };
  }
}

async function tasaParaFecha(env, fecha, hoy, fetchFn) {
  if (fecha < hoy) {
    const g = await env.DB.prepare('SELECT valor FROM tasas WHERE fecha <= ? ORDER BY fecha DESC LIMIT 1').bind(fecha).first();
    if (g) return g.valor;
  }
  return (await tasaActual(env, fetchFn)).tasa;
}

// ---------- Gastos ----------
const COLS = 'fecha, descripcion, categoria, metodo_pago, moneda, monto, tasa_bcv, monto_usd, monto_bs';
const valores = (g) => [g.fecha, g.descripcion, g.categoria, g.metodo_pago, g.moneda, g.monto, g.tasa_bcv, g.monto_usd, g.monto_bs];

async function listar(db, mes) {
  const q = mes
    ? db.prepare('SELECT * FROM gastos WHERE substr(fecha, 1, 7) = ? ORDER BY fecha DESC, id DESC').bind(mes)
    : db.prepare('SELECT * FROM gastos ORDER BY fecha DESC, id DESC');
  return (await q.all()).results;
}

async function manejarApi(request, env, fetchFn) {
  const url = new URL(request.url);
  const ruta = url.pathname;
  const metodo = request.method;
  const zona = env.TZ_APP || 'America/Caracas';
  const auth = crearAuth(env);
  const db = env.DB;

  if (ruta === '/api/salud') return json(200, { ok: true });
  if (ruta === '/api/sesion' && metodo === 'GET') {
    return json(200, { requiereLogin: auth.activa, autenticado: await auth.autenticado(request) });
  }
  if (ruta === '/api/login' && metodo === 'POST') {
    const { password } = await leerJson(request);
    if (!auth.activa) return json(200, { ok: true });
    if (!auth.passwordCorrecta(password)) return json(401, { error: 'Contraseña incorrecta' });
    return json(200, { ok: true }, { 'set-cookie': await auth.cookieLogin() });
  }
  if (ruta === '/api/logout' && metodo === 'POST') return json(200, { ok: true }, { 'set-cookie': auth.cookieLogout() });

  if (!(await auth.autenticado(request))) return json(401, { error: 'Inicia sesión' });
  await asegurarSchema(db);

  if (ruta === '/api/config' && metodo === 'GET') return json(200, { categorias: CATEGORIAS, metodos: METODOS, hoy: hoyEn(zona) });
  if (ruta === '/api/tasa' && metodo === 'GET') return json(200, await tasaActual(env, fetchFn));

  if (ruta === '/api/gastos' && metodo === 'GET') {
    const mes = url.searchParams.get('mes');
    if (mes && !/^\d{4}-\d{2}$/.test(mes)) return json(400, { error: 'Mes inválido, usa AAAA-MM' });
    return json(200, await listar(db, mes));
  }

  if (ruta === '/api/gastos.csv' && metodo === 'GET') {
    const mes = url.searchParams.get('mes');
    const valido = mes && /^\d{4}-\d{2}$/.test(mes) ? mes : null;
    return new Response(aCsv(await listar(db, valido)), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="gastos${valido ? '-' + valido : ''}.csv"`,
      },
    });
  }

  if (ruta === '/api/gastos' && metodo === 'POST') {
    const hoy = hoyEn(zona);
    const { errores, gasto } = validarGasto(await leerJson(request), hoy);
    if (errores.length) return json(400, { error: errores.join('. ') });
    const g = convertir(gasto, await tasaParaFecha(env, gasto.fecha, hoy, fetchFn));
    const creado = await db.prepare(`INSERT INTO gastos (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).bind(...valores(g)).first();
    return json(201, creado);
  }

  const m = ruta.match(/^\/api\/gastos\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const existente = await db.prepare('SELECT * FROM gastos WHERE id = ?').bind(id).first();
    if (!existente) return json(404, { error: 'Gasto no encontrado' });

    if (metodo === 'GET') return json(200, existente);
    if (metodo === 'DELETE') {
      await db.prepare('DELETE FROM gastos WHERE id = ?').bind(id).run();
      return json(200, { ok: true });
    }
    if (metodo === 'PUT') {
      const hoy = hoyEn(zona);
      const { errores, gasto } = validarGasto(await leerJson(request), hoy);
      if (errores.length) return json(400, { error: errores.join('. ') });
      const tasa = gasto.fecha === existente.fecha && existente.tasa_bcv ? existente.tasa_bcv : await tasaParaFecha(env, gasto.fecha, hoy, fetchFn);
      const g = convertir(gasto, tasa);
      const act = await db
        .prepare(`UPDATE gastos SET fecha = ?, descripcion = ?, categoria = ?, metodo_pago = ?, moneda = ?, monto = ?, tasa_bcv = ?, monto_usd = ?, monto_bs = ? WHERE id = ? RETURNING *`)
        .bind(...valores(g), id)
        .first();
      return json(200, act);
    }
  }

  return json(404, { error: 'Ruta no encontrada' });
}

export default {
  async fetch(request, env, ctx, fetchFn = fetch) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      // Archivos estáticos (index.html, app.js, etc.)
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('No encontrado', { status: 404 });
    }
    try {
      return await manejarApi(request, env, fetchFn);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      return json(status, { error: status === 500 ? 'Error interno' : err.message });
    }
  },
};
