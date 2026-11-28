import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { CATEGORIAS, METODOS, MONEDAS } from './db.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
};

const r2 = (n) => Math.round(n * 100) / 100;

export function hoyEn(zona = 'America/Caracas') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function enviar(res, status, cuerpo, headers = {}) {
  const json = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(json);
}

async function leerJson(req) {
  let tam = 0;
  const partes = [];
  for await (const parte of req) {
    tam += parte.length;
    if (tam > 100_000) throw Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 });
    partes.push(parte);
  }
  if (!partes.length) return {};
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw Object.assign(new Error('JSON inválido'), { status: 400 });
  }
}

export function validarGasto(b, hoy) {
  const errores = [];
  const descripcion = String(b.descripcion ?? '').trim().slice(0, 200);
  const monto = r2(Number(String(b.monto ?? '').replace(',', '.')));
  const moneda = MONEDAS.includes(b.moneda) ? b.moneda : null;
  const categoria = CATEGORIAS.includes(b.categoria) ? b.categoria : 'Otros';
  const metodo_pago = METODOS.includes(b.metodo_pago) ? b.metodo_pago : 'Otro';
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha ?? '') ? b.fecha : hoy;

  if (!descripcion) errores.push('La descripción es obligatoria');
  if (!(monto > 0)) errores.push('El monto debe ser mayor que cero');
  if (!moneda) errores.push('La moneda debe ser USD o VES');
  if (fecha > hoy) errores.push('La fecha no puede ser futura');
  return { errores, gasto: { descripcion, monto, moneda, categoria, metodo_pago, fecha } };
}

export function convertir(gasto, tasa) {
  const t = Number(tasa) || 0;
  return {
    ...gasto,
    tasa_bcv: t,
    monto_usd: gasto.moneda === 'USD' ? gasto.monto : t ? r2(gasto.monto / t) : 0,
    monto_bs: gasto.moneda === 'VES' ? gasto.monto : r2(gasto.monto * t),
  };
}

function csv(gastos) {
  const cols = ['id', 'fecha', 'descripcion', 'categoria', 'metodo_pago', 'moneda', 'monto', 'tasa_bcv', 'monto_usd', 'monto_bs'];
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.join(','), ...gastos.map((g) => cols.map((c) => esc(g[c])).join(','))].join('\n');
}

export function crearApp({ store, tasas, auth, publicDir, zona = 'America/Caracas', cookieSegura = false }) {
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
      return enviar(res, 200, { categorias: CATEGORIAS, metodos: METODOS, hoy: hoyEn(zona) });
    }

    if (ruta === '/api/tasa' && metodo === 'GET') return enviar(res, 200, await tasas.actual());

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
      return res.end(csv(datos));
    }

    if (ruta === '/api/gastos' && metodo === 'POST') {
      const hoy = hoyEn(zona);
      const { errores, gasto } = validarGasto(await leerJson(req), hoy);
      if (errores.length) return enviar(res, 400, { error: errores.join('. ') });
      const tasa = await tasas.paraFecha(gasto.fecha, hoy);
      return enviar(res, 201, store.insertar(convertir(gasto, tasa)));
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
