# Estado del trabajo — PoLa Causa
_Última actualización: 2026-12-01_

## En curso
- Conectar la base de datos local (Postgres en Docker) para empezar las optimizaciones y los cambios de seguridad.

## Bloqueos / esperando al usuario
- **Reiniciar Windows de verdad (Inicio → Reiniciar, no "Apagar").** El 2026-12-01 el usuario creyó haber reiniciado, pero `LastBootUpTime` seguía en 2026-11-30 10:42 (probablemente "Apagar" con inicio rápido, que no aplica características nuevas). WSL2 sigue diciendo "virtualización no habilitada". Si tras un reinicio real persiste, activar SVM (AMD-V) en la BIOS/UEFI (CPU Ryzen 7 7735HS).
- Después del reinicio: abrir Docker Desktop hasta ver "Engine running" y reabrir Claude Code (también activa el MCP de CodeGraph).
- Pendiente de recibir: la URL de la API en Render (para verificar deploys) y, si se quiere comparar contra producción, `NEON_DATABASE_URL` en `server/.env` (no por el chat).

## Siguientes pasos
1. `docker compose up -d` → `npm run db:migrate` → `npm run db:seed`; verificar la conexión del server con `/api/health`.
2. Dar al usuario los datos de conexión para pgAdmin (localhost:55432, base `polacausa`).
3. Opcional: comparar el esquema real de Neon con `server/src/db/schema.sql`.
4. Valorar un sistema de migraciones versionado (`migrations/` + tabla `schema_migrations`) en lugar de re-ejecutar `schema.sql` al arrancar.
5. Revisión de seguridad y optimizaciones (objetivo principal del usuario).

## Hecho recientemente
- 2026-12-01 — Creado `server/.env` local (valores de `.env.example` + `JWT_SECRET` aleatorio; Cloudinary vacío). `npm run build` compila OK.
- 2026-12-01 — CLAUDE.md, skill `/subir-y-desplegar` y CodeGraph (MCP + índice local) (commit 0d210b9).
- 2026-12-01 — Skill `/contexto` y este archivo de estado.

## Decisiones y notas
- Producción: Render + Neon + Cloudinary. Autorización permanente para push/deploy/cambios en la base (ver CLAUDE.md).
- El server ejecuta `schema.sql` en cada arranque → cada deploy aplica el esquema sobre Neon.
- Primeras credenciales de seed (admin@polacausa.com / contraseña en README) son públicas en el repo: cambiarlas en producción es parte de la revisión de seguridad.
- CodeGraph envía telemetría anónima; se puede desactivar con `codegraph telemetry off`.
