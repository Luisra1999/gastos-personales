import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { SCHEMA, MIGRACIONES, esErrorColumnaDuplicada, adjuntarFacturas, SQL_METAS, SQL_APORTES, SQL_TRADING, marcarTrading, SQL_PRESUPUESTOS, SQL_AJUSTES, leerAjustes } from './logic.js';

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
    ajustes: db.prepare(SQL_AJUSTES),
    guardarAjuste: db.prepare(`INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`),
    borrarAjuste: db.prepare('DELETE FROM ajustes WHERE clave = ?'),
    presupuestos: db.prepare(SQL_PRESUPUESTOS),
    guardarPresupuesto: db.prepare(`INSERT INTO presupuestos (categoria, limite_usd) VALUES (:categoria, :limite_usd)
      ON CONFLICT(categoria) DO UPDATE SET limite_usd = excluded.limite_usd`),
    borrarPresupuesto: db.prepare('DELETE FROM presupuestos WHERE categoria = ?'),
    metas: db.prepare(SQL_METAS),
    aportes: db.prepare(SQL_APORTES),
    meta: db.prepare(`SELECT m.*, COALESCE((SELECT SUM(monto_usd) FROM aportes WHERE meta_id = m.id), 0) AS ahorrado FROM metas m WHERE m.id = ?`),
    insertarMeta: db.prepare('INSERT INTO metas (nombre, emoji, objetivo_usd, fecha_limite) VALUES (:nombre, :emoji, :objetivo_usd, :fecha_limite)'),
    actualizarMeta: db.prepare('UPDATE metas SET nombre = :nombre, emoji = :emoji, objetivo_usd = :objetivo_usd, fecha_limite = :fecha_limite WHERE id = :id'),
    borrarMeta: db.prepare('DELETE FROM metas WHERE id = ?'),
    borrarAportesDe: db.prepare('DELETE FROM aportes WHERE meta_id = ?'),
    insertarAporte: db.prepare(`INSERT INTO aportes (meta_id, fecha, tipo, moneda, monto, tasa_bcv, monto_usd, nota)
      VALUES (:meta_id, :fecha, :tipo, :moneda, :monto, :tasa_bcv, :monto_usd, :nota)`),
    aporte: db.prepare('SELECT * FROM aportes WHERE id = ?'),
    borrarAporte: db.prepare('DELETE FROM aportes WHERE id = ?'),
    tradingMovs: db.prepare(SQL_TRADING),
    tradingIds: db.prepare('SELECT gasto_id FROM trading_movs WHERE gasto_id IS NOT NULL'),
    tradingMov: db.prepare('SELECT * FROM trading_movs WHERE id = ?'),
    insertarTrading: db.prepare(`INSERT INTO trading_movs (fecha, tipo, moneda, monto, tasa_bcv, monto_usd, nota, gasto_id)
      VALUES (:fecha, :tipo, :moneda, :monto, :tasa_bcv, :monto_usd, :nota, :gasto_id)`),
    borrarTrading: db.prepare('DELETE FROM trading_movs WHERE id = ?'),
    borrarTradingDeGasto: db.prepare('DELETE FROM trading_movs WHERE gasto_id = ?'),
    desvincularTrading: db.prepare('UPDATE trading_movs SET gasto_id = NULL WHERE id = ?'),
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
    listar: (mes) => marcarTrading(adjuntarFacturas(mes ? q.listarMes.all(mes) : q.listar.all(), q.facturasIds.all()), q.tradingIds.all()),
    obtener: (id) => {
      const g = q.obtener.get(id);
      return g ? adjuntarFacturas([g], q.facturasIds.all())[0] : g;
    },
    insertar: (g) => q.obtener.get(q.insertar.run(g).lastInsertRowid),
    actualizar: (id, g) => (q.actualizar.run({ ...g, id }).changes ? q.obtener.get(id) : null),
    borrar: (id) => {
      q.borrarFacturasDe.run(id);
      q.borrarTradingDeGasto.run(id);
      return q.borrar.run(id).changes > 0;
    },
    contarFacturas: (gastoId) => q.contarFacturas.get(gastoId).n,
    ajustes: () => leerAjustes(q.ajustes.all()),
    cambiarAjustes: ({ guardar, borrar }) => {
      for (const [k, v] of Object.entries(guardar)) q.guardarAjuste.run(k, v);
      for (const k of borrar) q.borrarAjuste.run(k);
      return leerAjustes(q.ajustes.all());
    },
    presupuestos: () => q.presupuestos.all(),
    guardarPresupuesto: (p) => { q.guardarPresupuesto.run(p); return p; },
    borrarPresupuesto: (categoria) => q.borrarPresupuesto.run(categoria).changes > 0,
    ahorros: () => ({ metas: q.metas.all(), aportes: q.aportes.all() }),
    meta: (id) => q.meta.get(id),
    insertarMeta: (m) => q.meta.get(q.insertarMeta.run(m).lastInsertRowid),
    actualizarMeta: (id, m) => (q.actualizarMeta.run({ ...m, id }).changes ? q.meta.get(id) : null),
    borrarMeta: (id) => {
      q.borrarAportesDe.run(id);
      return q.borrarMeta.run(id).changes > 0;
    },
    insertarAporte: (a) => q.aporte.get(q.insertarAporte.run(a).lastInsertRowid),
    aporte: (id) => q.aporte.get(id),
    borrarAporte: (id) => q.borrarAporte.run(id).changes > 0,
    tradingMovs: () => q.tradingMovs.all(),
    tradingMov: (id) => q.tradingMov.get(id),
    // Inserta el movimiento de trading y, si es depósito o retiro, su egreso/ingreso personal
    // Convierte un depósito en saldo inicial: quita su egreso personal
    marcarSaldoInicial: (id) => {
      const m = q.tradingMov.get(id);
      if (!m || m.tipo !== 'deposito') return null;
      if (m.gasto_id) {
        q.desvincularTrading.run(id);
        q.borrarFacturasDe.run(m.gasto_id);
        q.borrar.run(m.gasto_id);
      }
      return q.tradingMov.get(id);
    },
    insertarTrading: (m, gasto) => {
      db.exec('BEGIN');
      try {
        const gasto_id = gasto ? Number(q.insertar.run(gasto).lastInsertRowid) : null;
        const { sin_egreso, ...fila } = m;
        void sin_egreso;
        const id = q.insertarTrading.run({ ...fila, gasto_id }).lastInsertRowid;
        db.exec('COMMIT');
        return q.tradingMov.get(id);
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    borrarTrading: (id) => {
      const m = q.tradingMov.get(id);
      if (!m) return false;
      if (m.gasto_id) {
        q.borrarFacturasDe.run(m.gasto_id);
        q.borrar.run(m.gasto_id);
      }
      return q.borrarTrading.run(id).changes > 0;
    },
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
