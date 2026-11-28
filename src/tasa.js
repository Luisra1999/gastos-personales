// Tasa oficial del BCV.
// El BCV no publica una API oficial; usamos DolarApi (ve.dolarapi.com), que toma el valor publicado por el BCV.
// La tasa se guarda en la base de datos para tener historial y un respaldo si la API falla.

const CACHE_MS = 30 * 60 * 1000; // 30 minutos

export function crearServicioTasa(store, { url, fetchFn = fetch, ahora = () => Date.now() } = {}) {
  let cache = null; // { valor, fecha, ts }

  async function consultarApi() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetchFn(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const valor = Number(data.promedio ?? data.venta ?? data.compra);
      if (!(valor > 0)) throw new Error('Respuesta sin tasa válida');
      const fecha = String(data.fechaActualizacion || new Date(ahora()).toISOString()).slice(0, 10);
      return { valor, fecha };
    } finally {
      clearTimeout(timer);
    }
  }

  async function actual() {
    if (cache && ahora() - cache.ts < CACHE_MS) {
      return { tasa: cache.valor, fecha: cache.fecha, fuente: 'BCV (vía DolarApi)', respaldo: false };
    }
    try {
      const { valor, fecha } = await consultarApi();
      store.guardarTasa(fecha, valor);
      cache = { valor, fecha, ts: ahora() };
      return { tasa: valor, fecha, fuente: 'BCV (vía DolarApi)', respaldo: false };
    } catch (err) {
      const ultima = store.ultimaTasa();
      if (ultima) {
        return { tasa: ultima.valor, fecha: ultima.fecha, fuente: 'Última tasa guardada', respaldo: true, error: err.message };
      }
      return { tasa: null, fecha: null, fuente: null, respaldo: true, error: err.message };
    }
  }

  // Tasa para un gasto en una fecha dada: si es hoy usa la actual; si es pasada, la guardada más cercana anterior.
  async function paraFecha(fecha, hoy) {
    if (fecha >= hoy) return (await actual()).tasa;
    const guardada = store.tasaEnFecha(fecha);
    if (guardada) return guardada.valor;
    return (await actual()).tasa;
  }

  return { actual, paraFecha };
}
