// Lógica compartida entre el servidor Node (local) y el Worker de Cloudflare (nube).

export const TIPOS = ['egreso', 'ingreso'];
export const CATEGORIAS_POR_TIPO = {
  egreso: ['Comida', 'Mercado', 'Transporte', 'Hogar', 'Servicios', 'Salud', 'Educación', 'Ocio', 'Compras', 'Diezmos y ofrendas', 'Trading', 'Otros'],
  ingreso: ['Sueldo', 'Freelance', 'Ventas', 'Trading', 'Inversiones', 'Remesas', 'Regalos', 'Reembolsos', 'Otros ingresos'],
};
// Compatibilidad: categorías de egresos.
export const CATEGORIAS = CATEGORIAS_POR_TIPO.egreso;
export const METODOS = ['Efectivo', 'Pago móvil', 'Tarjeta', 'Zelle', 'Binance', 'Transferencia', 'Otro'];
export const MONEDAS = ['USD', 'VES'];
export const URL_TASA = 'https://ve.dolarapi.com/v1/dolares/oficial';
export const URL_TASA_EUR = 'https://ve.dolarapi.com/v1/euros/oficial';

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS gastos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT NOT NULL DEFAULT 'egreso' CHECK (tipo IN ('ingreso', 'egreso')),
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
  `CREATE TABLE IF NOT EXISTS tasas_eur (
    fecha TEXT PRIMARY KEY,
    valor REAL NOT NULL,
    obtenida_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS facturas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gasto_id INTEGER NOT NULL,
    mime TEXT NOT NULL,
    datos TEXT NOT NULL,
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_facturas_gasto ON facturas (gasto_id)',
  `CREATE TABLE IF NOT EXISTS metas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '🎯',
    objetivo_usd REAL NOT NULL CHECK (objetivo_usd > 0),
    fecha_limite TEXT,
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS aportes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meta_id INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('aporte', 'retiro')),
    moneda TEXT NOT NULL CHECK (moneda IN ('USD', 'VES')),
    monto REAL NOT NULL CHECK (monto > 0),
    tasa_bcv REAL NOT NULL DEFAULT 0,
    monto_usd REAL NOT NULL DEFAULT 0,
    nota TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_aportes_meta ON aportes (meta_id)',
  `CREATE TABLE IF NOT EXISTS trading_movs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('deposito', 'retiro', 'ganancia', 'perdida')),
    moneda TEXT NOT NULL CHECK (moneda IN ('USD', 'VES')),
    monto REAL NOT NULL CHECK (monto > 0),
    tasa_bcv REAL NOT NULL DEFAULT 0,
    monto_usd REAL NOT NULL DEFAULT 0,
    nota TEXT NOT NULL DEFAULT '',
    gasto_id INTEGER,
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS ajustes (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS presupuestos (
    categoria TEXT PRIMARY KEY,
    limite_usd REAL NOT NULL CHECK (limite_usd > 0)
  )`,
];

// ---------- Ajustes (meta mensual de ahorro) ----------
export const SQL_AJUSTES = 'SELECT clave, valor FROM ajustes';

// Convierte las filas clave/valor en el objeto que ve la app.
export function leerAjustes(filas) {
  const m = Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
  const meta = Number(m.ahorro_mensual_usd);
  return { ahorro_mensual_usd: meta > 0 ? meta : null, ahorro_desde: meta > 0 ? (m.ahorro_desde || null) : null };
}

// Devuelve las claves a guardar y las que hay que borrar. Monto vacío o 0 quita la meta.
// ahorro_desde (AAAA-MM) marca desde qué mes cuentan los logros; se fija la primera vez.
export function validarAjustes(b, actuales, hoy) {
  const errores = [];
  const guardar = {};
  const borrar = [];
  const crudo = b.ahorro_mensual_usd;
  const monto = crudo === null || crudo === '' || crudo === undefined ? 0 : r2(parsearMonto(crudo));
  if (!(monto >= 0) || Number.isNaN(monto)) errores.push('La meta mensual debe ser un monto válido');
  else if (monto === 0) borrar.push('ahorro_mensual_usd', 'ahorro_desde');
  else {
    guardar.ahorro_mensual_usd = String(monto);
    let desde = b.ahorro_desde ? String(b.ahorro_desde).slice(0, 7) : (actuales.ahorro_desde || hoy.slice(0, 7));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(desde) || desde > hoy.slice(0, 7)) errores.push('El mes de inicio no es válido');
    guardar.ahorro_desde = desde;
  }
  return { errores, guardar, borrar };
}

// ---------- Presupuestos ----------
// Un límite mensual en USD por categoría de egreso, o 'Total' para todo el gasto del mes.
export const PRESUPUESTO_TOTAL = 'Total';
export const SQL_PRESUPUESTOS = 'SELECT categoria, limite_usd FROM presupuestos ORDER BY categoria';

export function validarPresupuesto(b) {
  const errores = [];
  const categoria = String(b.categoria ?? '').trim();
  const limite_usd = r2(parsearMonto(b.limite_usd ?? b.limite));
  if (categoria !== PRESUPUESTO_TOTAL && !CATEGORIAS_POR_TIPO.egreso.includes(categoria)) errores.push('Elige una categoría de gasto válida');
  if (!(limite_usd > 0)) errores.push('El límite debe ser un monto mayor que cero');
  return { errores, presupuesto: { categoria, limite_usd } };
}

// ---------- Ahorros ----------
export const SQL_METAS = `SELECT m.*, COALESCE(SUM(a.monto_usd), 0) AS ahorrado, COUNT(a.id) AS movimientos
  FROM metas m LEFT JOIN aportes a ON a.meta_id = m.id GROUP BY m.id ORDER BY m.id`;
export const SQL_APORTES = 'SELECT * FROM aportes ORDER BY fecha DESC, id DESC LIMIT 300';

export function validarMeta(b) {
  const errores = [];
  const nombre = String(b.nombre ?? '').trim().slice(0, 60);
  const emoji = [...String(b.emoji ?? '').trim()].slice(0, 4).join('') || '🎯';
  const objetivo_usd = r2(parsearMonto(b.objetivo_usd ?? b.objetivo));
  const fecha_limite = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_limite ?? '') ? b.fecha_limite : null;
  if (!nombre) errores.push('Ponle un nombre a la meta');
  if (!(objetivo_usd > 0)) errores.push('La meta debe ser un monto mayor que cero');
  return { errores, meta: { nombre, emoji, objetivo_usd, fecha_limite } };
}

export function validarAporte(b, hoy) {
  const errores = [];
  const tipo = b.tipo === 'retiro' ? 'retiro' : 'aporte';
  const monto = r2(parsearMonto(b.monto));
  const moneda = MONEDAS.includes(b.moneda) ? b.moneda : null;
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha ?? '') ? b.fecha : hoy;
  const nota = String(b.nota ?? '').trim().slice(0, 100);
  if (!(monto > 0)) errores.push('El monto debe ser mayor que cero');
  if (!moneda) errores.push('La moneda debe ser USD o VES');
  if (fecha > hoy) errores.push('La fecha no puede ser futura');
  return { errores, aporte: { tipo, monto, moneda, fecha, nota } };
}

// Convierte el aporte a USD con la tasa; los retiros se guardan en negativo.
export function convertirAporte(a, tasa) {
  const t = Number(tasa) || 0;
  const usd = a.moneda === 'USD' ? a.monto : t ? r2(a.monto / t) : 0;
  return { ...a, tasa_bcv: t, monto_usd: a.tipo === 'retiro' ? -usd : usd };
}

// Cambios para bases de datos creadas con versiones anteriores.
// Se ejecutan uno por uno; si la columna ya existe, el error se ignora.
export const MIGRACIONES = [
  "ALTER TABLE gastos ADD COLUMN tipo TEXT NOT NULL DEFAULT 'egreso' CHECK (tipo IN ('ingreso', 'egreso'))",
];
export const esErrorColumnaDuplicada = (err) => /duplicate column/i.test(String(err?.message || err));

export const r2 = (n) => Math.round(n * 100) / 100;

export function hoyEn(zona = 'America/Caracas') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// Interpreta montos escritos al estilo venezolano o internacional:
//   "85.432" -> 85432   (punto seguido de 3 dígitos = separador de miles)
//   "1.250.000,50" -> 1250000.5
//   "12,5" -> 12.5      "10.5" -> 10.5      "1,250.75" -> 1250.75
export function parsearMonto(entrada) {
  if (typeof entrada === 'number') return entrada;
  let t = String(entrada ?? '').trim().replace(/[\s$€]|Bs\.?/gi, '');
  if (!t) return NaN;
  const ultPunto = t.lastIndexOf('.');
  const ultComa = t.lastIndexOf(',');
  if (ultPunto >= 0 && ultComa >= 0) {
    // El separador que aparece de último es el decimal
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

export function validarGasto(b, hoy) {
  const errores = [];
  const tipo = TIPOS.includes(b.tipo) ? b.tipo : 'egreso';
  const descripcion = String(b.descripcion ?? '').trim().slice(0, 200);
  const monto = r2(parsearMonto(b.monto));
  const moneda = MONEDAS.includes(b.moneda) ? b.moneda : null;
  const cats = CATEGORIAS_POR_TIPO[tipo];
  const categoria = cats.includes(b.categoria) ? b.categoria : cats[cats.length - 1];
  const metodo_pago = METODOS.includes(b.metodo_pago) ? b.metodo_pago : 'Otro';
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha ?? '') ? b.fecha : hoy;

  if (!descripcion) errores.push('La descripción es obligatoria');
  if (!(monto > 0)) errores.push('El monto debe ser mayor que cero');
  if (!moneda) errores.push('La moneda debe ser USD o VES');
  if (fecha > hoy) errores.push('La fecha no puede ser futura');
  return { errores, gasto: { tipo, descripcion, monto, moneda, categoria, metodo_pago, fecha } };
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
  const cols = ['id', 'tipo', 'fecha', 'descripcion', 'categoria', 'metodo_pago', 'moneda', 'monto', 'tasa_bcv', 'monto_usd', 'monto_bs'];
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

// ---------- Fotos de facturas ----------
// Las fotos llegan ya comprimidas desde el navegador y se guardan en base64 en la base de datos.
export const FACTURA_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
export const FACTURA_MAX_B64 = 1_400_000; // ~1 MB de imagen (D1 admite hasta 2 MB por valor)
export const FACTURAS_POR_MOVIMIENTO = 5;

export function validarFactura(b) {
  const mime = FACTURA_MIMES.includes(b?.mime) ? b.mime : null;
  const datos = typeof b?.datos === 'string' ? b.datos.replace(/^data:[^,]+,/, '') : '';
  if (!mime) return { error: 'Formato de imagen no soportado (usa JPG, PNG o WebP)' };
  if (!datos || !/^[A-Za-z0-9+/]+={0,2}$/.test(datos)) return { error: 'Imagen inválida' };
  if (datos.length > FACTURA_MAX_B64) return { error: 'La imagen es demasiado grande (máx. ~1 MB)' };
  return { factura: { mime, datos } };
}

// Agrega a cada movimiento la lista de ids de sus facturas.
export function adjuntarFacturas(gastos, filas) {
  const por = {};
  for (const f of filas) (por[f.gasto_id] ||= []).push(f.id);
  return gastos.map((g) => ({ ...g, facturas: por[g.id] || [] }));
}

export function base64ABytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- Cuenta de trading ----------
// Depósito = egreso personal (el dinero queda en riesgo). Retiro = ingreso personal.
// Ganancias y pérdidas solo cambian el saldo de la cuenta. monto_usd lleva el signo
// del efecto sobre el saldo de la cuenta: depósito y ganancia suman; retiro y pérdida restan.
export const TIPOS_TRADING = ['deposito', 'retiro', 'ganancia', 'perdida'];
export const SQL_TRADING = 'SELECT * FROM trading_movs ORDER BY fecha DESC, id DESC';

export function validarTrading(b, hoy) {
  const errores = [];
  const tipo = TIPOS_TRADING.includes(b.tipo) ? b.tipo : null;
  const monto = r2(parsearMonto(b.monto));
  const moneda = MONEDAS.includes(b.moneda) ? b.moneda : 'USD';
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha ?? '') ? b.fecha : hoy;
  const nota = String(b.nota ?? '').trim().slice(0, 100);
  // "Saldo inicial": dinero que ya estaba en la cuenta; suma al saldo pero no es un egreso personal
  const sin_egreso = tipo === 'deposito' && (b.sin_egreso === true || b.sin_egreso === 'on' || b.sin_egreso === 'true');
  if (!tipo) errores.push('Tipo de movimiento inválido');
  if (!(monto > 0)) errores.push('El monto debe ser mayor que cero');
  if (fecha > hoy) errores.push('La fecha no puede ser futura');
  return { errores, mov: { tipo, monto, moneda, fecha, nota, sin_egreso } };
}

export function convertirTrading(m, tasa) {
  const t = Number(tasa) || 0;
  const usd = m.moneda === 'USD' ? m.monto : t ? r2(m.monto / t) : 0;
  const signo = m.tipo === 'retiro' || m.tipo === 'perdida' ? -1 : 1;
  return { ...m, tasa_bcv: t, monto_usd: signo * usd };
}

// Movimiento personal que se crea junto con un depósito o retiro.
export function gastoDeTrading(m) {
  if (m.tipo !== 'deposito' && m.tipo !== 'retiro') return null;
  if (m.sin_egreso) return null;
  const deposito = m.tipo === 'deposito';
  const usd = Math.abs(m.monto_usd);
  return {
    tipo: deposito ? 'egreso' : 'ingreso',
    fecha: m.fecha,
    descripcion: (deposito ? 'Depósito a cuenta de trading' : 'Retiro de cuenta de trading') + (m.nota ? ` · ${m.nota}` : ''),
    categoria: 'Trading',
    metodo_pago: 'Transferencia',
    moneda: m.moneda,
    monto: m.monto,
    tasa_bcv: m.tasa_bcv,
    monto_usd: usd,
    monto_bs: m.moneda === 'VES' ? m.monto : r2(usd * m.tasa_bcv),
  };
}

export const saldoTrading = (movs) => r2(movs.reduce((s, m) => s + m.monto_usd, 0));

// Marca los movimientos personales que vienen de la cuenta de trading.
export function marcarTrading(gastos, idsTrading) {
  const set = new Set(idsTrading.map((x) => x.gasto_id));
  return gastos.map((g) => ({ ...g, trading: set.has(g.id) }));
}
