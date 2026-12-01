# Estado del trabajo — PoLa Causa
_Última actualización: 2026-12-01 (tarde)_

## En curso
- 2026-12-01 — Paquete de cambios SUBIDO a main (ver git log): logo nuevo con animacion al mantener presionado, venta con un toque (+ deshacer 10 min), orden por tendencia, historial de ventas por usuario y Resumenes en Contabilidad (solo admin), boton "Guardar registros" en el Panel (tabla dashboard_closures), formulario de producto sin SKU/origen con validaciones.
- Ajustes: logo en disco blanco recortado (sin alterar el PNG); anulacion de ventas solo admin, el vendedor solicita con motivo y el admin valida/rechaza en Contabilidad → Anulaciones (tabla sale_void_requests con foto de la venta).
- Revision de dinero (2026-12-01): caja por turnos (cada cierre cubre desde el cierre anterior; antes usaba CURRENT_DATE en UTC), cierres inmutables con foto completa, validacion de cierres por admin (Contabilidad → Cierres de caja), conteo ciego para empleados, egresos con origen caja/transferencia, pago de creditos con forma de pago, descuentos solo admin, no anular ventas de cajas cerradas, asyncRouter + manejador de errores (antes un error de BD tumbaba el server). Prueba: scratchpad/test-cash.mjs (19/19 OK).
- Cambios posteriores (2026-12-01): ventas con pedido + botones de pago (Efectivo/Transferencia/Credito empleado); tendencia se reordena tras cada venta y cada 60s; resumen "mis ventas del turno" (/sales/mine/summary); empleados ven solo sus creditos y SI ven el efectivo esperado en caja (el usuario pidio quitar el conteo ciego).
- Ultimos ajustes: Guardar registros tambien en Contabilidad (dashboard_closures.scope), alertas de inventario por color, donut de productos estrella, login con humo y explosion estilo papa bomba (marca con mensaje revolucionario, menos enfocada en cerveza), productos sin imagen muestran el logo fijo, login sin credenciales precargadas.
- Riesgos abiertos (no resueltos, para decidir): egresos de caja de empleados sin aprobacion; credito de empleados sin tope (users.employee_credit no se usa); cambios de stock sin auditoria; pagos de nomina no salen de caja.
- En produccion, los cierres viejos quedaran como "pendiente de validar" y sin detalle.
- Datos de prueba locales (generados 2026-12-01 con scratchpad/seed-demo.mjs): 4 categorias, 12 productos, ~90 ventas repartidas en 14 dias, 4 egresos, 1 anulacion pendiente. Usuarios: empleado@prueba.local / Empleado2026! (Laura Empleada, rol Vendedor) y vendedor@prueba.local / Prueba2026!.
- Pendiente de decidir: si TODO el modulo de Contabilidad pasa a ser solo admin (hoy el vendedor aun ve caja diaria/egresos).

## Render (dos servicios, ambos con despliegue MANUAL)
- Backend: `srv-da661d0u01pc739b8hl0` (https://polacausa.onrender.com, /api/health) · Frontend: `srv-da664crtqb8s739ntb6g` (https://polacausa-1.onrender.com).
- Orden: backend primero (aplica schema.sql en Neon), luego frontend. El push a main NO despliega.
- 2026-12-01: ambos desplegados por API en 43affad (incluye bddb3f8) y verificados. Antes estaban en 78119b8 (agosto). La API dice autoDeploy=yes pero los push no dispararon nada: revisar conexion GitHub-Render.
- La RENDER_API_KEY se pego en el chat: pendiente que el usuario la regenere.
- Para que Claude despliegue solo: `RENDER_API_KEY` en `.env` de la raiz (ignorado por git).

## Bloqueos / esperando al usuario
- Pendiente de recibir: si se quiere comparar contra producción, `NEON_DATABASE_URL` en `server/.env` (no por el chat).

## Siguientes pasos
1. `docker compose up -d` → `npm run db:migrate` → `npm run db:seed`; verificar la conexión del server con `/api/health`.
2. Dar al usuario los datos de conexión para pgAdmin (localhost:55432, base `polacausa`).
3. Opcional: comparar el esquema real de Neon con `server/src/db/schema.sql`.
4. Valorar un sistema de migraciones versionado (`migrations/` + tabla `schema_migrations`) en lugar de re-ejecutar `schema.sql` al arrancar.
5. Revisión de seguridad y optimizaciones (objetivo principal del usuario).

## Hecho recientemente
- 2026-12-01 — Docker + Postgres local funcionando; Cloudinary configurado en server/.env local (cloud mqzdqrhj, ping OK).
- 2026-12-01 — Creado `server/.env` local (valores de `.env.example` + `JWT_SECRET` aleatorio; Cloudinary vacío). `npm run build` compila OK.
- 2026-12-01 — CLAUDE.md, skill `/subir-y-desplegar` y CodeGraph (MCP + índice local) (commit 0d210b9).
- 2026-12-01 — Skill `/contexto` y este archivo de estado.

## Decisiones y notas
- Producción: Render + Neon + Cloudinary. Autorización permanente para push/deploy/cambios en la base (ver CLAUDE.md).
- El server ejecuta `schema.sql` en cada arranque → cada deploy aplica el esquema sobre Neon.
- Primeras credenciales de seed (admin@polacausa.com / contraseña en README) son públicas en el repo: cambiarlas en producción es parte de la revisión de seguridad.
- CodeGraph envía telemetría anónima; se puede desactivar con `codegraph telemetry off`.
