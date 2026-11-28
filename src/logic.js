// Lógica compartida entre el servidor Node (local) y el Worker de Cloudflare (nube).

export const CATEGORIAS = ['Comida', 'Mercado', 'Transporte', 'Hogar', 'Servicios', 'Salud', 'Educación', 'Ocio', 'Compras', 'Trading', 'Otros'];
export const METODOS = ['Efectivo', 'Pago móvil', 'Tarjeta', 'Zelle', 'Binance', 'Transferencia', 'Otro'];
export const MONEDAS = ['USD', 'VES'];
export const URL_TASA = 'https://ve.dolarapi.com/v1/dolares/oficial';

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS gastos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    descripcion TEXT NOT NULL,
    categoria TEXT NOT NULL,
    metodo_pago TEXT NOT NULL,
    moneda TEXT NOT NULL CHECK (moneda IN ('USD', 'VES')),
    monto REAL NOT NULL CHECK (monto > 0),
    tasa_bcv REAL NOT NULL DEFAULT 0,
    monto_usd REAL NOT NULL DEFAULT 0,
    monto_bs REAL NOT NULL DEFAULT 0,
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos (fecha)',
  `CREATE TABLE IF NOT EXISTS tasas (
    fecha TEXT PRIMARY KEY,
    valor REAL NOT NULL,
    obtenida_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
];

export const r2 = (n) => Math.round(n * 100) / 100;

export function hoyEn(zona = 'America/Caracas') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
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

export function aCsv(gastos) {
  const cols = ['id', 'fecha', 'descripcion', 'categoria', 'metodo_pago', 'moneda', 'monto', 'tasa_bcv', 'monto_usd', 'monto_bs'];
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.join(','), ...gastos.map((g) => cols.map((c) => esc(g[c])).join(','))].join('\n');
}

// Lee la tasa de la respuesta de DolarApi.
export function parsearTasa(data, ahora = Date.now()) {
  const valor = Number(data?.promedio ?? data?.venta ?? data?.compra);
  if (!(valor > 0)) throw new Error('Respuesta sin tasa válida');
  const fecha = String(data.fechaActualizacion || new Date(ahora).toISOString()).slice(0, 10);
  return { valor, fecha };
}
