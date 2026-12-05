// Versión para Cloudflare Workers + D1 (hosting gratis).
// Los archivos de /public los sirve Cloudflare directamente; este Worker solo atiende /api/*.

import { CATEGORIAS_POR_TIPO, METODOS, SCHEMA, MIGRACIONES, esErrorColumnaDuplicada, URL_TASA, URL_TASA_EUR, hoyEn, validarGasto, convertir, aCsv, parsearTasa,
  validarFactura, adjuntarFacturas, base64ABytes, FACTURAS_POR_MOVIMIENTO,
  validarMeta, validarAporte, convertirAporte, SQL_METAS, SQL_APORTES,
  validarTrading, convertirTrading, gastoDeTrading, saldoTrading, SQL_TRADING, marcarTrading,
  validarPresupuesto, SQL_PRESUPUESTOS, validarAjustes, leerAjustes, SQL_AJUSTES } from './logic.js';

const COOKIE = 'gastos_sesion';
const DURACION_S = 60 * 60 * 24 * 30;
const CACHE_TASA_MIN = 30;

let schemaListo = false;

async function asegurarSchema(db) {
  if (schemaListo) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  for (const sql of MIGRACIONES) {
    try {
      await db.prepare(sql).run();
    } catch (err) {
      if (!esErrorColumnaDuplicada(err)) throw err;
    }
  }
  schemaListo = true;
}

const json = (status, cuerpo, headers = {}) =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

async function leerJson(request, limite = 100_000) {
  const texto = await request.text();
  if (texto.length > limite) throw Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 });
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
async function tasaActual(env, fetchFn = fetch, { tabla = 'tasas', url = env.BCV_API_URL || URL_TASA } = {}) {
  const db = env.DB;
  const ultima = await db.prepare(`SELECT fecha, valor, obtenida_en FROM ${tabla} ORDER BY fecha DESC LIMIT 1`).first();
  const fresca = ultima && Date.now() - Date.parse(ultima.obtenida_en.replace(' ', 'T') + 'Z') < CACHE_TASA_MIN * 60_000;
  if (fresca) return { tasa: ultima.valor, fecha: ultima.fecha, fuente: 'BCV (vía DolarApi)', respaldo: false };

  try {
    const res = await fetchFn(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { valor, fecha } = parsearTasa(await res.json());
    await db
      .prepare(`INSERT INTO ${tabla} (fecha, valor) VALUES (?, ?) ON CONFLICT(fecha) DO UPDATE SET valor = excluded.valor, obtenida_en = datetime('now')`)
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
const COLS = 'tipo, fecha, descripcion, categoria, metodo_pago, moneda, monto, tasa_bcv, monto_usd, monto_bs';
const valores = (g) => [g.tipo, g.fecha, g.descripcion, g.categoria, g.metodo_pago, g.moneda, g.monto, g.tasa_bcv, g.monto_usd, g.monto_bs];

async function listar(db, mes) {
  const q = mes
    ? db.prepare('SELECT * FROM gastos WHERE substr(fecha, 1, 7) = ? ORDER BY fecha DESC, id DESC').bind(mes)
    : db.prepare('SELECT * FROM gastos ORDER BY fecha DESC, id DESC');
  const [gastos, facturas, trad] = await Promise.all([
    q.all(),
    db.prepare('SELECT id, gasto_id FROM facturas ORDER BY id').all(),
    db.prepare('SELECT gasto_id FROM trading_movs WHERE gasto_id IS NOT NULL').all(),
  ]);
  return marcarTrading(adjuntarFacturas(gastos.results, facturas.results), trad.results);
}

async function obtenerConFacturas(db, id) {
  const g = await db.prepare('SELECT * FROM gastos WHERE id = ?').bind(id).first();
  if (!g) return null;
  const f = await db.prepare('SELECT id, gasto_id FROM facturas WHERE gasto_id = ? ORDER BY id').bind(id).all();
  return adjuntarFacturas([g], f.results)[0];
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

  if (ruta === '/api/config' && metodo === 'GET') return json(200, { categorias: CATEGORIAS_POR_TIPO, metodos: METODOS, hoy: hoyEn(zona) });
  if (ruta === '/api/tasa' && metodo === 'GET') {
    const [usd, eur] = await Promise.all([
      tasaActual(env, fetchFn),
      tasaActual(env, fetchFn, { tabla: 'tasas_eur', url: env.BCV_API_URL_EUR || URL_TASA_EUR }),
    ]);
    return json(200, { ...usd, euro: { tasa: eur.tasa, fecha: eur.fecha, respaldo: eur.respaldo } });
  }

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
    const creado = await db.prepare(`INSERT INTO gastos (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).bind(...valores(g)).first();
    return json(201, { ...creado, facturas: [] });
  }

  // ----- Cuenta de trading -----
  if (ruta === '/api/trading' && metodo === 'GET') return json(200, { movs: (await db.prepare(SQL_TRADING).all()).results });
  if (ruta === '/api/trading' && metodo === 'POST') {
    const hoy = hoyEn(zona);
    const { errores, mov } = validarTrading(await leerJson(request), hoy);
    if (errores.length) return json(400, { error: errores.join('. ') });
    const m = convertirTrading(mov, await tasaParaFecha(env, mov.fecha, hoy, fetchFn));
    const saldo = saldoTrading((await db.prepare('SELECT monto_usd FROM trading_movs').all()).results);
    if ((m.tipo === 'retiro' || m.tipo === 'perdida') && saldo + m.monto_usd < -0.005) {
      return json(400, { error: `El saldo de la cuenta es $${saldo.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}; no alcanza para ese ${m.tipo === 'retiro' ? 'retiro' : 'resultado'}` });
    }
    let gasto_id = null;
    const g = gastoDeTrading(m);
    if (g) {
      const fila = await db.prepare(`INSERT INTO gastos (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(...valores(g)).first();
      gasto_id = fila.id;
    }
    const creado = await db.prepare(`INSERT INTO trading_movs (fecha, tipo, moneda, monto, tasa_bcv, monto_usd, nota, gasto_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
      .bind(m.fecha, m.tipo, m.moneda, m.monto, m.tasa_bcv, m.monto_usd, m.nota, gasto_id).first();
    return json(201, creado);
  }
  const mt = ruta.match(/^\/api\/trading\/(\d+)$/);
  if (mt && metodo === 'PUT') {
    const b = await leerJson(request);
    if (!b.sin_egreso) return json(400, { error: 'Solo se puede marcar un depósito como saldo inicial' });
    const m = await db.prepare('SELECT * FROM trading_movs WHERE id = ?').bind(Number(mt[1])).first();
    if (!m || m.tipo !== 'deposito') return json(404, { error: 'Depósito no encontrado' });
    if (m.gasto_id) {
      await db.batch([
        db.prepare('UPDATE trading_movs SET gasto_id = NULL WHERE id = ?').bind(m.id),
        db.prepare('DELETE FROM facturas WHERE gasto_id = ?').bind(m.gasto_id),
        db.prepare('DELETE FROM gastos WHERE id = ?').bind(m.gasto_id),
      ]);
    }
    return json(200, await db.prepare('SELECT * FROM trading_movs WHERE id = ?').bind(m.id).first());
  }
  if (mt && metodo === 'DELETE') {
    const m = await db.prepare('SELECT * FROM trading_movs WHERE id = ?').bind(Number(mt[1])).first();
    if (!m) return json(404, { error: 'Movimiento no encontrado' });
    const ops = [db.prepare('DELETE FROM trading_movs WHERE id = ?').bind(m.id)];
    if (m.gasto_id) ops.push(db.prepare('DELETE FROM facturas WHERE gasto_id = ?').bind(m.gasto_id), db.prepare('DELETE FROM gastos WHERE id = ?').bind(m.gasto_id));
    await db.batch(ops);
    return json(200, { ok: true });
  }

  // ----- Ajustes -----
  const ajustes = async () => leerAjustes((await db.prepare(SQL_AJUSTES).all()).results);
  if (ruta === '/api/ajustes' && metodo === 'GET') return json(200, await ajustes());
  if (ruta === '/api/ajustes' && metodo === 'PUT') {
    const { errores, guardar, borrar } = validarAjustes(await leerJson(request), await ajustes(), hoyEn(zona));
    if (errores.length) return json(400, { error: errores.join('. ') });
    const stmts = [
      ...Object.entries(guardar).map(([k, v]) => db.prepare('INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind(k, v)),
      ...borrar.map((k) => db.prepare('DELETE FROM ajustes WHERE clave = ?').bind(k)),
    ];
    if (stmts.length) await db.batch(stmts);
    return json(200, await ajustes());
  }

  // ----- Presupuestos -----
  if (ruta === '/api/presupuestos' && metodo === 'GET') return json(200, (await db.prepare(SQL_PRESUPUESTOS).all()).results);
  if (ruta === '/api/presupuestos' && metodo === 'PUT') {
    const { errores, presupuesto } = validarPresupuesto(await leerJson(request));
    if (errores.length) return json(400, { error: errores.join('. ') });
    await db.prepare(`INSERT INTO presupuestos (categoria, limite_usd) VALUES (?, ?)
      ON CONFLICT(categoria) DO UPDATE SET limite_usd = excluded.limite_usd`).bind(presupuesto.categoria, presupuesto.limite_usd).run();
    return json(200, presupuesto);
  }
  const mp = ruta.match(/^\/api\/presupuestos\/(.+)$/);
  if (mp && metodo === 'DELETE') {
    const r = await db.prepare('DELETE FROM presupuestos WHERE categoria = ?').bind(decodeURIComponent(mp[1])).run();
    if (!(r.meta?.changes ?? r.changes)) return json(404, { error: 'Presupuesto no encontrado' });
    return json(200, { ok: true });
  }

  // ----- Ahorros -----
  const leerMeta = (id) => db.prepare(`SELECT m.*, COALESCE((SELECT SUM(monto_usd) FROM aportes WHERE meta_id = m.id), 0) AS ahorrado FROM metas m WHERE m.id = ?`).bind(id).first();
  if (ruta === '/api/ahorros' && metodo === 'GET') {
    const [metas, aportes] = await Promise.all([db.prepare(SQL_METAS).all(), db.prepare(SQL_APORTES).all()]);
    return json(200, { metas: metas.results, aportes: aportes.results });
  }
  if (ruta === '/api/metas' && metodo === 'POST') {
    const { errores, meta } = validarMeta(await leerJson(request));
    if (errores.length) return json(400, { error: errores.join('. ') });
    const fila = await db.prepare('INSERT INTO metas (nombre, emoji, objetivo_usd, fecha_limite) VALUES (?, ?, ?, ?) RETURNING id')
      .bind(meta.nombre, meta.emoji, meta.objetivo_usd, meta.fecha_limite).first();
    return json(201, await leerMeta(fila.id));
  }
  const mm = ruta.match(/^\/api\/metas\/(\d+)$/);
  if (mm) {
    const id = Number(mm[1]);
    if (!(await leerMeta(id))) return json(404, { error: 'Meta no encontrada' });
    if (metodo === 'PUT') {
      const { errores, meta } = validarMeta(await leerJson(request));
      if (errores.length) return json(400, { error: errores.join('. ') });
      await db.prepare('UPDATE metas SET nombre = ?, emoji = ?, objetivo_usd = ?, fecha_limite = ? WHERE id = ?')
        .bind(meta.nombre, meta.emoji, meta.objetivo_usd, meta.fecha_limite, id).run();
      return json(200, await leerMeta(id));
    }
    if (metodo === 'DELETE') {
      await db.batch([db.prepare('DELETE FROM aportes WHERE meta_id = ?').bind(id), db.prepare('DELETE FROM metas WHERE id = ?').bind(id)]);
      return json(200, { ok: true });
    }
  }
  const ma = ruta.match(/^\/api\/metas\/(\d+)\/aportes$/);
  if (ma && metodo === 'POST') {
    const meta = await leerMeta(Number(ma[1]));
    if (!meta) return json(404, { error: 'Meta no encontrada' });
    const hoy = hoyEn(zona);
    const { errores, aporte } = validarAporte(await leerJson(request), hoy);
    if (errores.length) return json(400, { error: errores.join('. ') });
    const a = convertirAporte(aporte, await tasaParaFecha(env, aporte.fecha, hoy, fetchFn));
    if (a.tipo === 'retiro' && -a.monto_usd > meta.ahorrado + 0.005) {
      return json(400, { error: `No puedes retirar más de lo ahorrado ($${meta.ahorrado.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` });
    }
    const fila = await db.prepare(`INSERT INTO aportes (meta_id, fecha, tipo, moneda, monto, tasa_bcv, monto_usd, nota) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
      .bind(meta.id, a.fecha, a.tipo, a.moneda, a.monto, a.tasa_bcv, a.monto_usd, a.nota).first();
    return json(201, fila);
  }
  const ap = ruta.match(/^\/api\/aportes\/(\d+)$/);
  if (ap && metodo === 'DELETE') {
    const r = await db.prepare('DELETE FROM aportes WHERE id = ?').bind(Number(ap[1])).run();
    if (!r.meta?.changes && r.changes === 0) return json(404, { error: 'Aporte no encontrado' });
    return json(200, { ok: true });
  }

  const mf = ruta.match(/^\/api\/gastos\/(\d+)\/facturas$/);
  if (mf && metodo === 'POST') {
    const gastoId = Number(mf[1]);
    if (!(await db.prepare('SELECT id FROM gastos WHERE id = ?').bind(gastoId).first())) return json(404, { error: 'Movimiento no encontrado' });
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM facturas WHERE gasto_id = ?').bind(gastoId).first();
    if (n >= FACTURAS_POR_MOVIMIENTO) return json(400, { error: `Máximo ${FACTURAS_POR_MOVIMIENTO} fotos por movimiento` });
    const { error, factura } = validarFactura(await leerJson(request, 2_000_000));
    if (error) return json(400, { error });
    const fila = await db.prepare('INSERT INTO facturas (gasto_id, mime, datos) VALUES (?, ?, ?) RETURNING id').bind(gastoId, factura.mime, factura.datos).first();
    return json(201, { id: fila.id, gasto_id: gastoId });
  }

  const fa = ruta.match(/^\/api\/facturas\/(\d+)$/);
  if (fa) {
    const f = await db.prepare('SELECT * FROM facturas WHERE id = ?').bind(Number(fa[1])).first();
    if (!f) return json(404, { error: 'Factura no encontrada' });
    if (metodo === 'GET') {
      return new Response(base64ABytes(f.datos), { headers: { 'content-type': f.mime, 'cache-control': 'private, max-age=31536000, immutable' } });
    }
    if (metodo === 'DELETE') {
      await db.prepare('DELETE FROM facturas WHERE id = ?').bind(f.id).run();
      return json(200, { ok: true });
    }
  }

  const m = ruta.match(/^\/api\/gastos\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const existente = await obtenerConFacturas(db, id);
    if (!existente) return json(404, { error: 'Gasto no encontrado' });

    if (metodo === 'GET') return json(200, existente);
    if (metodo === 'DELETE') {
      await db.batch([
        db.prepare('DELETE FROM facturas WHERE gasto_id = ?').bind(id),
        db.prepare('DELETE FROM trading_movs WHERE gasto_id = ?').bind(id),
        db.prepare('DELETE FROM gastos WHERE id = ?').bind(id),
      ]);
      return json(200, { ok: true });
    }
    if (metodo === 'PUT') {
      const hoy = hoyEn(zona);
      const { errores, gasto } = validarGasto(await leerJson(request), hoy);
      if (errores.length) return json(400, { error: errores.join('. ') });
      const tasa = gasto.fecha === existente.fecha && existente.tasa_bcv ? existente.tasa_bcv : await tasaParaFecha(env, gasto.fecha, hoy, fetchFn);
      const g = convertir(gasto, tasa);
      const act = await db
        .prepare(`UPDATE gastos SET tipo = ?, fecha = ?, descripcion = ?, categoria = ?, metodo_pago = ?, moneda = ?, monto = ?, tasa_bcv = ?, monto_usd = ?, monto_bs = ? WHERE id = ? RETURNING *`)
        .bind(...valores(g), id)
        .first();
      return json(200, { ...act, facturas: existente.facturas });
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
