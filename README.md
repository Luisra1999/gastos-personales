# 💸 Gastos BCV

App personal para registrar tus gastos en **dólares o bolívares** con la **tasa oficial del BCV** del día.

- Registra cada gasto con descripción, monto, moneda, categoría, método de pago y fecha.
- Convierte automáticamente a USD y Bs con la tasa BCV vigente (y guarda la tasa usada en cada gasto).
- Totales de hoy y del mes, gráfico por categoría y filtro por mes.
- Editar, borrar y exportar a CSV (se abre en Excel).
- Protección con contraseña para publicarla en internet.
- Se puede instalar en el teléfono como app (PWA).
- **Sin dependencias**: usa solo Node.js (servidor HTTP y SQLite integrados). No hace falta `npm install`.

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

## Publicarla en internet

Para usarla desde tu teléfono y tu PC con los mismos datos, súbela a un servicio que tenga **disco persistente**, porque la base de datos es un archivo SQLite.

### Railway (recomendado)

1. Entra a [railway.com](https://railway.com) con tu cuenta de GitHub → **New Project → Deploy from GitHub repo** → elige `gastos-personales`. Detecta el `Dockerfile` solo.
2. En el servicio: **Settings → Volumes → Add Volume** con mount path `/app/data`.
3. En **Variables** agrega `APP_PASSWORD` (tu contraseña) y `SESSION_SECRET` (un texto largo aleatorio).
4. En **Settings → Networking → Generate Domain** obtienes tu enlace.

Funciona igual en cualquier servicio con Docker y volúmenes: Fly.io, un VPS, etc. **No uses** servicios sin disco persistente (como el plan gratis de Render), porque se borrarían tus gastos en cada reinicio.

### Respaldos

Tus datos están en `data/gastos.db`. Copia ese archivo para respaldarlos, o usa **Exportar CSV** desde la app.

## Estructura

```
server.js          Arranque del servidor y configuración
src/app.js         Rutas de la API y archivos estáticos
src/db.js          Base de datos SQLite
src/tasa.js        Consulta y caché de la tasa BCV
src/auth.js        Login con contraseña (cookie firmada)
public/            Interfaz web (HTML, CSS, JS)
test/              Tests con node:test
```

## API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/tasa` | Tasa BCV actual |
| GET | `/api/gastos?mes=AAAA-MM` | Lista de gastos (todos o de un mes) |
| POST | `/api/gastos` | Crear gasto |
| PUT | `/api/gastos/:id` | Editar gasto |
| DELETE | `/api/gastos/:id` | Borrar gasto |
| GET | `/api/gastos.csv?mes=AAAA-MM` | Exportar CSV |

Ejemplo para crear un gasto:

```json
{ "descripcion": "Almuerzo", "monto": 12, "moneda": "USD", "categoria": "Comida", "metodo_pago": "Efectivo", "fecha": "2026-11-28" }
```
