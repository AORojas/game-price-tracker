# GamePriceTracker

Aplicación web para descubrir videojuegos, consultar ofertas de distintas tiendas y
seguir la evolución de sus precios. El catálogo y las ofertas se guardan en
PostgreSQL; Redis se utiliza para caché y CheapShark como fuente de ofertas.

**Autor:** Adrián Orrego Rojas

## Funcionalidades

- Explorar juegos populares y recientes, buscar títulos y filtrar el catálogo.
- Consultar detalles, ofertas disponibles e historial de precios.
- Iniciar sesión y guardar actividad y juegos en la cuenta.
- Actualizar el catálogo y las ofertas mediante jobs procesados en segundo plano.

## Tecnologías

| Área | Tecnologías |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, React Router |
| Backend | Node.js 22, TypeScript, Express 5 |
| Persistencia y caché | PostgreSQL, Redis |
| Ofertas | CheapShark API |
| Metadatos de juegos | IGDB (predeterminado), RAWG, Steam o proveedor local |
| Identidad y correo | Google Identity Services opcional; Brevo o Resend para correo |

## Estructura del proyecto

```text
game-price-tracker/
├── backend/
│   ├── src/
│   │   ├── config/       # Configuración de PostgreSQL, Redis y proveedores
│   │   ├── controllers/  # Controladores HTTP
│   │   ├── jobs/         # Tareas programadas, como la revisión de alertas
│   │   ├── middleware/   # Middleware de autenticación
│   │   ├── routes/       # Rutas de la API
│   │   ├── scripts/      # Migraciones e ingesta manual
│   │   ├── services/     # Catálogo, ofertas, usuarios y proveedores
│   │   ├── types/        # Tipos compartidos del backend
│   │   ├── app.ts        # Creación de la aplicación Express
│   │   ├── catalogWorker.ts
│   │   └── server.ts     # Inicio de la API
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/   # Componentes reutilizables
│   │   ├── context/      # Contextos de sesión, tema y notificaciones
│   │   ├── data/         # Datos locales de presentación
│   │   ├── hooks/        # Hooks de interfaz
│   │   ├── pages/        # Home, explorar, detalle, perfil y autenticación
│   │   ├── services/     # Comunicación con la API y servicios auxiliares
│   │   └── utils/        # Formateadores y utilidades
│   ├── .env.example
│   └── package.json
└── docs/                 # Documentación del proyecto
```

## Requisitos

- Node.js 22.x y npm.
- PostgreSQL y Redis accesibles desde el backend.
- Una clave del proveedor de metadatos seleccionado. Por defecto es IGDB y requiere
  credenciales de Twitch/IGDB.
- Acceso a CheapShark; `CHEAPSHARK_API_URL` es obligatorio.

RAWG y Steam pueden configurarse como proveedores alternativos. `local` usa datos
incluidos para demostraciones sin proveedor externo, pero no puede utilizarse para
sembrar el catálogo de producción.

## Configuración y ejecución local

Instala las dependencias y crea los archivos de entorno a partir de las plantillas:

```bash
cd backend
npm ci
cp .env.example .env
```

En otra terminal, desde la raíz del proyecto:

```bash
cd frontend
npm ci
cp .env.example .env
```

Completa `backend/.env` con las credenciales locales de PostgreSQL, el proveedor de
metadatos y los servicios que vayas a utilizar. Como mínimo, configura:

- `CHEAPSHARK_API_URL`, `DB_HOST`, `DB_PORT`, `DB_NAME` y `DB_USER`.
- `DB_PASSWORD` si la base de datos lo requiere. Para PostgreSQL local, usa
  `DB_SSL=false`; Redis local puede usar el valor predeterminado
  `redis://localhost:6379`.
- Para Neon, configura `DB_SSL=true`, conserva en `DB_HOST` el endpoint `-pooler`
  para la aplicación y define `DB_MIGRATION_HOST` con el endpoint directo (sin
  `-pooler`) para ejecutar migraciones. En local, puedes dejar
  `DB_MIGRATION_HOST` sin configurar.
- `GAME_METADATA_PROVIDER` y las credenciales correspondientes: `IGDB_CLIENT_ID` /
  `IGDB_CLIENT_SECRET`, `RAWG_API_KEY` o, cuando aplique, `STEAMGRIDDB_API_KEY`.

En `frontend/.env`, configura `VITE_GOOGLE_CLIENT_ID` si deseas habilitar el inicio
de sesión con Google. Registra `http://localhost:5173` como origen autorizado en
Google Cloud Console. El backend valida el ID token, por lo que este flujo no
requiere un secreto OAuth en el frontend.

Aplica las migraciones desde `backend/`:

```bash
npm run db:migrate
```

Inicia la API y el frontend en terminales separadas:

```bash
# Terminal 1
cd backend
npm run dev
```

```bash
# Terminal 2
cd frontend
npm run dev
```

Abre la URL que muestra Vite (normalmente `http://localhost:5173`). En desarrollo,
Vite reenvía las solicitudes `/api` al backend; el puerto del backend se configura
con `PORT` y su valor predeterminado es `3000`. El endpoint de comprobación de salud
es `http://localhost:3000/health`.

## Compilación y comprobaciones

Ejecuta estos comandos desde la carpeta correspondiente:

```bash
# backend/
npm run build
```

```bash
# frontend/
npm run lint
npm run build
```

## Jobs y worker del catálogo

Un **job** es un trabajo persistido en la tabla `jobs` de PostgreSQL que representa
una actualización de ofertas. El **worker** es un proceso separado que reclama
trabajos pendientes, consulta CheapShark y guarda en PostgreSQL los datos obtenidos.
La cola permite que la búsqueda responda sin esperar a completar toda la ingesta.

No cada búsqueda genera un job: las actualizaciones recientes se omiten durante
30 minutos. El worker consulta la cola cada 5 segundos por defecto y procesa los
trabajos disponibles. PostgreSQL coordina la reclamación de jobs y un advisory lock
evita que dos workers del catálogo trabajen simultáneamente.

Para desarrollo local, inicia el worker en otra terminal desde `backend/`:

```bash
npm run dev:catalog-worker
```

Para que un worker ejecutado localmente escriba **directamente en la base de
producción**, crea `backend/.env.production` a partir de la plantilla y configura
allí las credenciales de producción. Ese archivo está ignorado por Git: no lo
versiones ni compartas sus valores. Compila y arranca el worker así:

```bash
npm run build
DOTENV_CONFIG_PATH=.env.production npm run start:catalog-worker
```

El worker se conecta a la base indicada por ese entorno; no copia datos desde una
base local. Cuando completa un job, los registros quedan en PostgreSQL y la API de
producción puede consultarlos al usar esa misma base. La conexión también requiere
Redis.

Para sembrar una base de catálogo vacía con hasta 50 juegos populares del proveedor
configurado, primero revisa la selección sin encolar trabajos:

```bash
npm run ingest:daily -- --dry-run
```

Si la selección es correcta, ejecuta la ingesta:

```bash
npm run ingest:daily
```

La ingesta diaria rechaza una tabla `games` parcialmente poblada para evitar
reemplazar o mezclar el catálogo de forma accidental.

### Estados y fallos de los jobs

- `pending`: está en cola o espera un reintento; por ejemplo, tras un timeout
  temporal del proveedor.
- `running`: un worker lo está procesando.
- `completed`: el juego y las ofertas procesadas se guardaron correctamente.
- `failed`: el trabajo no pudo completarse, por ejemplo, porque CheapShark no
  devolvió una coincidencia inequívoca para el juego.

Los timeouts reintentables pueden dejar un job en `pending`; no garantizan que la
oferta aparezca inmediatamente. Si no hay una coincidencia clara con CheapShark,
el sistema evita asociar ofertas de otro juego. Sin un worker activo, los jobs
pendientes no se procesan hasta que vuelva a estar activo un worker conectado a esa
misma base de datos.

## API

La API Express expone las rutas bajo estos prefijos:

- `/api/games`
- `/api/auth`
- `/api/exchange-rates`
- `/api/user-activity`

La aplicación de frontend incluye Home, explorar, ficha de juego, mi lista, perfil
y pantallas de autenticación.

## Datos y limitaciones conocidas

- PostgreSQL es el almacenamiento duradero; Redis se utiliza para caché y no
  sustituye a la base de datos.
- El historial de precios empieza a registrarse después de aplicar las migraciones.
  No se importan precios históricos anteriores. Se conserva como máximo una
  observación del precio más bajo por juego y día.
- La disponibilidad y rapidez de los resultados externos depende de CheapShark y
  del proveedor de metadatos. Los timeouts pueden retrasar la actualización; las
  búsquedas pueden seguir mostrando datos guardados previamente.
- Las ofertas se consideran desactualizadas después de 12 horas; la actualización
  se solicita mediante la cola en lugar de bloquear la respuesta de catálogo.
- La ingesta inicial es deliberadamente limitada a juegos populares consultados;
  no descarga el catálogo completo de un proveedor externo.
- Google OAuth y el envío de correo requieren configuración adicional. El correo
  admite Brevo o Resend mediante variables del backend.

## PostgreSQL externo y TLS

Para una base externa, configura `DB_SSL=true`. La conexión conserva la validación
del certificado (`rejectUnauthorized: true`); `DB_HOST` debe contener el hostname
DNS externo completo del proveedor, no una IP ni un hostname interno. En Render,
incluye el prefijo `dpg-` que forma parte del hostname. El cliente PostgreSQL usa
ese hostname para SNI.

Usa `DB_SSL=false` para una instancia local sin TLS. No desactives la validación
del certificado para ocultar errores de conexión. Mantén las contraseñas y claves
API únicamente en archivos `.env` locales o en el gestor de secretos del entorno de
despliegue; no las agregues al repositorio.
