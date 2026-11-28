import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { CATEGORIAS_POR_TIPO, METODOS, hoyEn, validarGasto, convertir, aCsv, validarFactura, FACTURAS_POR_MOVIMIENTO } from './logic.js';

export { hoyEn, validarGasto, convertir } from './logic.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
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
