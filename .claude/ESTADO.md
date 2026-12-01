# Estado del trabajo — PoLa Causa
_Última actualización: 2026-12-01_

## En curso
- Nada a medias. La sesión del 2026-12-01 cerró con todo subido y desplegado en Render (backend y frontend en `43affad`, que incluye el paquete grande `bddb3f8`). Docker local detenido con `docker compose stop` (los datos de prueba se conservan).

## Bloqueos / esperando al usuario
- **Regenerar la `RENDER_API_KEY`**: se pegó en el chat. Crear una nueva en Render → Account Settings → API Keys, borrar la anterior y reemplazar la línea en el `.env` de la raíz (ignorado por git).
- **Auto-deploy de Render no funciona**: la API dice `autoDeploy=yes` en ambos servicios, pero los push a `main` no dispararon nada (seguían en `78119b8` de agosto). Probable integración GitHub↔Render desconectada. Mientras tanto, desplegar por API (ver skill `/subir-y-desplegar`).
- **Cambiar la contraseña del admin en producción**: la del seed está publicada en el README.
- Decisiones pendientes del usuario (ver "Riesgos abiertos").

## Siguientes pasos
1. Al retomar: `docker compose up -d`, `npm run dev`, y probar en producción (https://polacausa-1.onrender.com) login, venta en dos toques y validación de los cierres de caja viejos (quedan "pendientes de validar" y sin detalle).
2. Decidir con el usuario los riesgos abiertos de dinero y aplicarlos.
3. Valorar migraciones versionadas (`migrations/` + `schema_migrations`) en vez de re-ejecutar `schema.sql` en cada arranque.
4. Revisión de seguridad general (objetivo inicial): credenciales públicas del README, permisos de `accounting:limited`, etc.

## Hecho recientemente
- 2026-12-01 — Despliegue por API de Render de backend y frontend, verificados (`/api/health`, bundle nuevo). URLs y Service IDs documentados (`43affad`, `b667dac`).
- 2026-12-01 — Paquete grande (`bddb3f8`): venta en dos toques (tocar producto → Efectivo/Transferencia/Crédito en "Ventas recientes", 1 unidad = 1 venta vía `POST /sales/units`), bloqueo para salir de Ventas con cobros pendientes, orden por tendencia que se reordena solo, "Resumen de mis ventas" del turno.
- 2026-12-01 — Anulaciones: solo admin anula; vendedor solicita con motivo y el admin valida/rechaza (Contabilidad → Anulaciones, tabla `sale_void_requests`). No se anulan ventas de cajas ya cerradas ni créditos pagados.
- 2026-12-01 — Caja por turnos (cada cierre cubre desde el cierre anterior; antes `CURRENT_DATE` en UTC), cierres inmutables con foto completa y validación del admin (Contabilidad → Cierres de caja). Egresos con origen caja/transferencia, pago de créditos con forma de pago, descuentos solo admin, empleados ven solo sus créditos y sí ven el efectivo esperado.
- 2026-12-01 — "Guardar registros" en Panel y en Contabilidad, con historiales separados (`dashboard_closures.scope`) y Resúmenes filtrables. Historial de ventas por usuario (admin).
- 2026-12-01 — `asyncRouter` + manejador de errores: un error de BD ya no tumba el servidor.
- 2026-12-01 — Interfaz: logo nuevo (disco blanco que recorta el fondo del PNG), login con humo y explosión estilo papa bomba (también al mantener presionado el logo del menú), alertas de inventario por color, donut de productos estrella con paleta validada, formulario de producto sin SKU/origen con validaciones, productos sin imagen muestran el logo fijo, login sin credenciales precargadas.

## Decisiones y notas
- **Marca**: PoLa Causa es ahora un mensaje revolucionario, menos enfocado en cerveza; estética de humo/papa bomba. Eyebrow: "Todo sea po'la causa".
- **Render**: backend `srv-da661d0u01pc739b8hl0` (https://polacausa.onrender.com) · frontend `srv-da664crtqb8s739ntb6g` (https://polacausa-1.onrender.com). Desplegar backend primero.
- **Conteo ciego desactivado a pedido del usuario**: el empleado ve el efectivo esperado en caja (riesgo: puede ajustar lo que digita; el descuadre real se detecta al validar).
- **Riesgos abiertos de dinero (sin resolver, pendiente decisión)**: egresos de caja registrados por empleados sin aprobación; crédito de empleados sin tope (`users.employee_credit` no se usa); cambios de stock sin auditoría; pagos de nómina no salen de caja; ¿el empleado debe perder todo el acceso a Contabilidad?
- **Inventario**: no se guarda "cantidad inicial"; las alertas usan el stock mínimo como referencia (rojo ≤50% o agotado, naranja ≤ mínimo, verde ≤1,5× mínimo).
- **Local**: Cloudinary configurado en `server/.env` (cloud `mqzdqrhj`; local y producción comparten cuenta). Usuarios de prueba: `empleado@prueba.local` / `Empleado2026!` (Laura, rol Vendedor) y `vendedor@prueba.local` / `Prueba2026!`. Datos demo generados con un script del scratchpad (12 productos, ~90 ventas).
- La BD (local y Neon) está en UTC: usar siempre `America/Bogota` o ventanas por timestamp, nunca `CURRENT_DATE`.
- El archivo de la app vive casi entero en `client/src/App.tsx` (~3.000 líneas); los archivos mezclan finales de línea CRLF/LF, así que es preferible editar con el editor y no con reemplazos por script.
