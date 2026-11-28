import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { SCHEMA, MIGRACIONES, esErrorColumnaDuplicada, adjuntarFacturas } from './logic.js';

export { CATEGORIAS, CATEGORIAS_POR_TIPO, METODOS, MONEDAS } from './logic.js';

export function abrirDb(ruta) {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode = WAL;');
  for (const sql of SCHEMA) db.exec(sql);
  for (const sql of MIGRACIONES) {
    try {
      db.exec(sql);
    } catch (err) {
      if (!esErrorColumnaDuplicada(err)) throw err;
    }
  }

  const q = {
    listar: db.prepare('SELECT * FROM gastos ORDER BY fecha DESC, id DESC'),
    listarMes: db.prepare("SELECT * FROM gastos WHERE substr(fecha, 1, 7) = ? ORDER BY fecha DESC, id DESC"),
    obtener: db.prepare('SELECT * FROM gastos WHERE id = ?'),
    insertar: db.prepare(`INSERT INTO gastos (tipo, fecha, descripcion, categoria, metodo_pago, moneda, monto, tasa_bcv, monto_usd, monto_bs)
      VALUES (:tipo, :fecha, :descripcion, :categoria, :metodo_pago, :moneda, :monto, :tasa_bcv, :monto_usd, :monto_bs)`),
    actualizar: db.prepare(`UPDATE gastos SET tipo = :tipo, fecha = :fecha, descripcion = :descripcion, categoria = :categoria,
      metodo_pago = :metodo_pago, moneda = :moneda, monto = :monto, tasa_bcv = :tasa_bcv, monto_usd = :monto_usd, monto_bs = :monto_bs
      WHERE id = :id`),
    borrar: db.prepare('DELETE FROM gastos WHERE id = ?'),
    borrarFacturasDe: db.prepare('DELETE FROM facturas WHERE gasto_id = ?'),
    facturasIds: db.prepare('SELECT id, gasto_id FROM facturas ORDER BY id'),
    contarFacturas: db.prepare('SELECT COUNT(*) AS n FROM facturas WHERE gasto_id = ?'),
    insertarFactura: db.prepare('INSERT INTO facturas (gasto_id, mime, datos) VALUES (?, ?, ?)'),
    obtenerFactura: db.prepare('SELECT * FROM facturas WHERE id = ?'),
    borrarFactura: db.prepare('DELETE FROM facturas WHERE id = ?'),
    guardarTasa: db.prepare(`INSERT INTO tasas (fecha, valor) VALUES (?, ?)
      ON CONFLICT(fecha) DO UPDATE SET valor = excluded.valor, obtenida_en = datetime('now')`),
    ultimaTasa: db.prepare('SELECT fecha, valor FROM tasas ORDER BY fecha DESC LIMIT 1'),
    tasaEnFecha: db.prepare('SELECT fecha, valor FROM tasas WHERE fecha <= ? ORDER BY fecha DESC LIMIT 1'),
    guardarTasaEur: db.prepare(`INSERT INTO tasas_eur (fecha, valor) VALUES (?, ?)
      ON CONFLICT(fecha) DO UPDATE SET valor = excluded.valor, obtenida_en = datetime('now')`),
    ultimaTasaEur: db.prepare('SELECT fecha, valor FROM tasas_eur ORDER BY fecha DESC LIMIT 1'),
  };

  return {
    db,
    listar: (mes) => adjuntarFacturas(mes ? q.listarMes.all(mes) : q.listar.all(), q.facturasIds.all()),
    obtener: (id) => {
      const g = q.obtener.get(id);
      return g ? adjuntarFacturas([g], q.facturasIds.all())[0] : g;
    },
    insertar: (g) => q.obtener.get(q.insertar.run(g).lastInsertRowid),
    actualizar: (id, g) => (q.actualizar.run({ ...g, id }).changes ? q.obtener.get(id) : null),
    borrar: (id) => {
      q.borrarFacturasDe.run(id);
      return q.borrar.run(id).changes > 0;
    },
    contarFacturas: (gastoId) => q.contarFacturas.get(gastoId).n,
    insertarFactura: (gastoId, f) => Number(q.insertarFactura.run(gastoId, f.mime, f.datos).lastInsertRowid),
    obtenerFactura: (id) => q.obtenerFactura.get(id),
    borrarFactura: (id) => q.borrarFactura.run(id).changes > 0,
    guardarTasa: (fecha, valor) => q.guardarTasa.run(fecha, valor),
    ultimaTasa: () => q.ultimaTasa.get(),
    tasaEnFecha: (fecha) => q.tasaEnFecha.get(fecha),
    // Vista del almacén para la tasa del euro (misma interfaz que la del dólar).
    euro: {
      guardarTasa: (fecha, valor) => q.guardarTasaEur.run(fecha, valor),
      ultimaTasa: () => q.ultimaTasaEur.get(),
      tasaEnFecha: () => null,
    },
    cerrar: () => db.close(),
  };
}
