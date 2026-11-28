import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { abrirDb } from './src/db.js';
import { crearServicioTasa } from './src/tasa.js';
import { crearAuth } from './src/auth.js';
import { crearApp } from './src/app.js';
import { URL_TASA, URL_TASA_EUR } from './src/logic.js';

const raiz = dirname(fileURLToPath(import.meta.url));

// Carga .env si existe (sin dependencias).
const envPath = join(raiz, '.env');
if (existsSync(envPath)) {
  for (const linea of readFileSync(envPath, 'utf8').split('\n')) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || join(raiz, 'data', 'gastos.db');

const store = abrirDb(DB_PATH);
const tasas = crearServicioTasa(store, { url: process.env.BCV_API_URL || URL_TASA });
const tasasEur = crearServicioTasa(store.euro, { url: process.env.BCV_API_URL_EUR || URL_TASA_EUR });
const auth = crearAuth({ password: process.env.APP_PASSWORD, secret: process.env.SESSION_SECRET });

const server = crearApp({
  store,
  tasas,
  tasasEur,
  auth,
  publicDir: join(raiz, 'public'),
  zona: process.env.TZ_APP || 'America/Caracas',
  cookieSegura: process.env.NODE_ENV === 'production',
});

server.listen(PORT, () => {
  console.log(`💸 Gastos BCV corriendo en http://localhost:${PORT}`);
  console.log(`   Base de datos: ${DB_PATH}`);
  if (!auth.activa) console.log('   ⚠️  Sin contraseña. Define APP_PASSWORD en .env antes de publicarla en internet.');
});

for (const senal of ['SIGINT', 'SIGTERM']) {
  process.on(senal, () => {
    server.close(() => {
      store.cerrar();
      process.exit(0);
    });
  });
}
