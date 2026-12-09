import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { CATEGORIAS_POR_TIPO, METODOS, hoyEn, validarGasto, convertir, aCsv, validarFactura, FACTURAS_POR_MOVIMIENTO,
  validarMeta, validarAporte, convertirAporte,
  validarTrading, convertirTrading, gastoDeTrading, saldoTrading, validarPresupuesto, validarAjustes } from './logic.js';

export { hoyEn, validarGasto, convertir } from './logic.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

function enviar(res, status, cuerpo, headers = {}) {
  const json = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(json);
}

async function leerJson(req, limite = 100_000) {
  let tam = 0;
  const partes = [];
  for await (const parte of req) {
    tam += parte.length;
    if (tam > limite) throw Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 });
    partes.push(parte);
  }
  if (!partes.length) return {};
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw Object.assign(new Error('JSON inválido'), { status: 400 });
  }
}

export function crearApp({ store, tasas, tasasEur, auth, publicDir, zona = 'America/Caracas', cookieSegura = false }) {
  async function servirEstatico(res, ruta) {
    const relativa = normalize(ruta === '/' ? '/index.html' : ruta).replace(/^(\.\.[/\\])+/, '');
    const archivo = join(publicDir, relativa);
    if (!archivo.startsWith(publicDir)) return enviar(res, 404, { error: 'No encontrado' });
    try {
      const contenido = await readFile(archivo);
      res.writeHead(200, { 'content-type': TIPOS[extname(archivo)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(contenido);
    } catch {
      enviar(res, 404, { error: 'No encontrado' });
    }
  }

  async function manejar(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const ruta = url.pathname;
    const metodo = req.method;

    if (!ruta.startsWith('/api/')) {
      if (metodo !== 'GET' && metodo !== 'HEAD') return enviar(res, 405, { error: 'Método no permitido' });
      return servirEstatico(res, ruta);
    }

    if (ruta === '/api/salud') return enviar(res, 200, { ok: true });

    if (ruta === '/api/sesion' && metodo === 'GET') {
      return enviar(res, 200, { requiereLogin: auth.activa, autenticado: auth.autenticado(req) });
    }
    if (ruta === '/api/login' && metodo === 'POST') {
      const { password } = await leerJson(req);
      if (!auth.activa) return enviar(res, 200, { ok: true });
      if (!auth.passwordCorrecta(password)) return enviar(res, 401, { error: 'Contraseña incorrecta' });
      return enviar(res, 200, { ok: true }, { 'set-cookie': auth.cookieLogin(cookieSegura) });
    }
    if (ruta === '/api/logout' && metodo === 'POST') {
      return enviar(res, 200, { ok: true }, { 'set-cookie': auth.cookieLogout() });
    }

    if (!auth.autenticado(req)) return enviar(res, 401, { error: 'Inicia sesión' });

    if (ruta === '/api/config' && metodo === 'GET') {
      return enviar(res, 200, { categorias: CATEGORIAS_POR_TIPO, metodos: METODOS, hoy: hoyEn(zona) });
    }

    if (ruta === '/api/tasa' && metodo === 'GET') {
      const [usd, eur] = await Promise.all([tasas.actual(), tasasEur ? tasasEur.actual() : null]);
      return enviar(res, 200, { ...usd, euro: eur && { tasa: eur.tasa, fecha: eur.fecha, respaldo: eur.respaldo } });
    }

    if (ruta === '/api/gastos' && metodo === 'GET') {
      const mes = url.searchParams.get('mes');
      if (mes && !/^\d{4}-\d{2}$/.test(mes)) return enviar(res, 400, { error: 'Mes inválido, usa AAAA-MM' });
      return enviar(res, 200, store.listar(mes));
    }

    if (ruta === '/api/gastos.csv' && metodo === 'GET') {
      const mes = url.searchParams.get('mes');
      const datos = store.listar(mes && /^\d{4}-\d{2}$/.test(mes) ? mes : null);
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="gastos${mes ? '-' + mes : ''}.csv"`,
      });
      return res.end(aCsv(datos));
    }

    if (ruta === '/api/gastos' && metodo === 'POST') {
      const hoy = hoyEn(zona);
      const { errores, gasto } = validarGasto(await leerJson(req), hoy);
      if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
      const tasa = await tasas.paraFecha(gasto.fecha, hoy);
      return enviar(res, 201, store.insertar(convertir(gasto, tasa)));
    }

    // ----- Cuenta de trading -----
    if (ruta === '/api/trading' && metodo === 'GET') return enviar(res, 200, { movs: store.tradingMovs() });
    if (ruta === '/api/trading' && metodo === 'POST') {
      const hoy = hoyEn(zona);
      const { errores, mov } = validarTrading(await leerJson(req), hoy);
      if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
      const m = convertirTrading(mov, await tasas.paraFecha(mov.fecha, hoy));
      const saldo = saldoTrading(store.tradingMovs());
      if ((m.tipo === 'retiro' || m.tipo === 'perdida') && saldo + m.monto_usd < -0.005) {
        return enviar(res, 400, { error: `El saldo de la cuenta es $${saldo.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}; no alcanza para ese ${m.tipo === 'retiro' ? 'retiro' : 'resultado'}` });
      }
      return enviar(res, 201, store.insertarTrading(m, gastoDeTrading(m)));
    }
    const mt = ruta.match(/^\/api\/trading\/(\d+)$/);
    if (mt && metodo === 'DELETE') {
      if (!store.borrarTrading(Number(mt[1]))) return enviar(res, 404, { error: 'Movimiento no encontrado' });
      return enviar(res, 200, { ok: true });
    }
    if (mt && metodo === 'PUT') {
      const b = await leerJson(req);
      if (!b.sin_egreso) return enviar(res, 400, { error: 'Solo se puede marcar un depósito como saldo inicial' });
      const m = store.marcarSaldoInicial(Number(mt[1]));
      if (!m) return enviar(res, 404, { error: 'Depósito no encontrado' });
      return enviar(res, 200, m);
    }

    // ----- Ajustes -----
    if (ruta === '/api/ajustes' && metodo === 'GET') return enviar(res, 200, store.ajustes());
    if (ruta === '/api/ajustes' && metodo === 'PUT') {
      const cambios = validarAjustes(await leerJson(req), store.ajustes(), hoyEn(zona));
      if (cambios.errores.length) return enviar(res, 400, { error: cambios.errores.join('. ') });
      return enviar(res, 200, store.cambiarAjustes(cambios));
    }

    // ----- Presupuestos -----
    if (ruta === '/api/presupuestos' && metodo === 'GET') return enviar(res, 200, store.presupuestos());
    if (ruta === '/api/presupuestos' && metodo === 'PUT') {
      const { errores, presupuesto } = validarPresupuesto(await leerJson(req));
      if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
      return enviar(res, 200, store.guardarPresupuesto(presupuesto));
    }
    const mp = ruta.match(/^\/api\/presupuestos\/(.+)$/);
    if (mp && metodo === 'DELETE') {
      if (!store.borrarPresupuesto(decodeURIComponent(mp[1]))) return enviar(res, 404, { error: 'Presupuesto no encontrado' });
      return enviar(res, 200, { ok: true });
    }

    // ----- Ahorros -----
    if (ruta === '/api/ahorros' && metodo === 'GET') return enviar(res, 200, store.ahorros());
    if (ruta === '/api/metas' && metodo === 'POST') {
      const { errores, meta } = validarMeta(await leerJson(req));
      if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
      return enviar(res, 201, store.insertarMeta(meta));
    }
    const mm = ruta.match(/^\/api\/metas\/(\d+)$/);
    if (mm) {
      const id = Number(mm[1]);
      if (!store.meta(id)) return enviar(res, 404, { error: 'Meta no encontrada' });
      if (metodo === 'PUT') {
        const { errores, meta } = validarMeta(await leerJson(req));
        if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
        return enviar(res, 200, store.actualizarMeta(id, meta));
      }
      if (metodo === 'DELETE') {
        store.borrarMeta(id);
        return enviar(res, 200, { ok: true });
      }
    }
    const ma = ruta.match(/^\/api\/metas\/(\d+)\/aportes$/);
    if (ma && metodo === 'POST') {
      const meta = store.meta(Number(ma[1]));
      if (!meta) return enviar(res, 404, { error: 'Meta no encontrada' });
      const hoy = hoyEn(zona);
      const { errores, aporte } = validarAporte(await leerJson(req), hoy);
      if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
      const a = convertirAporte(aporte, await tasas.paraFecha(aporte.fecha, hoy));
      if (a.tipo === 'retiro' && -a.monto_usd > meta.ahorrado + 0.005) {
        return enviar(res, 400, { error: `No puedes retirar más de lo ahorrado ($${meta.ahorrado.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` });
      }
      return enviar(res, 201, store.insertarAporte({ ...a, meta_id: meta.id }));
    }
    const ap = ruta.match(/^\/api\/aportes\/(\d+)$/);
    if (ap && metodo === 'DELETE') {
      if (!store.aporte(Number(ap[1]))) return enviar(res, 404, { error: 'Aporte no encontrado' });
      store.borrarAporte(Number(ap[1]));
      return enviar(res, 200, { ok: true });
    }

    const mf = ruta.match(/^\/api\/gastos\/(\d+)\/facturas$/);
    if (mf && metodo === 'POST') {
      const gastoId = Number(mf[1]);
      if (!store.obtener(gastoId)) return enviar(res, 404, { error: 'Movimiento no encontrado' });
      if (store.contarFacturas(gastoId) >= FACTURAS_POR_MOVIMIENTO) return enviar(res, 400, { error: `Máximo ${FACTURAS_POR_MOVIMIENTO} fotos por movimiento` });
      const { error, factura } = validarFactura(await leerJson(req, 2_000_000));
      if (error) return enviar(res, 400, { error });
      return enviar(res, 201, { id: store.insertarFactura(gastoId, factura), gasto_id: gastoId });
    }

    const fa = ruta.match(/^\/api\/facturas\/(\d+)$/);
    if (fa) {
      const f = store.obtenerFactura(Number(fa[1]));
      if (!f) return enviar(res, 404, { error: 'Factura no encontrada' });
      if (metodo === 'GET') {
        res.writeHead(200, { 'content-type': f.mime, 'cache-control': 'private, max-age=31536000, immutable' });
        return res.end(Buffer.from(f.datos, 'base64'));
      }
      if (metodo === 'DELETE') {
        store.borrarFactura(f.id);
        return enviar(res, 200, { ok: true });
      }
    }

    const m = ruta.match(/^\/api\/gastos\/(\d+)$/);
    if (m) {
      const id = Number(m[1]);
      const existente = store.obtener(id);
      if (!existente) return enviar(res, 404, { error: 'Gasto no encontrado' });

      if (metodo === 'GET') return enviar(res, 200, existente);
      if (metodo === 'DELETE') {
        store.borrar(id);
        return enviar(res, 200, { ok: true });
      }
      if (metodo === 'PUT') {
        const hoy = hoyEn(zona);
        const { errores, gasto } = validarGasto(await leerJson(req), hoy);
        if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
        // Conserva la tasa original salvo que cambie la fecha.
        const tasa = gasto.fecha === existente.fecha && existente.tasa_bcv ? existente.tasa_bcv : await tasas.paraFecha(gasto.fecha, hoy);
        return enviar(res, 200, store.actualizar(id, convertir(gasto, tasa)));
      }
    }

    return enviar(res, 404, { error: 'Ruta no encontrada' });
  }

  return createServer(async (req, res) => {
    try {
      await manejar(req, res);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) enviar(res, status, { error: status === 500 ? 'Error interno' : err.message });
      else res.end();
    }
  });
}
