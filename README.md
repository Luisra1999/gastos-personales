# 💸 Mis Finanzas BCV

App personal para registrar tus **ingresos y egresos** en **dólares o bolívares** con la **tasa oficial del BCV** (dólar y euro) del día.

- Registra **ingresos y egresos**, cada uno con sus propias categorías, monto, moneda, método de pago y fecha.
- **Balance del mes**: cuánto entró, cuánto salió y cuánto te queda.
- **Calendario de gastos** por día (más intenso = más gasto), con totales por semana; toca un día para ver el detalle.
- **¿En qué se va tu dinero?**: gráfico de egresos por categoría, del mes o del día elegido.
- **Ingresos vs egresos** de los últimos 6 meses.
- **Fotos de facturas**: adjunta fotos (se comprimen en el teléfono) y míralas desde la lista.
- Tasa oficial del **dólar y del euro** del BCV.
- **Vista Pareto 80/20**: qué pocas categorías o gastos se llevan el 80% de tu dinero (sin contar diezmos y ofrendas).
- **Cuenta de trading**: los depósitos cuentan como egreso y los retiros como ingreso; ganancias y pérdidas solo mueven el saldo de la cuenta. Saldo, resultado acumulado y del mes, % recuperado y gráfico de evolución.
- **Presupuestos**: límite mensual por categoría o total, vista por mes o quincena (1–15 / 16–fin), cuánto te queda por día y aviso al registrar un gasto que se acerca o pasa del límite.
- **Meta mensual de ahorro con logros**: cuánto te debe quedar a favor cada mes (se mide solo con el balance del mes), medalla por cada mes cumplido, racha de meses seguidos e insignias.
- **Ahorros**: metas con barra de progreso, aportes y retiros en $ o Bs., y cuánto apartar al mes para llegar a tiempo.
- **Palabra del día**: versículos sobre la buena administración del dinero (Reina-Valera 1909) y recordatorio del diezmo del mes.
- Convierte automáticamente a USD y Bs con la tasa BCV vigente (y guarda la tasa usada en cada gasto).
- Editar, borrar y exportar a CSV (se abre en Excel).
- Protección con contraseña para publicarla en internet.
- Se puede instalar en el teléfono como app (PWA).
- **Sin dependencias**: usa solo Node.js (servidor HTTP y SQLite integrados). No hace falta `npm install`.
- **Hosting gratis** en Cloudflare Workers + D1.

## Requisitos

- [Node.js](https://nodejs.org) **22.13 o superior** (recomendado: la versión LTS más reciente).

Comprueba tu versión con:

```bash
node -v
```

## Ejecutar en tu PC

```bash
git clone https://github.com/Luisra1999/gastos-personales.git
cd gastos-personales
npm start
```

Abre <http://localhost:3000>.

En VS Code también puedes ir a **Ejecutar y depurar** (Ctrl+Shift+D) y elegir **"Iniciar Gastos BCV"**. Se reinicia solo cada vez que guardas un archivo.

### Configuración (opcional)

Copia `.env.example` como `.env` y ajusta los valores:

| Variable | Para qué sirve | Valor por defecto |
|---|---|---|
| `PORT` | Puerto del servidor | `3000` |
| `APP_PASSWORD` | Contraseña para entrar. **Obligatoria si la publicas en internet.** | vacía (sin login) |
| `SESSION_SECRET` | Clave para firmar la sesión | se deriva de la contraseña |
| `DB_PATH` | Archivo de la base de datos | `./data/gastos.db` |
| `BCV_API_URL` | API de la tasa BCV | `https://ve.dolarapi.com/v1/dolares/oficial` |
| `TZ_APP` | Zona horaria para calcular "hoy" | `America/Caracas` |

## Tests

```bash
npm test
```

## ¿De dónde sale la tasa?

El BCV no publica una API oficial. La app usa [DolarApi](https://dolarapi.com) (`ve.dolarapi.com`), que toma la tasa publicada por el BCV. La tasa se consulta como máximo cada 30 minutos y se guarda en la base de datos. Si la API falla, la app usa la última tasa guardada y te avisa.

Para gastos con fecha pasada se usa la tasa guardada más cercana a esa fecha. Si no hay ninguna, se usa la actual.

## Publicarla en internet (gratis con Cloudflare)

La app incluye una versión para **Cloudflare Workers + D1** (`src/worker.js`), que se aloja gratis: la página no se duerme y no pide tarjeta. La base de datos D1 es SQLite, igual que la versión local.

1. Crea una cuenta gratis en [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
2. **Storage & Databases → D1 → Create database** con el nombre `gastos`. Copia su **Database ID** y pégalo en `wrangler.toml` (en `database_id`).
3. **Workers & Pages → Create → Import a repository** y elige este repositorio. Cloudflare usa `wrangler.toml` para desplegarlo.
4. En el Worker: **Settings → Variables and Secrets → Add** un secreto `APP_PASSWORD` con tu contraseña (y opcionalmente `SESSION_SECRET`).

Cada vez que subas cambios a `main`, Cloudflare vuelve a publicar la app sola. Las tablas se crean automáticamente la primera vez que se usa.

### Alternativa: servidor propio (Docker)

El `Dockerfile` sirve para cualquier servicio con Docker y disco persistente (Railway, Fly.io, un VPS). Monta un volumen en `/app/data` para no perder los datos.

### Respaldos

Usa **Exportar CSV** desde la app. En la versión local, tus datos están en `data/gastos.db`; en Cloudflare, D1 guarda copias automáticas de los últimos 7 días (Time Travel).

## Estructura

```
server.js          Servidor local (Node.js)
src/worker.js      Versión para Cloudflare Workers + D1
src/logic.js       Lógica compartida (validación, conversión, CSV)
src/app.js         Rutas de la API para el servidor local
src/db.js          Base de datos SQLite
src/tasa.js        Consulta y caché de la tasa BCV
src/auth.js        Login con contraseña (cookie firmada)
public/            Interfaz web (HTML, CSS, JS)
test/              Tests con node:test
```

## API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/tasa` | Tasas BCV actuales (dólar y euro) |
| GET | `/api/gastos?mes=AAAA-MM` | Lista de gastos (todos o de un mes) |
| POST | `/api/gastos` | Crear gasto |
| PUT | `/api/gastos/:id` | Editar gasto |
| DELETE | `/api/gastos/:id` | Borrar gasto |
| GET | `/api/gastos.csv?mes=AAAA-MM` | Exportar CSV |
| POST | `/api/gastos/:id/facturas` | Subir foto de factura (`{ mime, datos }` en base64) |
| GET / DELETE | `/api/facturas/:id` | Ver o borrar una foto |
| GET/PUT | `/api/ajustes` | Meta mensual de ahorro (`ahorro_mensual_usd`; 0 la quita) |
| GET | `/api/presupuestos` | Límites mensuales por categoría |
| PUT | `/api/presupuestos` | Crea o cambia un límite (`categoria`, `limite_usd`) |
| DELETE | `/api/presupuestos/:categoria` | Quita un límite |
| GET | `/api/ahorros` | Metas de ahorro y sus movimientos |
| POST / PUT / DELETE | `/api/metas` · `/api/metas/:id` | Crear, editar o borrar una meta |
| POST | `/api/metas/:id/aportes` | Aportar o retirar (`tipo`: `aporte` o `retiro`) |
| DELETE | `/api/aportes/:id` | Borrar un movimiento de ahorro |
| GET / POST | `/api/trading` | Movimientos de la cuenta de trading (`tipo`: `deposito`, `retiro`, `ganancia`, `perdida`) |
| DELETE | `/api/trading/:id` | Borrar un movimiento de trading (y su egreso/ingreso vinculado) |

Ejemplo para crear un gasto:

```json
{ "tipo": "egreso", "descripcion": "Almuerzo", "monto": 12, "moneda": "USD", "categoria": "Comida", "metodo_pago": "Efectivo", "fecha": "2026-11-28" }
```
