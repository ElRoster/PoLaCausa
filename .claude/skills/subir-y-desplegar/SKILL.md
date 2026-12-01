---
name: subir-y-desplegar
description: Cierra un cambio de PoLa Causa - verifica el build, hace commit y push a GitHub (main) y despliega por separado el backend y el frontend en Render (ambos manuales; el backend aplica schema.sql sobre Neon), comprobando que los dos quedaron sanos. Úsala cuando el usuario diga "sube los cambios", "despliega", "súbelo a git" o al terminar un cambio listo para producción.
---

# Subir y desplegar PoLa Causa

Autorización permanente del dueño (ver `CLAUDE.md`): commit + push a `main`, deploy en Render y cambios en Neon/Cloudinary. Sigue estos pasos en orden y detente si alguno falla.

## 1. Revisar qué se va a subir
- `git status` y `git diff`: confirma que solo van los cambios de esta tarea.
- Verifica que no se cuelan secretos: nada de `.env`, `DATABASE_URL`, `JWT_SECRET` ni `CLOUDINARY_*` con valores reales.

## 2. Verificar que compila
- Desde la raíz: `npm run build` (compila client y server). Si falla, arréglalo antes de seguir.

## 3. Cambios de base de datos (si se tocó `server/src/db/schema.sql`)
- El SQL debe ser idempotente: `IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS` antes de `ADD CONSTRAINT`, etc. El server lo re-ejecuta en cada arranque.
- Pruébalo dos veces seguidas contra la base local (`npm run db:migrate` con Docker arriba) para confirmar que se puede re-ejecutar.
- Si el cambio es destructivo (`DROP`, `TRUNCATE`, borrado/actualización masiva, cambio de tipo con pérdida): **pide confirmación al usuario** y crea antes un branch de respaldo en Neon.

## 4. Commit y push
- Si estás en `main`, commitea directamente (es el flujo del proyecto). Mensaje en español, en imperativo y descriptivo (por ejemplo "Agregar índice a ventas por fecha").
- `git push origin main`.

## 5. Desplegar en Render: backend y frontend por separado
Son **dos servicios** y **ninguno tiene auto-deploy**: el push a `main` no publica nada. Despliega siempre en este orden:

1. **Backend** (`server/`): aplica `schema.sql` sobre Neon al arrancar y publica los endpoints nuevos.
2. **Frontend** (`client/`): solo después de que el backend esté sano, porque el front nuevo puede llamar endpoints nuevos. `VITE_API_URL` se fija al compilar.

Service IDs en Render (no son secretos):
- **Backend:** `srv-da661d0u01pc739b8hl0`
- **Frontend:** `srv-da664crtqb8s739ntb6g`

Cómo lanzar cada despliegue:
- **Con la API de Render** (preferido): si existe `RENDER_API_KEY` en el archivo `.env` de la raíz del repo (ignorado por git; nunca en el repo ni en el chat), cárgala sin imprimirla y:
  - Lanzar: `curl -s -X POST -H "Authorization: Bearer $RENDER_API_KEY" -H "Content-Type: application/json" -d '{"clearCache":"do_not_clear"}' https://api.render.com/v1/services/<SERVICE_ID>/deploys` → guarda el `id` del deploy.
  - Vigilar: `curl -s -H "Authorization: Bearer $RENDER_API_KEY" https://api.render.com/v1/services/<SERVICE_ID>/deploys/<DEPLOY_ID>` hasta que `status` sea `live` (éxito) o `build_failed` / `update_failed` / `canceled` (fallo). Comprueba que `commit.id` sea el commit recién subido.
  - Primero el backend; lanza el frontend solo cuando el backend esté `live`.
- **Sin API key:** pide al usuario que en Render haga **Manual Deploy → Deploy latest commit** en el backend y, cuando termine, en el frontend, indicando el hash del commit que debe quedar desplegado.
- Si solo cambió un lado (por ejemplo solo `client/`), basta con desplegar ese servicio; dilo explícitamente.

## 6. Verificar los dos despliegues
- **Backend:** `GET <URL del backend>/api/health` debe responder `{"ok":true}`. Si se tocó el esquema, confirma que arrancó (si `schema.sql` falla, el server se cae al iniciar).
- **Frontend:** la URL del front debe cargar (HTTP 200) y servir el build nuevo (por ejemplo, que el HTML referencie el bundle nuevo o que el cambio visible esté).
- Si existe `RENDER_API_KEY`, consulta también el estado del último deploy de cada servicio por la API de Render y que el commit sea el recién subido.
- Si alguno falla, revisa sus logs en Render, arréglalo y repite desde el paso 2.
- Las URLs de ambos servicios están en `.claude/ESTADO.md` cuando el usuario las haya dado.

## 7. Informar
Resume al usuario: commit (hash y mensaje), si hubo cambios en la base, estado de **cada** despliegue (backend y frontend) y lo que haya quedado pendiente. No digas "desplegado" si solo se hizo el push o solo un servicio.
