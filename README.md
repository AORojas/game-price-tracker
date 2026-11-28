# React + TypeScript + Vite

## Historial de precios

La ficha registra el precio más bajo observado en CheapShark, como máximo una vez por
juego y día. Los datos se empiezan a recopilar después de aplicar las migraciones; no
hay historial anterior disponible. Para crear la tabla nueva, ejecutá
`npm --prefix backend run db:migrate` con la configuración de PostgreSQL del backend.

## Inicio de sesión con Google

1. En Google Cloud Console, crea un cliente OAuth de tipo **Aplicación web**. Agrega
   `http://localhost:5173` como origen autorizado y copia el ID de cliente a
   `GOOGLE_CLIENT_ID` en `backend/.env` y `VITE_GOOGLE_CLIENT_ID` en `frontend/.env`.
   Este flujo verifica un ID token, por lo que no necesita el secreto del cliente.
2. Aplica las migraciones de identidades externas con
   `npm --prefix backend run db:migrate`.

Usa `backend/.env.example` y `frontend/.env.example` como referencia. Las claves
reales deben permanecer en los archivos `.env` locales, que no se versionan.

El backend requiere `CHEAPSHARK_API_URL` en su entorno; la variable contiene la
URL base pública de la API de CheapShark. Configúrala también en el entorno de
despliegue. En GitHub Actions puede guardarse como una variable del repositorio
(`vars.CHEAPSHARK_API_URL`), no como secreto; reserva `secrets` para credenciales
como PostgreSQL y Redis.

Para conexiones externas a PostgreSQL que requieren TLS, configura `DB_SSL=true`
en el entorno del proceso. La validación del certificado permanece habilitada.
En desarrollo local, `DB_SSL=false` (o no definir la variable) mantiene la
conexión sin TLS. Si el backend o el worker de Render usa la URL externa, configura
`DB_SSL=true` también en ese servicio.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## Worker de actualización de ofertas

El catálogo encola un refresh cuando una búsqueda en vivo confirma ofertas de
CheapShark. No se encola desde el proveedor local y se omiten juegos persistidos
durante los últimos 30 minutos. El worker consume esos jobs en un proceso separado.
Para desarrollo, ejecutá `npm --prefix backend run dev:catalog-worker`; para
producción, usá `npm --prefix backend run start:catalog-worker` después de compilar
el backend. El intervalo de consulta se configura con
`CATALOG_WORKER_POLL_INTERVAL_MS` (1.000–60.000 ms, por defecto 5.000 ms). Un
advisory lock de PostgreSQL evita que se ejecuten dos workers de catálogo a la vez.
