# PoLa Causa — contexto para Claude

Software monolito de ventas e inventario para una tienda de cervezas. Idioma del equipo: **español**.

## Stack
- `client/`: React 18 + TypeScript + Vite. La URL de la API viene de `VITE_API_URL` (`client/src/api.ts`).
- `server/`: Node + Express + TypeScript (`tsx` en dev, `tsc` → `dist/` en build). Auth con JWT + bcrypt, validación con zod.
- Base de datos: PostgreSQL. **Producción = Neon Postgres**. Local = Docker (`docker-compose.yml`, puerto `55432`).
- Imágenes de productos: **Cloudinary** (`server/src/services/images.ts`).
- Hosting: **Render**, desde el repo de GitHub `ElRoster/PoLaCausa`, rama `main`, con **dos servicios separados**:
  - **Backend** (web service, `server/`: `npm run build` → `npm start`). Al arrancar aplica `schema.sql` sobre Neon.
  - **Frontend** (`client/`: `npm run build` → `client/dist`). `VITE_API_URL` se fija **al compilar**: si cambia la URL del backend hay que redesplegar el front.
  - **Ninguno tiene auto-deploy**: el push a `main` no publica nada. Cada servicio se despliega **a mano** en Render (Manual Deploy → *Deploy latest commit*), o con su *Deploy Hook* si está configurado (ver la skill `/subir-y-desplegar`).
  - Orden: primero el **backend** (aplica el esquema y expone los endpoints nuevos), luego el **frontend**.
- Monorepo con npm workspaces: `npm run dev`, `npm run build`, `npm run db:migrate`, `npm run db:seed` desde la raíz.

## Base de datos
- El esquema vive en `server/src/db/schema.sql` y es **idempotente** (`CREATE ... IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`).
- **El server ejecuta `schema.sql` al arrancar** (`ensureDatabaseSchema` en `server/src/index.ts`). Por tanto, cada deploy en Render aplica el esquema a Neon. Cualquier cambio en `schema.sql` debe seguir siendo idempotente y seguro de re-ejecutar.
- `seed.ts` crea roles, admin inicial y categorías.
- Configuración en `server/.env` (nunca se sube a git; ver `server/.env.example`).

## Flujo de trabajo autorizado
El dueño del proyecto autorizó de forma permanente (2026-12-01) a Claude a:
- Hacer commits y **push a GitHub** de los cambios que hagamos.
- **Desplegar en Render** el backend y el frontend (son despliegues manuales e independientes; el push a `main` no despliega).
- Hacer cambios en la **base de datos Neon** y en **Cloudinary**.

Para cerrar cada cambio usa la skill `/subir-y-desplegar` (`.claude/skills/subir-y-desplegar/SKILL.md`).

Límites que se mantienen aunque haya autorización:
- Operaciones destructivas sobre datos de producción (`DROP`, `TRUNCATE`, `DELETE`/`UPDATE` masivos, borrar imágenes de Cloudinary) → **confirmar antes** y crear un branch/backup de Neon primero.
- Nunca subir secretos (`.env`, claves de Cloudinary, `DATABASE_URL`, `JWT_SECRET`) al repo.
- Antes de hacer push, verificar que `npm run build` compila.

## Contexto entre sesiones
- **Al empezar cada sesión, lee `.claude/ESTADO.md`** (lo último que se trabajó, bloqueos y siguientes pasos).
- Al terminar una tarea o antes de cerrar/reiniciar, actualízalo con la skill `/contexto`.

## Exploración de código
- El proyecto tiene CodeGraph (`.codegraph/`). Prefiere sus herramientas MCP para buscar símbolos, llamadas y dependencias antes de leer archivos completos, para ahorrar tokens.
