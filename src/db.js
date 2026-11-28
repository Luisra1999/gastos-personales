import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const CATEGORIAS = ['Comida', 'Mercado', 'Transporte', 'Hogar', 'Servicios', 'Salud', 'Educación', 'Ocio', 'Compras', 'Trading', 'Otros'];
export const METODOS = ['Efectivo', 'Pago móvil', 'Tarjeta', 'Zelle', 'Binance', 'Transferencia', 'Otro'];
export const MONEDAS = ['USD', 'VES'];

export function abrirDb(ruta) {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS gastos (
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
    );
    CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos (fecha);
    CREATE TABLE IF NOT EXISTS tasas (
      fecha TEXT PRIMARY KEY,
      valor REAL NOT NULL,
      obtenida_en TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const q = {
    listar: db.prepare('SELECT * FROM gastos ORDER BY fecha DESC, id DESC'),
    listarMes: db.prepare("SELECT * FROM gastos WHERE substr(fecha, 1, 7) = ? ORDER BY fecha DESC, id DESC"),
    obtener: db.prepare('SELECT * FROM gastos WHERE id = ?'),
    insertar: db.prepare(`INSERT INTO gastos (fecha, descripcion, categoria, metodo_pago, moneda, monto, tasa_bcv, monto_usd, monto_bs)
      VALUES (:fecha, :descripcion, :categoria, :metodo_pago, :moneda, :monto, :tasa_bcv, :monto_usd, :monto_bs)`),
    actualizar: db.prepare(`UPDATE gastos SET fecha = :fecha, descripcion = :descripcion, categoria = :categoria,
      metodo_pago = :metodo_pago, moneda = :moneda, monto = :monto, tasa_bcv = :tasa_bcv, monto_usd = :monto_usd, monto_bs = :monto_bs
      WHERE id = :id`),
    borrar: db.prepare('DELETE FROM gastos WHERE id = ?'),
    guardarTasa: db.prepare(`INSERT INTO tasas (fecha, valor) VALUES (?, ?)
      ON CONFLICT(fecha) DO UPDATE SET valor = excluded.valor, obtenida_en = datetime('now')`),
    ultimaTasa: db.prepare('SELECT fecha, valor FROM tasas ORDER BY fecha DESC LIMIT 1'),
    tasaEnFecha: db.prepare('SELECT fecha, valor FROM tasas WHERE fecha <= ? ORDER BY fecha DESC LIMIT 1'),
  };

  return {
    db,
    listar: (mes) => (mes ? q.listarMes.all(mes) : q.listar.all()),
    obtener: (id) => q.obtener.get(id),
    insertar: (g) => q.obtener.get(q.insertar.run(g).lastInsertRowid),
    actualizar: (id, g) => (q.actualizar.run({ ...g, id }).changes ? q.obtener.get(id) : null),
    borrar: (id) => q.borrar.run(id).changes > 0,
    guardarTasa: (fecha, valor) => q.guardarTasa.run(fecha, valor),
    ultimaTasa: () => q.ultimaTasa.get(),
    tasaEnFecha: (fecha) => q.tasaEnFecha.get(fecha),
    cerrar: () => db.close(),
  };
}
